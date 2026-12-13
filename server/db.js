/**
 * Banco de dados do CRM — SQLite de verdade (sql.js, sem compilação nativa).
 *
 * Antes existia aqui um "mini SQL" em cima de um arquivo JSON que gravava só o id
 * de cada registro (todos os outros campos ficavam vazios). Agora é SQLite real,
 * salvo em arquivo (DB_PATH, padrão ./data/crm.db). Se existir o crm.json antigo,
 * ele é importado uma única vez na primeira subida.
 *
 * API compatível com a usada nas rotas:
 *   db.prepare(sql).run(a, b, c)   ou  .run([a, b, c])
 *   db.prepare(sql).get(...)  /  .all(...)
 *   db.exec(sql)
 * A inicialização é assíncrona: chame `await init()` antes de abrir o servidor.
 */
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'crm.db'));
const LEGACY_JSON = path.join(path.dirname(DB_PATH), 'crm.json');

let SQL = null;
let sqlite = null;
let dirty = false;
let saveTimer = null;

function normalizarParams(args) {
  const params = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  return params.map(v => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) return JSON.stringify(v);
    return v;
  });
}

function marcarSujo() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; save(); }, 800);
}

function save() {
  if (!sqlite || !dirty) return;
  try {
    const data = sqlite.export();
    const tmp = DB_PATH + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, DB_PATH);
    dirty = false;
  } catch (e) {
    console.error('[DB] falha ao salvar:', e.message);
  }
}

class Stmt {
  constructor(sql) { this.sql = sql; }
  _exigirBanco() {
    if (!sqlite) throw new Error('Banco ainda não inicializado (chame await init())');
  }
  all(...args) {
    this._exigirBanco();
    const st = sqlite.prepare(this.sql);
    try {
      st.bind(normalizarParams(args));
      const rows = [];
      while (st.step()) rows.push(st.getAsObject());
      return rows;
    } finally { st.free(); }
  }
  get(...args) {
    return this.all(...args)[0];
  }
  run(...args) {
    this._exigirBanco();
    const st = sqlite.prepare(this.sql);
    try {
      st.run(normalizarParams(args));
    } finally { st.free(); }
    const changes = sqlite.getRowsModified();
    marcarSujo();
    return { changes, lastInsertRowid: null };
  }
}

const db = {
  prepare(sql) { return new Stmt(sql); },
  exec(sql) {
    if (!sqlite) throw new Error('Banco ainda não inicializado');
    sqlite.exec(sql);
    marcarSujo();
  },
  transaction(fn) {
    return (...args) => {
      sqlite.exec('BEGIN');
      try { const r = fn(...args); sqlite.exec('COMMIT'); marcarSujo(); return r; }
      catch (e) { try { sqlite.exec('ROLLBACK'); } catch (_) { /* já desfeito */ } throw e; }
    };
  },
  pragma() { /* compatibilidade */ },
  save,
  path: DB_PATH
};

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, nome TEXT, email TEXT, senha_hash TEXT, role TEXT DEFAULT 'admin', tema TEXT DEFAULT 'claro', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS settings (chave TEXT PRIMARY KEY, valor TEXT, atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, nome TEXT, telefone TEXT UNIQUE, email TEXT, cidade TEXT, estado TEXT, cpf_cnpj TEXT, observacoes TEXT, fonte TEXT DEFAULT 'whatsapp', tag TEXT, avatar_url TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP, atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, contact_id TEXT, telefone TEXT, ultimo_texto TEXT, ultimo_em TEXT DEFAULT CURRENT_TIMESTAMP, nao_lido INTEGER DEFAULT 0, status TEXT DEFAULT 'aberto', atendente TEXT DEFAULT 'Livia');
  CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT, direcao TEXT, texto TEXT, tipo TEXT DEFAULT 'texto', arquivo_url TEXT, lido INTEGER DEFAULT 0, enviado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS kanban_columns (id TEXT PRIMARY KEY, titulo TEXT NOT NULL, cor TEXT DEFAULT '#6366f1', posicao INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS kanban_cards (id TEXT PRIMARY KEY, coluna_id TEXT, contato_id TEXT, titulo TEXT NOT NULL, descricao TEXT, valor REAL DEFAULT 0, prioridade TEXT DEFAULT 'media', posicao INTEGER DEFAULT 0, criado_em TEXT DEFAULT CURRENT_TIMESTAMP, movido_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS agenda (id TEXT PRIMARY KEY, contato_id TEXT, paciente TEXT, telefone TEXT, tipo TEXT DEFAULT 'consulta', data_hora TEXT NOT NULL, duracao INTEGER DEFAULT 30, valor REAL DEFAULT 0, status TEXT DEFAULT 'agendado', forma_pagamento TEXT, pix_status TEXT DEFAULT 'pendente', pix_txid TEXT, observacoes TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS financeiro (id TEXT PRIMARY KEY, tipo TEXT, descricao TEXT NOT NULL, valor REAL NOT NULL, vencimento TEXT, pagamento TEXT, status TEXT DEFAULT 'pendente', categoria TEXT, forma_pagamento TEXT, contato_id TEXT, referencia_id TEXT, observacoes TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP, atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS catalogo (id TEXT PRIMARY KEY, tipo TEXT, nome TEXT NOT NULL, descricao TEXT, preco REAL DEFAULT 0, estoque INTEGER DEFAULT 0, categoria TEXT, ativo INTEGER DEFAULT 1, imagem_url TEXT, whatsapp_descricao TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP, atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS automacao (id TEXT PRIMARY KEY, tipo TEXT, gatilho TEXT, resposta TEXT NOT NULL, ativo INTEGER DEFAULT 1, horario_inicio TEXT, horario_fim TEXT, dias_semana TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP, atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS clinico_atendimentos (id TEXT PRIMARY KEY, contato_id TEXT, paciente TEXT, status TEXT DEFAULT 'recebido', arquivo_pdf_url TEXT, arquivo_nome TEXT, analise_ia TEXT, protocolo_sugerido TEXT, alimentacao_sugerida TEXT, observacoes_medico TEXT, enviado_whatsapp INTEGER DEFAULT 0, enviado_em TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP, atualizado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS clinico_chat (id TEXT PRIMARY KEY, atendimento_id TEXT, remetente TEXT, texto TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS logs (id TEXT PRIMARY KEY, modulo TEXT, acao TEXT, detalhe TEXT, criado_em TEXT DEFAULT CURRENT_TIMESTAMP);
`;

// Colunas novas (integração com a Lívia e a agenda da Hostinger). Adicionadas sem apagar nada.
const COLUNAS_NOVAS = {
  agenda: {
    livia_id: 'TEXT', cidade: 'TEXT', origem: "TEXT DEFAULT 'crm'", comparecimento: 'TEXT',
    atualizado_em: 'TEXT'
  },
  conversations: {
    origem: "TEXT DEFAULT 'crm'", livia_hash: 'TEXT', handoff: 'INTEGER DEFAULT 0',
    optout: 'INTEGER DEFAULT 0', cidade: 'TEXT'
  },
  messages: { livia_chave: 'TEXT' },
  kanban_cards: { origem: "TEXT DEFAULT 'crm'", automatico: 'INTEGER DEFAULT 0' }
};

function colunasDe(tabela) {
  return db.prepare(`PRAGMA table_info(${tabela})`).all().map(c => c.name);
}

function migrarColunas() {
  for (const [tabela, cols] of Object.entries(COLUNAS_NOVAS)) {
    const existentes = colunasDe(tabela);
    for (const [col, tipo] of Object.entries(cols)) {
      if (!existentes.includes(col)) sqlite.exec(`ALTER TABLE ${tabela} ADD COLUMN ${col} ${tipo}`);
    }
  }
  sqlite.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_agenda_livia ON agenda(livia_id) WHERE livia_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_conv_livia ON conversations(livia_hash) WHERE livia_hash IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_msg_livia ON messages(livia_chave) WHERE livia_chave IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id);
    CREATE INDEX IF NOT EXISTS idx_fin_ref ON financeiro(referencia_id);
  `);
}

/** Importa o crm.json antigo (uma vez). Só aproveita linhas com dados de verdade. */
function importarJsonAntigo() {
  if (!fs.existsSync(LEGACY_JSON)) return;
  const marca = LEGACY_JSON + '.importado';
  if (fs.existsSync(marca)) return;
  try {
    const store = JSON.parse(fs.readFileSync(LEGACY_JSON, 'utf8'));
    const tabelas = (store && store.tables) || {};
    let n = 0;
    for (const [tabela, linhas] of Object.entries(tabelas)) {
      if (!Array.isArray(linhas) || !linhas.length || !/^\w+$/.test(tabela)) continue;
      let cols;
      try { cols = colunasDe(tabela); } catch (e) { continue; }
      if (!cols.length) continue;
      for (const linha of linhas) {
        const campos = Object.keys(linha).filter(k => cols.includes(k));
        const temDado = campos.some(k => !['id', 'criado_em', 'atualizado_em', 'created_at'].includes(k) && linha[k] !== null && linha[k] !== '');
        if (!temDado) continue;
        const sql = `INSERT OR IGNORE INTO ${tabela} (${campos.join(',')}) VALUES (${campos.map(() => '?').join(',')})`;
        try { db.prepare(sql).run(campos.map(k => linha[k])); n++; } catch (e) { /* ignora linha inválida */ }
      }
    }
    fs.writeFileSync(marca, new Date().toISOString());
    console.log(`[DB] crm.json antigo importado (${n} registros com dados).`);
  } catch (e) {
    console.error('[DB] não consegui importar o crm.json antigo:', e.message);
  }
}

/** Telefones brasileiros sem DDI (10/11 dígitos) passam a ter o 55, se não houver outro contato com o mesmo número. */
function padronizarTelefones() {
  const linhas = db.prepare("SELECT id, telefone FROM contacts WHERE telefone IS NOT NULL AND telefone <> ''").all();
  for (const l of linhas) {
    const d = String(l.telefone).replace(/\D+/g, '');
    const novo = (d.length === 10 || d.length === 11) && !d.startsWith('55') ? '55' + d : d;
    if (novo === l.telefone || !novo) continue;
    const outro = db.prepare('SELECT id FROM contacts WHERE telefone = ? AND id <> ?').get(novo, l.id);
    if (!outro) db.prepare('UPDATE contacts SET telefone=? WHERE id=?').run(novo, l.id);
  }
}

/** Acha o contato pelo telefone, com ou sem o 55 na frente. */
function acharContatoPorTelefone(telefone) {
  const d = String(telefone || '').replace(/\D+/g, '');
  if (!d) return undefined;
  const com55 = (d.length === 10 || d.length === 11) && !d.startsWith('55') ? '55' + d : d;
  const sem55 = com55.startsWith('55') && (com55.length === 12 || com55.length === 13) ? com55.slice(2) : null;
  return db.prepare('SELECT * FROM contacts WHERE telefone = ?').get(com55)
    || (sem55 ? db.prepare('SELECT * FROM contacts WHERE telefone = ?').get(sem55) : undefined)
    || (d !== com55 ? db.prepare('SELECT * FROM contacts WHERE telefone = ?').get(d) : undefined);
}

async function init() {
  if (sqlite) return db;
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const initSqlJs = require('sql.js');
  SQL = await initSqlJs();
  sqlite = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  sqlite.exec(SCHEMA);
  migrarColunas();
  importarJsonAntigo();
  padronizarTelefones();

  // Seed: colunas padrão do kanban (a integração com a Lívia usa estes ids)
  {
    const ins = db.prepare('INSERT OR IGNORE INTO kanban_columns (id, titulo, cor, posicao) VALUES (?, ?, ?, ?)');
    [['col_novo', 'Novo Lead', '#10b981', 0], ['col_contato', 'Em Contato', '#3b82f6', 1],
     ['col_proposta', 'Proposta Enviada', '#f59e0b', 2], ['col_negociacao', 'Negociação', '#8b5cf6', 3],
     ['col_fechado', 'Fechado / Ganho', '#22c55e', 4], ['col_perdido', 'Perdido', '#ef4444', 5]]
      .forEach(c => ins.run(...c));
  }

  dirty = true;
  save();

  global.logEvent = (modulo, acao, detalhe) => {
    try {
      db.prepare('INSERT INTO logs (id, modulo, acao, detalhe, criado_em) VALUES (?, ?, ?, ?, ?)')
        .run(uuidv4(), modulo, acao, detalhe || '', new Date().toISOString());
    } catch (e) { /* ignora */ }
  };

  const sair = () => { save(); process.exit(0); };
  process.on('beforeExit', save);
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);

  console.log(`[DB] SQLite pronto: ${DB_PATH}`);
  return db;
}

module.exports = { db, init, save, acharContatoPorTelefone };
