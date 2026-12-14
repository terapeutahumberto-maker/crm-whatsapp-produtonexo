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
    `UPDATE kanban_cards SET coluna_id=?, posicao=?, movido_em=?, automatico=0 WHERE id=?`
  ).run(coluna_id, posicao || 0, agora, req.params.id);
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

