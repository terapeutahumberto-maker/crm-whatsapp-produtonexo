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

