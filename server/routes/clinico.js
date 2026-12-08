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

