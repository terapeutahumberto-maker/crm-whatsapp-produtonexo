const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'crm.json');

// Garante diretório
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

// Estrutura: { tables: { nome: [ {id, ...} ] } }
let store = { tables: {} };
let dirty = false;

function load() {
  try {
    if (fs.existsSync(DB_PATH)) {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      store = JSON.parse(raw);
      if (!store.tables) store.tables = {};
    } else {
      store = { tables: {} };
    }
  } catch (e) {
    store = { tables: {} };
  }
}

function save() {
  if (!dirty) return;
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(store, null, 2));
    dirty = false;
  } catch (e) {
    console.error('[DB] falha ao salvar:', e.message);
  }
}

// Salva periodicamente (a cada 5s se houver mudanças)
setInterval(save, 5000);
// Salva ao sair do processo
process.on('beforeExit', save);
process.on('SIGINT', () => { save(); process.exit(0); });
process.on('SIGTERM', () => { save(); process.exit(0); });

// ---------- Mini SQL parser ----------
function splitStatements(sql) {
  // Simples: divide por ; respeitando aspas
  const parts = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    if (ch === ';' && !inSingle && !inDouble) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function tableOf(sql) {
  // INSERT INTO tableName
  const mInsert = sql.match(/INSERT\s+INTO\s+([`"'\w]+)/i);
  if (mInsert) return mInsert[1].replace(/["'`]/g, '');
  // SELECT ... FROM tableName
  const mSelect = sql.match(/FROM\s+([`"'\w]+)/i);
  if (mSelect) return mSelect[1].replace(/["'`]/g, '');
  // UPDATE tableName SET ...
  const mUpdate = sql.match(/UPDATE\s+([`"'\w]+)/i);
  if (mUpdate) return mUpdate[1].replace(/["'`]/g, '');
  // DELETE FROM tableName
  const mDelete = sql.match(/DELETE\s+FROM\s+([`"'\w]+)/i);
  if (mDelete) return mDelete[1].replace(/["'`]/g, '');
  return null;
}

function columnsOfSelect(sql) {
  const m = sql.match(/SELECT\s+(.+?)\s+FROM/i);
  if (!m) return null;
  const sel = m[1].trim();
  if (sel === '*') return '*';
  return sel.split(',').map(c => c.trim().replace(/["'`]/g, ''));
}

function whereClause(sql) {
  const m = sql.match(/\bWHERE\s+(.+?)(\s+ORDER\s+BY|\s+LIMIT|\s+GROUP\s+BY|\s*$)/i);
  return m ? m[1].trim() : null;
}

function orderByClause(sql) {
  const m = sql.match(/\bORDER\s+BY\s+(\w+)\s+(ASC|DESC)?/i);
  return m ? { col: m[1], dir: (m[2] || 'ASC').toUpperCase() } : null;
}

function limitClause(sql) {
  const m = sql.match(/\bLIMIT\s+(\d+)/i);
  return m ? parseInt(m[1], 10) : null;
}

// Avalia uma condição WHERE simples (suporta AND, col='val', col=?, col LIKE '%x%', date(col)>=date('x'), 1=1)
function evalWhere(row, where, params) {
  if (!where) return true;
  // Normaliza: substitui ? por parâmetros
  let cond = where;
  let pi = 0;
  cond = cond.replace(/\?/g, () => {
    const v = params[pi++];
    return typeof v === 'string' ? `'${v}'` : String(v);
  });
  // Divide por AND
  const andParts = cond.split(/\bAND\b/i).map(s => s.trim()).filter(Boolean);
  for (const part of andParts) {
    if (!evalCondition(row, part)) return false;
  }
  return true;
}

function evalCondition(row, cond) {
  cond = cond.trim();
  if (cond === '1=1' || cond === '1 = 1') return true;
  // col = 'valor' / col = valor
  let m = cond.match(/^(\w+)\s*=\s*'([^']*)'$/);
  if (m) return String(row[m[1]] || '') === m[2];
  m = cond.match(/^(\w+)\s*=\s*([\d.]+)$/);
  if (m) return Number(row[m[1]] || 0) === Number(m[2]);
  // col LIKE '%x%' ou col LIKE '%x' (case insensitive)
  m = cond.match(/^(\w+)\s+LIKE\s+'(%?)([^%]*)(%?)'$/i);
  if (m) {
    const colVal = String(row[m[1]] || '').toLowerCase();
    const pat = m[2].toLowerCase();
    const start = m[1] === '%' ? true : false; // m[1] é o primeiro %
    // m[1]=% antes, m[3]=% depois
    const hasStart = cond.includes("'%");
    const hasEnd = cond.includes("%'");
    const core = m[2];
    if (hasStart && hasEnd) return colVal.includes(core.toLowerCase());
    if (hasStart) return colVal.endsWith(core.toLowerCase());
    if (hasEnd) return colVal.startsWith(core.toLowerCase());
    return colVal === core.toLowerCase();
  }
  // date(col) >= date('x')
  m = cond.match(/^date\((\w+)\)\s*(>=|<=|>|<|=)\s*date\('([^']*)'\)$/i);
  if (m) {
    const v = row[m[1]];
    if (!v) return false;
    const d1 = new Date(v);
    const d2 = new Date(m[3]);
    const op = m[2];
    if (op === '>=') return d1 >= d2;
    if (op === '<=') return d1 <= d2;
    if (op === '>') return d1 > d2;
    if (op === '<') return d1 < d2;
    if (op === '=') return d1.getTime() === d2.getTime();
  }
  // col IN (...)
  m = cond.match(/^(\w+)\s+IN\s*\(([^)]*)\)$/i);
  if (m) {
    const vals = m[2].split(',').map(s => s.trim().replace(/['"]/g, ''));
    return vals.includes(String(row[m[1]] || ''));
  }
  return true;
}

function applySelect(rows, sql, params) {
  const cols = columnsOfSelect(sql);
  const table = tableOf(sql);
  const where = whereClause(sql);
  const order = orderByClause(sql);
  const limit = limitClause(sql);

  // JOIN simples (LEFT JOIN t2 ON t1.c=t2.c)
  const joinM = sql.match(/\bLEFT\s+JOIN\s+(\w+)\s+ON\s+(\w+)\.(\w+)\s*=\s*(\w+)\.(\w+)/i);
  let joined = null;
  if (joinM) {
    joined = {
      table: joinM[1],
      leftAlias: joinM[2], leftCol: joinM[3],
      rightAlias: joinM[4], rightCol: joinM[5]
    };
  }

  let result = rows.filter(r => evalWhere(r, where, params));

  if (joined) {
    const jt = store.tables[joined.table] || [];
    result = result.map(r => {
      const match = jt.find(j => j[joined.rightCol] === r[joined.leftCol]);
      return { ...r, ...(match || {}) };
    });
  }

  // Projeção de colunas
  if (cols !== '*') {
    result = result.map(r => {
      const o = {};
      cols.forEach(c => { o[c] = r[c]; });
      // Se tem alias de tabela (ex: ca.*, c.nome), manter tudo
      return o;
    });
    // Se o SELECT tem *, manter tudo já está feito acima
  }

  // COUNT(*) / SUM()
  const countM = sql.match(/SELECT\s+COUNT\s*\(\s*\*\s*\)\s+AS\s+(\w+)/i);
  if (countM) {
    return [{ [countM[1]]: result.length }];
  }
  const sumM = sql.match(/SELECT\s+(?:COALESCE\s*\(\s*)?SUM\((\w+)\)(?:\s*,\s*0\s*\))?\s+AS\s+(\w+)/i);
  if (sumM) {
    const total = result.reduce((s, r) => s + (Number(r[sumM[1]]) || 0), 0);
    return [{ [sumM[2]]: total }];
  }

  if (order) {
    result.sort((a, b) => {
      const av = a[order.col]; const bv = b[order.col];
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (av < bv) return order.dir === 'ASC' ? -1 : 1;
      if (av > bv) return order.dir === 'ASC' ? 1 : -1;
      return 0;
    });
  }

  if (limit !== null) result = result.slice(0, limit);
  return result;
}

// ---------- Statement wrapper ----------
class Stmt {
  constructor(sql, db) {
    this.sql = sql.trim();
    this.db = db;
  }
  all(params = []) {
    if (!Array.isArray(params)) params = [params];
    const sql = this.sql;
    const upper = sql.toUpperCase();
    if (upper.startsWith('SELECT')) {
      const table = tableOf(sql);
      const rows = store.tables[table] || [];
      return applySelect(rows, sql, params);
    }
    if (upper.startsWith('INSERT')) {
      return this._runInsert(params);
    }
    if (upper.startsWith('UPDATE')) {
      return this._runUpdate(params);
    }
    if (upper.startsWith('DELETE')) {
      return this._runDelete(params);
    }
    return [];
  }
  get(params = []) {
    if (!Array.isArray(params)) params = [params];
    const r = this.all(params);
    return r[0] || undefined;
  }
  run(params = []) {
    if (!Array.isArray(params)) params = [params];
    const sql = this.sql;
    const upper = sql.toUpperCase();
    if (upper.startsWith('INSERT')) {
      const res = this._runInsert(params);
      return { changes: 1, lastInsertRowid: res.lastID };
    }
    if (upper.startsWith('UPDATE')) {
      return this._runUpdate(params);
    }
    if (upper.startsWith('DELETE')) {
      return this._runDelete(params);
    }
    return { changes: 0 };
  }
  _runInsert(params) {
    const table = tableOf(this.sql);
    if (!table) return { changes: 0 };
    const cm = this.sql.match(/INSERT\s+INTO\s+\w+\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/i);
    if (!cm) return { changes: 0 };
    const cols = cm[1].split(',').map(c => c.trim().replace(/["'`]/g, ''));
    const row = {};
    if (!cols.includes('id')) {
      row.id = uuidv4();
    }
    cols.forEach((col, i) => {
      let v = params[i];
      if (v === null || v === undefined) v = null;
      else if (typeof v === 'string' && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1);
      else if (v === "datetime('now')" || v === "date('now')") v = new Date().toISOString();
      else if (typeof v === 'string' && v !== '' && !isNaN(v)) v = Number(v);
      row[col] = v;
    });
    if (!row.id) row.id = uuidv4();
    if (!row.criado_em) row.criado_em = new Date().toISOString();
    if (!row.atualizado_em && table !== 'logs') row.atualizado_em = new Date().toISOString();

    if (!store.tables[table]) store.tables[table] = [];
    store.tables[table].push(row);
    dirty = true;
    return { lastID: row.id };
  }
  _runUpdate(params) {
    const table = tableOf(this.sql);
    if (!table) return { changes: 0 };
    const where = whereClause(this.sql);
    const setPart = this.sql.match(/\bSET\s+(.+?)(\s+WHERE|$)/i);
    if (!setPart) return { changes: 0 };
    const setStr = setPart[1];
    const assignments = setStr.split(',').map(s => s.trim());

    // Separar parâmetros de SET e WHERE
    const setPlaceholders = (setStr.match(/\?/g) || []).length;
    const setParams = params.slice(0, setPlaceholders);
    const whereParams = params.slice(setPlaceholders);

    const changes = [];
    const rows = store.tables[table] || [];
    let pi = 0;
    for (const row of rows) {
      if (!evalWhere(row, where, whereParams)) continue;
      for (const asg of assignments) {
        const m = asg.match(/^(\w+)\s*=\s*(.+)$/);
        if (!m) continue;
        let v = setParams[pi++];
        if (v === null || v === undefined) v = null;
        else if (typeof v === 'string' && v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1);
        else if (v === "datetime('now')") v = new Date().toISOString();
        else if (typeof v === 'string' && v !== '' && !isNaN(v)) v = Number(v);
        row[m[1]] = v;
      }
      row.atualizado_em = new Date().toISOString();
      changes.push(row);
    }
    dirty = true;
    return { changes: changes.length };
  }
  _runDelete(params) {
    const table = tableOf(this.sql);
    if (!table) return { changes: 0 };
    const where = whereClause(this.sql);
    const rows = store.tables[table] || [];
    const kept = [];
    let removed = 0;
    for (const row of rows) {
      if (evalWhere(row, where, params)) { removed++; }
      else kept.push(row);
    }
    store.tables[table] = kept;
    dirty = true;
    return { changes: removed };
  }
}

// ---------- Database wrapper ----------
const db = {
  prepare(sql) {
    return new Stmt(sql, this);
  },
  exec(sql) {
    const statements = splitStatements(sql);
    statements.forEach(s => {
      const upper = s.toUpperCase();
      if (upper.startsWith('CREATE TABLE')) {
        const tm = s.match(/CREATE TABLE\s+IF NOT EXISTS\s+(\w+)/i);
        if (tm) {
          const t = tm[1];
          if (!store.tables[t]) store.tables[t] = [];
        }
      }
    });
    dirty = true;
  },
  pragma(sql) {
    // no-op
  },
  _store() { return store; },
  _setStore(s) { store = s; dirty = true; }
};

function init() {
  load();

  // ==================== SCHEMA (criar tabelas se não existirem) ====================
  const schema = `
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, nome TEXT, email TEXT, senha_hash TEXT, role TEXT DEFAULT 'admin', tema TEXT DEFAULT 'claro', created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS settings (chave TEXT PRIMARY KEY, valor TEXT, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, nome TEXT, telefone TEXT UNIQUE, email TEXT, cidade TEXT, estado TEXT, cpf_cnpj TEXT, observacoes TEXT, fonte TEXT DEFAULT 'whatsapp', tag TEXT, avatar_url TEXT, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, contact_id TEXT, telefone TEXT, ultimo_texto TEXT, ultimo_em DATETIME DEFAULT CURRENT_TIMESTAMP, nao_lido INTEGER DEFAULT 0, status TEXT DEFAULT 'aberto', atendente TEXT DEFAULT 'Livia', FOREIGN KEY (contact_id) REFERENCES contacts(id));
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT, direcao TEXT, texto TEXT, tipo TEXT DEFAULT 'texto', arquivo_url TEXT, lido INTEGER DEFAULT 0, enviado_em DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (conversation_id) REFERENCES conversations(id));
    CREATE TABLE IF NOT EXISTS kanban_columns (id TEXT PRIMARY KEY, titulo TEXT NOT NULL, cor TEXT DEFAULT '#6366f1', posicao INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS kanban_cards (id TEXT PRIMARY KEY, coluna_id TEXT, contato_id TEXT, titulo TEXT NOT NULL, descricao TEXT, valor REAL DEFAULT 0, prioridade TEXT DEFAULT 'media', posicao INTEGER DEFAULT 0, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, movido_em DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (coluna_id) REFERENCES kanban_columns(id), FOREIGN KEY (contato_id) REFERENCES contacts(id));
    CREATE TABLE IF NOT EXISTS agenda (id TEXT PRIMARY KEY, contato_id TEXT, paciente TEXT, telefone TEXT, tipo TEXT DEFAULT 'consulta', data_hora DATETIME NOT NULL, duracao INTEGER DEFAULT 30, valor REAL DEFAULT 0, status TEXT DEFAULT 'agendado', forma_pagamento TEXT, pix_status TEXT DEFAULT 'pendente', pix_txid TEXT, observacoes TEXT, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (contato_id) REFERENCES contacts(id));
    CREATE TABLE IF NOT EXISTS financeiro (id TEXT PRIMARY KEY, tipo TEXT, descricao TEXT NOT NULL, valor REAL NOT NULL, vencimento DATE, pagamento DATE, status TEXT DEFAULT 'pendente', categoria TEXT, forma_pagamento TEXT, contato_id TEXT, referencia_id TEXT, observacoes TEXT, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (contato_id) REFERENCES contacts(id));
    CREATE TABLE IF NOT EXISTS catalogo (id TEXT PRIMARY KEY, tipo TEXT, nome TEXT NOT NULL, descricao TEXT, preco REAL DEFAULT 0, estoque INTEGER DEFAULT 0, categoria TEXT, ativo INTEGER DEFAULT 1, imagem_url TEXT, whatsapp_descricao TEXT, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS automacao (id TEXT PRIMARY KEY, tipo TEXT, gatilho TEXT, resposta TEXT NOT NULL, ativo INTEGER DEFAULT 1, horario_inicio TEXT, horario_fim TEXT, dias_semana TEXT, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS clinico_atendimentos (id TEXT PRIMARY KEY, contato_id TEXT, paciente TEXT, status TEXT DEFAULT 'recebido', arquivo_pdf_url TEXT, arquivo_nome TEXT, analise_ia TEXT, protocolo_sugerido TEXT, alimentacao_sugerida TEXT, observacoes_medico TEXT, enviado_whatsapp INTEGER DEFAULT 0, enviado_em DATETIME, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (contato_id) REFERENCES contacts(id));
    CREATE TABLE IF NOT EXISTS clinico_chat (id TEXT PRIMARY KEY, atendimento_id TEXT, remetente TEXT, texto TEXT, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (atendimento_id) REFERENCES clinico_atendimentos(id));
    CREATE TABLE IF NOT EXISTS logs (id TEXT PRIMARY KEY, modulo TEXT, acao TEXT, detalhe TEXT, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP);
  `;
  db.exec(schema);

  // Seed: colunas kanban
  const colsExist = db.prepare('SELECT COUNT(*) AS c FROM kanban_columns').get();
  if (colsExist && colsExist.c === 0) {
    const ins = db.prepare('INSERT INTO kanban_columns (id, titulo, cor, posicao) VALUES (?, ?, ?, ?)');
    [['col_novo','Novo Lead','#10b981',0],['col_contato','Em Contato','#3b82f6',1],['col_proposta','Proposta Enviada','#f59e0b',2],['col_negociacao','Negociação','#8b5cf6',3],['col_fechado','Fechado / Ganho','#22c55e',4],['col_perdido','Perdido','#ef4444',5]].forEach(c => ins.run(...c));
  }

  // Seed: usuário padrão
  const usersCount = db.prepare('SELECT COUNT(*) AS c FROM users').get();
  if (usersCount && usersCount.c === 0) {
    db.prepare('INSERT INTO users (id, nome, email, senha_hash, role) VALUES (?, ?, ?, ?, ?)')
      .run('user_1', 'Administrador', 'admin@produtonexo.com.br', 'admin123', 'admin');
  }

  // Save inicial
  save();

  // Log helper
  global.logEvent = (modulo, acao, detalhe) => {
    try {
      db.prepare('INSERT INTO logs (id, modulo, acao, detalhe) VALUES (?, ?, ?, ?)')
        .run(uuidv4(), modulo, acao, detalhe || '');
    } catch (e) { /* ignora */ }
  };

  console.log(`[DB] JSON inicializado: ${DB_PATH}`);
  return db;
}

module.exports = { db, init };
