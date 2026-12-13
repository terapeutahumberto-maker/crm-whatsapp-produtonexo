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

router.get('/resumo', (req, res) => {
  const receber = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='receber' AND status='pendente'`).get().total;
  const recebido = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='receber' AND status='pago'`).get().total;
  const pagar = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='pagar' AND status='pendente'`).get().total;
  const pago = db.prepare(`SELECT COALESCE(SUM(valor),0) AS total FROM financeiro WHERE tipo='pagar' AND status='pago'`).get().total;
  res.json({ receber, recebido, pagar, pago, saldo: recebido - pago });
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
  const r = db.prepare(`UPDATE financeiro SET status='pago', pagamento=?, atualizado_em=? WHERE id=?`).run(agora, new Date().toISOString(), req.params.id);
  if (r.changes === 0) return res.status(404).json({ erro: 'Lançamento não encontrado' });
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

module.exports = router;

