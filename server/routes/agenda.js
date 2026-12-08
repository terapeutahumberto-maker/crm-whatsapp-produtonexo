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

