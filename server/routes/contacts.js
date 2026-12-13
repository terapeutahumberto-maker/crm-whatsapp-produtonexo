const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');
const { normalizarTelefone } = require('../integracoes/livia');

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
  const { nome, email, cidade, estado, cpf_cnpj, observacoes, fonte, tag, avatar_url } = req.body;
  const telefone = req.body.telefone ? normalizarTelefone(req.body.telefone) : null;
  if (telefone && db.prepare('SELECT id FROM contacts WHERE telefone = ?').get(telefone)) {
    return res.status(409).json({ erro: 'Já existe um contato com esse telefone.' });
  }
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
  const { nome, email, cidade, estado, cpf_cnpj, observacoes, tag, avatar_url } = req.body;
  const telefone = req.body.telefone ? normalizarTelefone(req.body.telefone) : null;
  if (telefone) {
    const outro = db.prepare('SELECT id FROM contacts WHERE telefone = ? AND id <> ?').get(telefone, req.params.id);
    if (outro) return res.status(409).json({ erro: 'Já existe outro contato com esse telefone.' });
  }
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

