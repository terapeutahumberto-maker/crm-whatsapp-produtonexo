const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const { status, contato, de, ate } = req.query;
  let sql = `SELECT * FROM agenda WHERE 1=1`;
  const params = [];
  if (status) { sql += ` AND status=?`; params.push(status); }
  if (contato) { sql += ` AND contato_id=?`; params.push(contato); }
  if (de) { sql += ` AND date(data_hora) >= date(?)`; params.push(de); }
  if (ate) { sql += ` AND date(data_hora) <= date(?)`; params.push(ate); }
  sql += ` ORDER BY data_hora ASC`;
  res.json(db.prepare(sql).all(...params));
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM agenda WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { contato_id, paciente, telefone, tipo, data_hora, duracao, valor, forma_pagamento, observacoes } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  db.prepare(
    `INSERT INTO agenda (id, contato_id, paciente, telefone, tipo, data_hora, duracao, valor, status, forma_pagamento, observacoes, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?, ?)`
  ).run(id, contato_id, paciente, telefone, tipo, data_hora, duracao || 30, valor || 0, forma_pagamento, observacoes, agora);

  if ((valor || 0) > 0) {
    db.prepare(
      `INSERT INTO financeiro (id, tipo, descricao, valor, vencimento, status, categoria, forma_pagamento, contato_id, referencia_id, criado_em, atualizado_em)
       VALUES (?, 'receber', ?, ?, date(?), 'pendente', 'consulta', ?, ?, ?, ?, ?)`
    ).run(uuidv4(), `Consulta ${paciente || contato_id}`, valor || 0, data_hora, forma_pagamento, contato_id, id, agora, agora);
  }

  emit('agenda', 'consulta:criada', db.prepare('SELECT * FROM agenda WHERE id=?').get(id));
  emit('financeiro', 'conta:criada');
  res.status(201).json({ id });
});

router.put('/:id', (req, res) => {
  const { paciente, telefone, tipo, data_hora, duracao, valor, status, forma_pagamento, pix_status, observacoes } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE agenda SET paciente=?, telefone=?, tipo=?, data_hora=?, duracao=?, valor=?, status=?, forma_pagamento=?, pix_status=?, observacoes=? WHERE id=?`
  ).run(paciente, telefone, tipo, data_hora, duracao, valor, status, forma_pagamento, pix_status, observacoes, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Agendamento não encontrado' });

  emit('agenda', 'consulta:atualizada', db.prepare('SELECT * FROM agenda WHERE id=?').get(req.params.id));
  emit('dashboard', 'atualizar');
  res.json({ ok: true });
});

router.patch('/:id/pix', (req, res) => {
  const { pix_status, pix_txid } = req.body;
  db.prepare(`UPDATE agenda SET pix_status=?, pix_txid=? WHERE id=?`).run(pix_status, pix_txid, req.params.id);
  emit('agenda', 'consulta:pix_atualizado', { id: req.params.id, pix_status, pix_txid });
  emit('financeiro', 'conta:atualizada');
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM agenda WHERE id=?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  emit('agenda', 'consulta:removida', { id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const { tipo, ativo } = req.query;
  let sql = `SELECT * FROM automacao WHERE 1=1`;
  const params = [];
  if (tipo) { sql += ` AND tipo=?`; params.push(tipo); }
  if (ativo !== undefined) { sql += ` AND ativo=?`; params.push(ativo === 'true' ? 1 : 0); }
  sql += ` ORDER BY tipo ASC, criado_em DESC`;
  res.json(db.prepare(sql).all(...params));
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM automacao WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Automação não encontrada' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { tipo, gatilho, resposta, ativo, horario_inicio, horario_fim, dias_semana } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  db.prepare(
    `INSERT INTO automacao (id, tipo, gatilho, resposta, ativo, horario_inicio, horario_fim, dias_semana, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, tipo, gatilho, resposta, ativo ? 1 : 0, horario_inicio, horario_fim, dias_semana, agora, agora);

  emit('automacao', 'regra:criada', db.prepare('SELECT * FROM automacao WHERE id=?').get(id));
  res.status(201).json({ id });
});

router.put('/:id', (req, res) => {
  const { tipo, gatilho, resposta, ativo, horario_inicio, horario_fim, dias_semana } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE automacao SET tipo=?, gatilho=?, resposta=?, ativo=?, horario_inicio=?, horario_fim=?, dias_semana=?, atualizado_em=? WHERE id=?`
  ).run(tipo, gatilho, resposta, ativo ? 1 : 0, horario_inicio, horario_fim, dias_semana, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Automação não encontrada' });

  emit('automacao', 'regra:atualizada', db.prepare('SELECT * FROM automacao WHERE id=?').get(req.params.id));
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM automacao WHERE id=?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Automação não encontrada' });
  emit('automacao', 'regra:removida', { id: req.params.id });
  res.json({ ok: true });
});

router.get('/busca/:tipo/:gatilho', (req, res) => {
  const { tipo, gatilho } = req.params;
  const row = db.prepare(
    `SELECT * FROM automacao WHERE tipo=? AND gatilho=? AND ativo=1 LIMIT 1`
  ).get(tipo, gatilho);
  res.json(row || null);
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const { tipo, ativo } = req.query;
  let sql = `SELECT * FROM catalogo WHERE 1=1`;
  const params = [];
  if (tipo) { sql += ` AND tipo=?`; params.push(tipo); }
  if (ativo !== undefined) { sql += ` AND ativo=?`; params.push(ativo === 'true' ? 1 : 0); }
  sql += ` ORDER BY criado_em DESC`;
  res.json(db.prepare(sql).all(...params));
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM catalogo WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Item não encontrado' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { tipo, nome, descricao, preco, estoque, categoria, imagem_url, whatsapp_descricao } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  db.prepare(
    `INSERT INTO catalogo (id, tipo, nome, descricao, preco, estoque, categoria, ativo, imagem_url, whatsapp_descricao, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
  ).run(id, tipo, nome, descricao, preco || 0, estoque || 0, categoria, imagem_url, whatsapp_descricao, agora, agora);

  emit('catalogo', 'item:criado', db.prepare('SELECT * FROM catalogo WHERE id=?').get(id));
  res.status(201).json({ id });
});

router.put('/:id', (req, res) => {
  const { tipo, nome, descricao, preco, estoque, categoria, ativo, imagem_url, whatsapp_descricao } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE catalogo SET tipo=?, nome=?, descricao=?, preco=?, estoque=?, categoria=?, ativo=?, imagem_url=?, whatsapp_descricao=?, atualizado_em=? WHERE id=?`
  ).run(tipo, nome, descricao, preco, estoque, categoria, ativo ? 1 : 0, imagem_url, whatsapp_descricao, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Item não encontrado' });

  emit('catalogo', 'item:atualizado', db.prepare('SELECT * FROM catalogo WHERE id=?').get(req.params.id));
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM catalogo WHERE id=?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Item não encontrado' });
  emit('catalogo', 'item:removido', { id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads', 'clinico');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    const nome = `${Date.now()}_${uuidv4()}${path.extname(file.originalname)}`;
    cb(null, nome);
  }
});
const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 } });

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const { status, contato } = req.query;
  let sql = `SELECT ca.*, c.nome AS contato_nome, c.telefone AS contato_telefone
             FROM clinico_atendimentos ca
             LEFT JOIN contacts c ON c.id = ca.contato_id
             WHERE 1=1`;
  const params = [];
  if (status) { sql += ` AND ca.status=?`; params.push(status); }
  if (contato) { sql += ` AND ca.contato_id=?`; params.push(contato); }
  sql += ` ORDER BY ca.criado_em DESC`;
  res.json(db.prepare(sql).all(...params));
});

router.get('/:id', (req, res) => {
  const row = db.prepare(
    `SELECT ca.*, c.nome AS contato_nome, c.telefone AS contato_telefone
     FROM clinico_atendimentos ca
     LEFT JOIN contacts c ON c.id = ca.contato_id
     WHERE ca.id=?`
  ).get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Atendimento não encontrado' });
  res.json(row);
});

router.post('/', upload.single('pdf'), (req, res) => {
  const { contato_id, paciente, observacoes_medico } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  const arquivo_pdf_url = req.file ? `/uploads/clinico/${req.file.filename}` : null;
  const arquivo_nome = req.file ? req.file.originalname : null;

  db.prepare(
    `INSERT INTO clinico_atendimentos (id, contato_id, paciente, arquivo_pdf_url, arquivo_nome, status, observacoes_medico, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, 'recebido', ?, ?, ?)`
  ).run(id, contato_id, paciente, arquivo_pdf_url, arquivo_nome, observacoes_medico, agora, agora);

  emit('clinico', 'atendimento:criado', db.prepare('SELECT * FROM clinico_atendimentos WHERE id=?').get(id));
  res.status(201).json({ id });
});

router.put('/:id', (req, res) => {
  const { paciente, status, observacoes_medico } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE clinico_atendimentos SET paciente=?, status=?, observacoes_medico=?, atualizado_em=? WHERE id=?`
  ).run(paciente, status, observacoes_medico, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Atendimento não encontrado' });

  emit('clinico', 'atendimento:atualizado', db.prepare('SELECT * FROM clinico_atendimentos WHERE id=?').get(req.params.id));
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM clinico_atendimentos WHERE id=?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Atendimento não encontrado' });
  emit('clinico', 'atendimento:removido', { id: req.params.id });
  res.json({ ok: true });
});

router.post('/:id/analise', (req, res) => {
  const { analise_ia, protocolo_sugerido, alimentacao_sugerida } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE clinico_atendimentos SET analise_ia=?, protocolo_sugerido=?, alimentacao_sugerida=?, status='analisado', atualizado_em=? WHERE id=?`
  ).run(analise_ia, protocolo_sugerido, alimentacao_sugerida, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Atendimento não encontrado' });

  emit('clinico', 'atendimento:analisado', db.prepare('SELECT * FROM clinico_atendimentos WHERE id=?').get(req.params.id));
  res.json({ ok: true });
});

router.patch('/:id/aprovar', (req, res) => {
  const { aprovado, observacoes_medico } = req.body;
  const agora = new Date().toISOString();
  const status = aprovado ? 'aprovado' : 'recebido';
  db.prepare(
    `UPDATE clinico_atendimentos SET status=?, observacoes_medico=COALESCE(?, observacoes_medico), atualizado_em=? WHERE id=?`
  ).run(status, observacoes_medico, agora, req.params.id);

  emit('clinico', 'atendimento:aprovado', { id: req.params.id, aprovado });
  res.json({ ok: true, status });
});

router.patch('/:id/enviar', (req, res) => {
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE clinico_atendimentos SET status='enviado', enviado_whatsapp=1, enviado_em=?, atualizado_em=? WHERE id=?`
  ).run(agora, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Atendimento não encontrado' });

  emit('clinico', 'atendimento:enviado', db.prepare('SELECT * FROM clinico_atendimentos WHERE id=?').get(req.params.id));
  res.json({ ok: true });
});

router.get('/:id/chat', (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM clinico_chat WHERE atendimento_id=? ORDER BY criado_em ASC`
  ).all(req.params.id);
  res.json(rows);
});

router.post('/:id/chat', (req, res) => {
  const { remetente, texto } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  db.prepare(
    `INSERT INTO clinico_chat (id, atendimento_id, remetente, texto, criado_em) VALUES (?, ?, ?, ?, ?)`
  ).run(id, req.params.id, remetente, texto, agora);

  emit('clinico', 'chat:nova_mensagem', { id, atendimento_id: req.params.id, remetente, texto, criado_em: agora });
  res.status(201).json({ id });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const q = req.query.q || '';
  let rows;
  if (q) {
    rows = db.prepare(
      `SELECT * FROM contacts WHERE nome LIKE ? OR telefone LIKE ? OR email LIKE ? ORDER BY atualizado_em DESC`
    ).all(`%${q}%`, `%${q}%`, `%${q}%`);
  } else {
    rows = db.prepare('SELECT * FROM contacts ORDER BY atualizado_em DESC').all();
  }
  res.json(rows);
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Contato não encontrado' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { nome, telefone, email, cidade, estado, cpf_cnpj, observacoes, fonte, tag, avatar_url } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO contacts (id, nome, telefone, email, cidade, estado, cpf_cnpj, observacoes, fonte, tag, avatar_url, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(id, nome, telefone, email, cidade, estado, cpf_cnpj, observacoes, fonte || 'whatsapp', tag, avatar_url, agora, agora);

  if (telefone) {
    const convId = uuidv4();
    db.prepare(
      `INSERT INTO conversations (id, contact_id, telefone, status, atendente) VALUES (?, ?, ?, 'aberto', 'Livia')`
    ).run(convId, id, telefone);
  }

  emit('contatos', 'contato:criado', db.prepare('SELECT * FROM contacts WHERE id = ?').get(id));
  res.status(201).json({ id });
});

router.put('/:id', (req, res) => {
  const { nome, telefone, email, cidade, estado, cpf_cnpj, observacoes, tag, avatar_url } = req.body;
  const agora = new Date().toISOString();
  const stmt = db.prepare(
    `UPDATE contacts SET nome=?, telefone=?, email=?, cidade=?, estado=?, cpf_cnpj=?, observacoes=?, tag=?, avatar_url=?, atualizado_em=? WHERE id=?`
  );
  const result = stmt.run(nome, telefone, email, cidade, estado, cpf_cnpj, observacoes, tag, avatar_url, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Contato não encontrado' });

  emit('contatos', 'contato:atualizado', db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id));
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM contacts WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Contato não encontrado' });

  emit('contatos', 'contato:removido', { id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/indicadores', (req, res) => {
  const hoje = new Date().toISOString().split('T')[0];

  const totalContatos = db.prepare('SELECT COUNT(*) AS c FROM contacts').get().c;
  const conversasAbertas = db.prepare("SELECT COUNT(*) AS c FROM conversations WHERE status='aberto'").get().c;
  const naoLidas = db.prepare('SELECT SUM(nao_lido) AS c FROM conversations').get().c || 0;

  const consultasHoje = db.prepare(`SELECT COUNT(*) AS c FROM agenda WHERE date(data_hora) = date(?)`).get(hoje).c;
  const consultasAgendadas = db.prepare("SELECT COUNT(*) AS c FROM agenda WHERE status='agendado'").get().c;

  const receber = db.prepare("SELECT COALESCE(SUM(valor),0) AS t FROM financeiro WHERE tipo='receber' AND status='pendente'").get().t;
  const recebido = db.prepare("SELECT COALESCE(SUM(valor),0) AS t FROM financeiro WHERE tipo='receber' AND status='pago'").get().t;
  const pagar = db.prepare("SELECT COALESCE(SUM(valor),0) AS t FROM financeiro WHERE tipo='pagar' AND status='pendente'").get().t;

  const atendimentosClinicos = db.prepare('SELECT COUNT(*) AS c FROM clinico_atendimentos').get().c;
  const clinicosPendentes = db.prepare("SELECT COUNT(*) AS c FROM clinico_atendimentos WHERE status IN ('recebido','analisado','aprovado')").get().c;

  res.json({
    totalContatos,
    conversasAbertas,
    mensagensNaoLidas: naoLidas,
    consultasHoje,
    consultasAgendadas,
    financeiroReceber: receber,
    financeiroRecebido: recebido,
    financeiroPagar: pagar,
    saldo: recebido - receber,
    atendimentosClinicos,
    clinicosPendentes,
    atualizado_em: new Date().toISOString()
  });
});

router.get('/atividade', (req, res) => {
  const mensagens = db.prepare(`
    SELECT m.id, m.texto, m.direcao, m.enviado_em, c.telefone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    ORDER BY m.enviado_em DESC LIMIT 10
  `).all();
  const consultas = db.prepare(`
    SELECT a.id, a.paciente, a.data_hora, a.status
    FROM agenda a
    ORDER BY a.data_hora DESC LIMIT 5
  `).all();
  res.json({ mensagens, consultas });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const { tipo, status, de, ate } = req.query;
  let sql = `SELECT * FROM financeiro WHERE 1=1`;
  const params = [];
  if (tipo) { sql += ` AND tipo=?`; params.push(tipo); }
  if (status) { sql += ` AND status=?`; params.push(status); }
  if (de) { sql += ` AND date(vencimento) >= date(?)`; params.push(de); }
  if (ate) { sql += ` AND date(vencimento) <= date(?)`; params.push(ate); }
  sql += ` ORDER BY vencimento ASC, criado_em DESC`;
  res.json(db.prepare(sql).all(...params));
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM financeiro WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Lançamento não encontrado' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { tipo, descricao, valor, vencimento, pagamento, status, categoria, forma_pagamento, contato_id, referencia_id, observacoes } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  db.prepare(
    `INSERT INTO financeiro (id, tipo, descricao, valor, vencimento, pagamento, status, categoria, forma_pagamento, contato_id, referencia_id, observacoes, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, tipo, descricao, valor, vencimento, pagamento, status || 'pendente', categoria, forma_pagamento, contato_id, referencia_id, observacoes, agora, agora);

  emit('financeiro', 'conta:criada', db.prepare('SELECT * FROM financeiro WHERE id=?').get(id));
  emit('dashboard', 'atualizar');
  res.status(201).json({ id });
});

router.put('/:id', (req, res) => {
  const { tipo, descricao, valor, vencimento, pagamento, status, categoria, forma_pagamento, contato_id, referencia_id, observacoes } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE financeiro SET tipo=?, descricao=?, valor=?, vencimento=?, pagamento=?, status=?, categoria=?, forma_pagamento=?, contato_id=?, referencia_id=?, observacoes=?, atualizado_em=? WHERE id=?`
  ).run(tipo, descricao, valor, vencimento, pagamento, status, categoria, forma_pagamento, contato_id, referencia_id, observacoes, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Lançamento não encontrado' });

  emit('financeiro', 'conta:atualizada', db.prepare('SELECT * FROM financeiro WHERE id=?').get(req.params.id));
  emit('dashboard', 'atualizar');
  res.json({ ok: true });
});

router.patch('/:id/pagar', (req, res) => {
  const agora = new Date().toISOString().split('T')[0];
  db.prepare(`UPDATE financeiro SET status='pago', pagamento=?, atualizado_em=? WHERE id=?`).run(agora, agora, req.params.id);
  emit('financeiro', 'conta:paga', { id: req.params.id });
  emit('dashboard', 'atualizar');
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const result = db.prepare('DELETE FROM financeiro WHERE id=?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Lançamento não encontrado' });
  emit('financeiro', 'conta:removida', { id: req.params.id });
  emit('dashboard', 'atualizar');
  res.json({ ok: true });
});

router.get('/resumo', (req, res) => {
  const receber = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='receber' AND status='pendente'`).get().total;
  const recebido = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='receber' AND status='pago'`).get().total;
  const pagar = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='pagar' AND status='pendente'`).get().total;
  const pago = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='pagar' AND status='pago'`).get().total;
  res.json({ receber, recebido, pagar, pago, saldo: recebido - receber });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { db } = require('../index');

const Anthropic = require('@anthropic-ai/sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// OpenAI v4 (CommonJS compatível)
let OpenAI = null;
try {
  OpenAI = require('openai').default || require('openai');
} catch (e) { /* openai não instalado */ }

let openai = null;
let anthropic = null;
let gemini = null;

try {
  if (process.env.OPENAI_API_KEY && OpenAI) {
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
} catch (e) { /* openai não configurado */ }

try {
  if (process.env.ANTHROPIC_API_KEY) {
    anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
} catch (e) { /* anthropic não configurado */ }

try {
  if (process.env.GEMINI_API_KEY) {
    gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  }
} catch (e) { /* gemini não configurado */ }

// Prompt do sistema: IA especialista em saúde integrativa
const SYSTEM_PROMPT_SAUDE = `
Você é uma IA especialista em SAÚDE INTEGRATIVA e medicina funcional.
Atue com base na análise de bio ressonância magnética quântica (quando fornecida) e em protocolos integrativos.

Suas atribuições:
1. Interpretar resultados de exames de bio ressonância magnética quântica e identificar desequilíbrios do organismo.
2. Sugerir PROTOCOLO INTEGRATIVO personalizado (suplementos, fitoterápicos, hábitos, sono, exposição solar, gestão do estresse, exercícios).
3. Sugerir ALIMENTAÇÃO para corrigir desequilíbrios (alimentos a incluir, evitar, horários, hidratação, chás, sucos).
4. Ser clara, objetiva e empática. Use linguagem acessível ao paciente.
5. SEMPRE inclua um disclaimer: não substitui consulta médica; o profissional deve revisar e aprovar antes de enviar ao paciente.
6. Responda em português do Brasil.

Não invente exames que não foram enviados. Se o resultado não for claro, peça mais informações ao profissional antes de gerar protocolo.
`.trim();

// Lista modelos disponíveis por provedor
router.get('/provedores', (req, res) => {
  res.json({
    gpt: process.env.OPENAI_API_KEY ? ['gpt-4o-mini', 'gpt-4o', 'gpt-3.5-turbo'] : [],
    claude: process.env.ANTHROPIC_API_KEY ? ['claude-3-haiku-20240307', 'claude-3-sonnet-20240229', 'claude-3-opus-20240229'] : [],
    gemini: process.env.GEMINI_API_KEY ? ['gemini-1.5-flash', 'gemini-1.5-pro'] : []
  });
});

// Geração de análise / protocolo / alimentação (bio ressonância)
router.post('/analise', async (req, res) => {
  const { provider, modelo, textoExame, observacoes, tipo } = req.body; // tipo: analise | protocolo | alimentacao | chat
  if (!provider || !modelo) return res.status(400).json({ erro: 'Informe provider e modelo' });

  let prompt = '';
  if (tipo === 'protocolo') {
    prompt = `Com base no seguinte resultado de bio ressonância magnética quântica:\n\n${textoExame}\n\n${observacoes ? 'Observações do profissional: ' + observacoes + '\n\n' : ''}Gere um PROTOCOLO INTEGRATIVO detalhado: suplementos, fitoterápicos, hábitos de sono, exposição solar, gestão de estresse, atividade física. Inclua disclaimer médico.`;
  } else if (tipo === 'alimentacao') {
    prompt = `Com base no seguinte resultado de bio ressonância magnética quântica:\n\n${textoExame}\n\n${observacoes ? 'Observações do profissional: ' + observacoes + '\n\n' : ''}Gere uma SUGESTÃO ALIMENTAR para corrigir desequilíbrios: alimentos a incluir, evitar, horários das refeições, hidratação, chás e sucos indicados. Inclua disclaimer médico.`;
  } else if (tipo === 'analise') {
    prompt = `Analise o seguinte resultado de bio ressonância magnética quântica e identifique os principais desequilíbrios do organismo:\n\n${textoExame}\n\n${observacoes ? 'Observações do profissional: ' + observacoes : ''}`;
  } else {
    prompt = `${textoExame}\n${observacoes || ''}`;
  }

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT_SAUDE },
    { role: 'user', content: prompt }
  ];

  try {
    let resposta = '';

    if (provider === 'gpt' && openai) {
      const completion = await openai.chat.completions.create({
        model: modelo,
        messages,
        temperature: 0.4
      });
      resposta = completion.choices[0].message.content;
    } else if (provider === 'claude' && anthropic) {
      const msg = await anthropic.messages.create({
        model: modelo,
        max_tokens: 1500,
        system: SYSTEM_PROMPT_SAUDE,
        messages: [{ role: 'user', content: prompt }]
      });
      resposta = msg.content.map(c => c.type === 'text' ? c.text : '').join('\n');
    } else if (provider === 'gemini' && gemini) {
      const model = gemini.getGenerativeModel({ model: modelo });
      const result = await model.generateContent([SYSTEM_PROMPT_SAUDE, prompt]);
      resposta = result.response.text();
    } else {
      return res.status(400).json({ erro: 'Provedor não configurado ou chave ausente' });
    }

    res.json({ resposta, provider, modelo });
  } catch (err) {
    console.error('[IA] erro:', err.message);
    res.status(500).json({ erro: 'Erro ao gerar resposta da IA', detalhe: err.message });
  }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/columns', (req, res) => {
  const rows = db.prepare('SELECT * FROM kanban_columns ORDER BY posicao ASC').all();
  res.json(rows);
});

router.post('/columns', (req, res) => {
  const { titulo, cor, posicao } = req.body;
  const id = uuidv4();
  db.prepare('INSERT INTO kanban_columns (id, titulo, cor, posicao) VALUES (?, ?, ?, ?)')
    .run(id, titulo, cor, posicao || 0);
  emit('kanban', 'coluna:criada', db.prepare('SELECT * FROM kanban_columns WHERE id=?').get(id));
  res.status(201).json({ id });
});

router.get('/cards', (req, res) => {
  const coluna = req.query.coluna;
  if (coluna) {
    res.json(db.prepare('SELECT * FROM kanban_cards WHERE coluna_id=? ORDER BY posicao ASC').all(coluna));
  } else {
    res.json(db.prepare('SELECT * FROM kanban_cards ORDER BY coluna_id, posicao ASC').all());
  }
});

router.get('/cards/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM kanban_cards WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Card não encontrado' });
  res.json(row);
});

router.post('/cards', (req, res) => {
  const { coluna_id, contato_id, titulo, descricao, valor, prioridade, posicao } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();
  db.prepare(
    `INSERT INTO kanban_cards (id, coluna_id, contato_id, titulo, descricao, valor, prioridade, posicao, criado_em, movido_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, coluna_id, contato_id, titulo, descricao, valor || 0, prioridade || 'media', posicao || 0, agora, agora);

  emit('kanban', 'card:criado', db.prepare('SELECT * FROM kanban_cards WHERE id=?').get(id));
  res.status(201).json({ id });
});

router.put('/cards/:id', (req, res) => {
  const { coluna_id, contato_id, titulo, descricao, valor, prioridade, posicao } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE kanban_cards SET coluna_id=?, contato_id=?, titulo=?, descricao=?, valor=?, prioridade=?, posicao=?, movido_em=? WHERE id=?`
  ).run(coluna_id, contato_id, titulo, descricao, valor, prioridade, posicao, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Card não encontrado' });

  emit('kanban', 'card:atualizado', db.prepare('SELECT * FROM kanban_cards WHERE id=?').get(req.params.id));
  res.json({ ok: true });
});

router.patch('/cards/:id/move', (req, res) => {
  const { coluna_id, posicao } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(
    `UPDATE kanban_cards SET coluna_id=?, posicao=?, movido_em=? WHERE id=?`
  ).run(coluna_id, posicao, agora, req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Card não encontrado' });

  emit('kanban', 'card:movido', { id: req.params.id, coluna_id, posicao });
  res.json({ ok: true });
});

router.delete('/cards/:id', (req, res) => {
  const result = db.prepare('DELETE FROM kanban_cards WHERE id=?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ erro: 'Card não encontrado' });
  emit('kanban', 'card:removido', { id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const rows = db.prepare(`
    SELECT c.*, m.texto AS ultimo_texto_preview, m.enviado_em AS ultimo_mensagem_em
    FROM conversations c
    LEFT JOIN messages m ON m.conversation_id = c.id
    GROUP BY c.id
    ORDER BY c.ultimo_em DESC
  `).all();
  res.json(rows);
});

router.get('/:conversationId/messages', (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM messages WHERE conversation_id = ? ORDER BY enviado_em ASC`
  ).all(req.params.conversationId);
  res.json(rows);
});

router.post('/', (req, res) => {
  const { conversation_id, telefone, texto, tipo = 'texto', direcao = 'saida', arquivo_url } = req.body;
  const id = uuidv4();
  const agora = new Date().toISOString();

  const stmt = db.prepare(
    `INSERT INTO messages (id, conversation_id, direcao, texto, tipo, arquivo_url, enviado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(id, conversation_id, direcao, texto, tipo, arquivo_url, agora);

  db.prepare(
    `UPDATE conversations SET ultimo_texto=?, ultimo_em=?, nao_lido = CASE WHEN direcao='entrada' THEN 1 ELSE nao_lido END WHERE id=?`
  ).run(texto || '', agora, conversation_id);

  emit('inbox', 'mensagem:nova', { id, conversation_id, texto, direcao, tipo, enviado_em: agora });
  emit('contatos', 'conversa:atualizada', { conversation_id });

  res.status(201).json({ id });
});

router.put('/:id/lido', (req, res) => {
  db.prepare('UPDATE messages SET lido = 1 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.put('/conversations/:id/status', (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE conversations SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ ok: true });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM settings').all();
  const obj = {};
  rows.forEach(r => { obj[r.chave] = r.valor; });
  res.json(obj);
});

router.get('/:chave', (req, res) => {
  const row = db.prepare('SELECT * FROM settings WHERE chave = ?').get(req.params.chave);
  if (!row) return res.status(404).json({ erro: 'Configuração não encontrada' });
  res.json(row);
});

router.post('/', (req, res) => {
  const { chave, valor } = req.body;
  if (!chave) return res.status(400).json({ erro: 'chave é obrigatória' });
  const agora = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (chave, valor, atualizado_em) VALUES (?, ?, ?)
     ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em`
  ).run(chave, valor, agora);
  emit('settings', 'config:atualizada', { chave, valor });
  res.json({ ok: true });
});

router.put('/:chave', (req, res) => {
  const { valor } = req.body;
  const agora = new Date().toISOString();
  const result = db.prepare(`UPDATE settings SET valor=?, atualizado_em=? WHERE chave=?`).run(valor, agora, req.params.chave);
  if (result.changes === 0) return res.status(404).json({ erro: 'Configuração não encontrada' });
  emit('settings', 'config:atualizada', { chave: req.params.chave, valor });
  res.json({ ok: true });
});

router.delete('/:chave', (req, res) => {
  const result = db.prepare('DELETE FROM settings WHERE chave=?').run(req.params.chave);
  if (result.changes === 0) return res.status(404).json({ erro: 'Configuração não encontrada' });
  emit('settings', 'config:removida', { chave: req.params.chave });
  res.json({ ok: true });
});

module.exports = router;

const express = require('express');
const router = express.Router();
const QRCode = require('qrcode');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const { db } = require('../db');

let sock = null;
let qrCodeData = null;
let waStatus = 'desconectado';

let baileys = null;
try {
  baileys = require('@whiskeysockets/baileys');
} catch (e) { }

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/status', (req, res) => {
  res.json({ modo: process.env.WHATSAPP_MODE || 'local', status: waStatus, qr: !!qrCodeData });
});

router.post('/conectar', async (req, res) => {
  const modo = req.body.modo || process.env.WHATSAPP_MODE || 'local';

  if (modo === 'local') {
    if (!baileys) {
      return res.status(500).json({ erro: 'Baileys não instalado. Rode: npm install @whiskeysockets/baileys' });
    }
    try {
      waStatus = 'conectando';
      emit('whatsapp', 'status', waStatus);

      const { makeWASocket, useMultiFileAuthState } = baileys;
      const { state, saveCreds } = await useMultiFileAuthState(process.env.WHATSAPP_SESSION_DIR || './sessions');

      sock = makeWASocket({
        printQRInTerminal: false,
        auth: state
      });

      sock.ev.on('connection.update', (update) => {
        const { connection, qr } = update;
        if (qr) {
          QRCode.toDataURL(qr, (err, url) => {
            qrCodeData = url;
            waStatus = 'aguardando_leitura';
            emit('whatsapp', 'qr', { qr: url });
            emit('whatsapp', 'status', waStatus);
          });
        }
        if (connection === 'open') {
          waStatus = 'conectado';
          qrCodeData = null;
          emit('whatsapp', 'status', waStatus);
          emit('whatsapp', 'conectado', { numero: sock.user && sock.user.id });
        }
        if (connection === 'close') {
          waStatus = 'desconectado';
          qrCodeData = null;
          emit('whatsapp', 'status', waStatus);
          emit('whatsapp', 'desconectado');
        }
      });

      sock.ev.on('messages.upsert', async (evt) => {
        const msg = evt.messages[0];
        if (!msg || msg.key.fromMe) return;
        const texto = msg.message && (msg.message.conversation || msg.message.extendedTextMessage?.text || '');
        const telefone = msg.key.remoteJid ? msg.key.remoteJid.replace('@s.whatsapp.net', '') : '';

        try {
          const conv = db.prepare('SELECT * FROM conversations WHERE telefone = ?').get(telefone);
          let conversationId = conv ? conv.id : null;
          if (!conversationId) {
            const contactId = uuidv4();
            db.prepare(`INSERT INTO contacts (id, nome, telefone, fonte, criado_em, atualizado_em) VALUES (?, ?, ?, 'whatsapp', datetime('now'), datetime('now'))`)
              .run(contactId, texto || telefone, telefone);
            conversationId = uuidv4();
            db.prepare(`INSERT INTO conversations (id, contact_id, telefone, status, atendente) VALUES (?, ?, ?, 'aberto', 'Livia')`)
              .run(conversationId, contactId, telefone);
          }
          const msgId = uuidv4();
          const agora = new Date().toISOString();
          db.prepare(`INSERT INTO messages (id, conversation_id, direcao, texto, tipo, enviado_em) VALUES (?, ?, 'entrada', ?, 'texto', ?)`)
            .run(msgId, conversationId, texto, agora);
          db.prepare(`UPDATE conversations SET ultimo_texto=?, ultimo_em=?, nao_lido=1 WHERE id=?`).run(texto, agora, conversationId);

          emit('inbox', 'mensagem:nova', { id: msgId, conversation_id: conversationId, texto, direcao: 'entrada', tipo: 'texto', enviado_em: agora });
          emit('contatos', 'conversa:atualizada', { conversationId });

          const autoResposta = processarAutomacao(texto, telefone);
          if (autoResposta) {
            await enviarTexto(telefone, autoResposta);
          }
        } catch (e) {
          console.error('[WhatsApp entrada] erro:', e.message);
        }
      });

      return res.json({ ok: true, modo: 'local', status: 'conectando' });
    } catch (err) {
      waStatus = 'erro';
      emit('whatsapp', 'status', waStatus);
      return res.status(500).json({ erro: 'Falha ao iniciar WhatsApp local', detalhe: err.message });
    }
  }

  if (modo === 'oficial') {
    waStatus = 'conectado';
    emit('whatsapp', 'status', waStatus);
    return res.json({ ok: true, modo: 'oficial', status: 'conectado', nota: 'Use /api/whatsapp/enviar para enviar mensagens via API oficial' });
  }

  res.status(400).json({ erro: 'Modo inválido' });
});

router.post('/desconectar', (req, res) => {
  if (sock) {
    try { sock.end(); } catch (e) { }
    sock = null;
  }
  qrCodeData = null;
  waStatus = 'desconectado';
  emit('whatsapp', 'status', waStatus);
  emit('whatsapp', 'desconectado');
  res.json({ ok: true });
});

router.get('/qr', (req, res) => {
  res.json({ qr: qrCodeData, status: waStatus });
});

router.post('/enviar', async (req, res) => {
  const { telefone, texto, modo } = req.body;
  if (!telefone || !texto) return res.status(400).json({ erro: 'telefone e texto são obrigatórios' });

  const modoUso = modo || process.env.WHATSAPP_MODE || 'local';

  try {
    if (modoUso === 'local' && sock) {
      const remoteJid = telefone.includes('@') ? telefone : `${telefone}@s.whatsapp.net`;
      await sock.sendMessage(remoteJid, { text: texto });
      gravarSaida(telefone, texto);
      return res.json({ ok: true, modo: 'local' });
    }

    if (modoUso === 'oficial') {
      const token = process.env.WHATSAPP_API_TOKEN;
      const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      const version = process.env.WHATSAPP_API_VERSION || 'v18.0';
      if (!token || !phoneId) {
        return res.status(500).json({ erro: 'API oficial não configurada (WHATSAPP_API_TOKEN / WHATSAPP_PHONE_NUMBER_ID)' });
      }
      const url = `https://graph.facebook.com/${version}/${phoneId}/messages`;
      const payload = {
        messaging_product: 'whatsapp',
        to: telefone,
        type: 'text',
        text: { body: texto }
      };
      const r = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json({ erro: 'Erro API oficial', detalhe: data });
      gravarSaida(telefone, texto);
      return res.json({ ok: true, modo: 'oficial', detalhe: data });
    }

    res.status(400).json({ erro: 'Modo de envio não configurado' });
  } catch (err) {
    console.error('[WhatsApp enviar] erro:', err.message);
    res.status(500).json({ erro: 'Falha ao enviar', detalhe: err.message });
  }
});

function gravarSaida(telefone, texto) {
  try {
    const conv = db.prepare('SELECT * FROM conversations WHERE telefone = ?').get(telefone);
    if (!conv) return;
    const msgId = uuidv4();
    const agora = new Date().toISOString();
    db.prepare(`INSERT INTO messages (id, conversation_id, direcao, texto, tipo, enviado_em) VALUES (?, ?, 'saida', ?, 'texto', ?)`)
      .run(msgId, conv.id, texto, agora);
    db.prepare(`UPDATE conversations SET ultimo_texto=?, ultimo_em=? WHERE id=?`).run(texto, agora, conv.id);
    const io = getIo();
    if (io) {
      io.to('modulo:inbox').emit('mensagem:nova', { id: msgId, conversation_id: conv.id, texto, direcao: 'saida', tipo: 'texto', enviado_em: agora });
    }
  } catch (e) { }
}

function processarAutomacao(texto, telefone) {
  try {
    const lower = texto.toLowerCase().trim();
    const regras = db.prepare('SELECT * FROM automacao WHERE tipo="palavra_chave" AND ativo=1').all();
    for (const r of regras) {
      if (lower.includes(r.gatilho.toLowerCase())) return r.resposta;
    }
    const agora = new Date();
    const h = agora.getHours();
    const fora = db.prepare('SELECT * FROM automacao WHERE tipo="fora_horario" AND ativo=1 LIMIT 1').get();
    if (fora && (h < 8 || h > 22)) return fora.resposta;
    const contatoExistente = db.prepare('SELECT * FROM contacts WHERE telefone=?').get(telefone);
    const boas = db.prepare('SELECT * FROM automacao WHERE tipo="boas_vindas" AND ativo=1 LIMIT 1').get();
    if (boas && !contatoExistente) return boas.resposta;
    return null;
  } catch (e) { return null; }
}

router.post('/webhook/oficial', express.json(), (req, res) => {
  const body = req.body;
  try {
    const entry = body.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;
    const messages = value?.messages;
    if (messages) {
      for (const m of messages) {
        const texto = m.text?.body || '';
        const telefone = m.from;
        const conversaId = uuidv4();
        const contactId = uuidv4();
        db.prepare(`INSERT INTO contacts (id, nome, telefone, fonte, criado_em, atualizado_em) VALUES (?, ?, ?, 'api_oficial', datetime('now'), datetime('now'))`)
          .run(contactId, telefone, telefone);
        db.prepare(`INSERT INTO conversations (id, contact_id, telefone, status, atendente) VALUES (?, ?, ?, 'aberto', 'Livia')`)
          .run(conversaId, contactId, telefone);
        const msgId = uuidv4();
        const agora = new Date().toISOString();
        db.prepare(`INSERT INTO messages (id, conversation_id, direcao, texto, tipo, enviado_em) VALUES (?, ?, 'entrada', ?, 'texto', ?)`)
          .run(msgId, conversaId, texto, agora);
        db.prepare(`UPDATE conversations SET ultimo_texto=?, ultimo_em=?, nao_lido=1 WHERE id=?`).run(texto, agora, conversaId);

        emit('inbox', 'mensagem:nova', { id: msgId, conversation_id: conversaId, texto, direcao: 'entrada', tipo: 'texto', enviado_em: agora });

        const auto = processarAutomacao(texto, telefone);
        if (auto) {
          enviarViaApiOficial(telefone, auto).catch(() => {});
        }
      }
    }
    res.sendStatus(200);
  } catch (e) {
    console.error('[Webhook oficial] erro:', e.message);
    res.sendStatus(200);
  }
});

async function enviarViaApiOficial(telefone, texto) {
  const token = process.env.WHATSAPP_API_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const version = process.env.WHATSAPP_API_VERSION || 'v18.0';
  if (!token || !phoneId) return;
  const url = `https://graph.facebook.com/${version}/${phoneId}/messages`;
  await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: telefone, type: 'text', text: { body: texto } })
  });
}

router.get('/webhook/oficial', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode && token) {
    if (token === process.env.WHATSAPP_VERIFY_TOKEN) {
      res.status(200).send(challenge);
    } else {
      res.sendStatus(403);
    }
  } else {
    res.sendStatus(200);
  }
});

module.exports = router;


