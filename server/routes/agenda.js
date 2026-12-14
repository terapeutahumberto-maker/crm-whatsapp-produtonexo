const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');
const livia = require('../integracoes/livia');

function emit(modulo, evento, payload) {
  const io = global.__crmIo;
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

const STATUS_VALIDOS = ['agendado', 'confirmado', 'concluido', 'cancelado', 'faltou'];

router.get('/', (req, res) => {
  const { status, contato, de, ate, cidade, origem } = req.query;
  let sql = `SELECT * FROM agenda WHERE 1=1`;
  const params = [];
  if (status) { sql += ` AND status=?`; params.push(status); }
  if (contato) { sql += ` AND contato_id=?`; params.push(contato); }
  if (cidade) { sql += ` AND cidade=?`; params.push(String(cidade).toLowerCase()); }
  if (origem) { sql += ` AND origem=?`; params.push(origem); }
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

router.post('/', async (req, res) => {
  const b = req.body || {};
  let { contato_id, paciente, telefone, tipo, data_hora, duracao, valor, forma_pagamento, observacoes, cidade } = b;
  tipo = String(tipo || 'consulta').toLowerCase();
  if (!data_hora || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(String(data_hora))) {
    return res.status(400).json({ erro: 'Informe data e hora da consulta.' });
  }
  if (contato_id) {
    const c = db.prepare('SELECT * FROM contacts WHERE id=?').get(contato_id);
    if (c) { paciente = paciente || c.nome; telefone = telefone || c.telefone; }
  }
  if (telefone) telefone = livia.normalizarTelefone(telefone);

  // Com a Lívia ligada, a agenda da Hostinger é a única agenda: o CRM lança lá e depois espelha.
  if (livia.ativo() && !b.somente_crm) {
    const cid = String(cidade || '').toLowerCase();
    if (!['gandu', 'camamu'].includes(cid)) return res.status(400).json({ erro: 'Escolha a cidade (Gandu ou Camamu).' });
    if (!['consulta', 'acompanhamento'].includes(tipo)) return res.status(400).json({ erro: 'Tipo deve ser consulta ou acompanhamento.' });
    const [data, hora] = String(data_hora).replace(' ', 'T').split('T');
    try {
      const r = await livia.acaoAgenda({ acao: 'novo', nome: paciente || '', telefone: telefone || '', cidade: cid,
        data, hora: String(hora).slice(0, 5), tipo, observacoes: observacoes || '' });
      if (!r.ok) return res.status(422).json({ erro: r.erro || 'A agenda da Lívia recusou o horário.' });
      const row = r.agendamento ? db.prepare('SELECT * FROM agenda WHERE livia_id=?').get(r.agendamento.id) : null;
      if (row && forma_pagamento) {
        db.prepare('UPDATE agenda SET forma_pagamento=? WHERE id=?').run(forma_pagamento, row.id);
        db.prepare("UPDATE financeiro SET forma_pagamento=? WHERE referencia_id=? AND tipo='receber'").run(forma_pagamento, row.id);
      }
      emit('agenda', 'consulta:criada', row);
      emit('financeiro', 'conta:criada');
      return res.status(201).json({ id: row ? row.id : null, livia_id: r.agendamento ? r.agendamento.id : null, mensagem: r.mensagem });
    } catch (e) {
      return res.status(502).json({ erro: `Não consegui falar com a agenda da Lívia: ${e.message}` });
    }
  }

  // Sem a Lívia: agenda local do CRM
  const id = uuidv4();
  const agora = new Date().toISOString();
  const v = valor !== undefined && valor !== '' && valor !== null ? Number(valor) : (livia.VALORES[tipo] || 0);
  db.prepare(
    `INSERT INTO agenda (id, contato_id, paciente, telefone, tipo, data_hora, duracao, valor, status, forma_pagamento, observacoes, criado_em, cidade, origem, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?, ?, ?, 'crm', ?)`
  ).run(id, contato_id || null, paciente || null, telefone || null, tipo, data_hora, duracao || 30, v,
    forma_pagamento || null, observacoes || null, agora, cidade ? String(cidade).toLowerCase() : null, agora);
  const row = db.prepare('SELECT * FROM agenda WHERE id=?').get(id);
  livia.sincronizarFinanceiro(row);
  emit('agenda', 'consulta:criada', row);
  emit('financeiro', 'conta:criada');
  res.status(201).json({ id });
});

// Muda só o status (Confirmar, Concluir, Cancelar, Faltou). Consulta da Lívia vai para a agenda da Hostinger.
router.patch('/:id/status', async (req, res) => {
  const { status, avisar } = req.body || {};
  if (!STATUS_VALIDOS.includes(status)) return res.status(400).json({ erro: 'Status inválido.' });
  const row = db.prepare('SELECT * FROM agenda WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Agendamento não encontrado' });

  if (row.origem === 'livia' && row.livia_id) {
    const mapa = { confirmado: { acao: 'confirmar' }, concluido: { acao: 'atendido' },
      cancelado: { acao: 'cancelar', avisar: !!avisar }, faltou: { acao: 'presenca', v: 'faltou' } };
    if (!mapa[status]) return res.status(400).json({ erro: 'Esse status não existe na agenda da Lívia.' });
    try {
      const r = await livia.acaoAgenda({ ...mapa[status], id: row.livia_id });
      if (!r.ok) return res.status(422).json({ erro: r.erro || 'A agenda da Lívia recusou a mudança.' });
      emit('agenda', 'consulta:atualizada', db.prepare('SELECT * FROM agenda WHERE id=?').get(row.id));
      emit('dashboard', 'atualizar');
      return res.json({ ok: true, mensagem: r.mensagem });
    } catch (e) {
      return res.status(502).json({ erro: `Não consegui falar com a agenda da Lívia: ${e.message}` });
    }
  }

  db.prepare('UPDATE agenda SET status=?, atualizado_em=? WHERE id=?').run(status, new Date().toISOString(), row.id);
  const nova = db.prepare('SELECT * FROM agenda WHERE id=?').get(row.id);
  if (livia.sincronizarFinanceiro(nova)) emit('financeiro', 'conta:atualizada');
  emit('agenda', 'consulta:atualizada', nova);
  emit('dashboard', 'atualizar');
  res.json({ ok: true });
});

// Edição completa (só consultas do próprio CRM; as da Lívia mudam pela agenda da Lívia).
router.put('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM agenda WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  if (row.origem === 'livia') {
    return res.status(409).json({ erro: 'Consulta da agenda da Lívia: use Confirmar, Concluir, Cancelar ou Faltou.' });
  }
  const b = req.body || {};
  const campos = ['paciente', 'telefone', 'tipo', 'data_hora', 'duracao', 'valor', 'status', 'forma_pagamento', 'pix_status', 'observacoes', 'cidade'];
  const novo = {};
  campos.forEach(c => { novo[c] = b[c] !== undefined ? b[c] : row[c]; });
  if (novo.status && !STATUS_VALIDOS.includes(novo.status)) return res.status(400).json({ erro: 'Status inválido.' });
  db.prepare(
    `UPDATE agenda SET paciente=?, telefone=?, tipo=?, data_hora=?, duracao=?, valor=?, status=?, forma_pagamento=?, pix_status=?, observacoes=?, cidade=?, atualizado_em=? WHERE id=?`
  ).run(...campos.map(c => novo[c]), new Date().toISOString(), row.id);
  const atual = db.prepare('SELECT * FROM agenda WHERE id=?').get(row.id);
  if (livia.sincronizarFinanceiro(atual)) emit('financeiro', 'conta:atualizada');
  emit('agenda', 'consulta:atualizada', atual);
  emit('dashboard', 'atualizar');
  res.json({ ok: true });
});

router.patch('/:id/pix', (req, res) => {
  const { pix_status, pix_txid } = req.body || {};
  const r = db.prepare(`UPDATE agenda SET pix_status=?, pix_txid=? WHERE id=?`).run(pix_status, pix_txid, req.params.id);
  if (r.changes === 0) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  emit('agenda', 'consulta:pix_atualizado', { id: req.params.id, pix_status, pix_txid });
  emit('financeiro', 'conta:atualizada');
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM agenda WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  if (row.origem === 'livia') {
    return res.status(409).json({ erro: 'Consulta da agenda da Lívia não se apaga pelo CRM: use Cancelar.' });
  }
  db.prepare('DELETE FROM agenda WHERE id=?').run(row.id);
  db.prepare("UPDATE financeiro SET status='cancelado' WHERE referencia_id=? AND status='pendente'").run(row.id);
  emit('agenda', 'consulta:removida', { id: row.id });
  emit('financeiro', 'conta:atualizada');
  res.json({ ok: true });
});

module.exports = router;
