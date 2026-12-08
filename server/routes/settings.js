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

