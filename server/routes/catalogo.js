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

