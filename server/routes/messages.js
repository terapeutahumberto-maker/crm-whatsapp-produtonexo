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
    SELECT c.*, ct.nome AS contato_nome, c.ultimo_texto AS ultimo_texto_preview, c.ultimo_em AS ultimo_mensagem_em
    FROM conversations c
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    ORDER BY c.ultimo_em DESC
  `).all();
  res.json(rows);
});

router.get('/:conversationId/messages', (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM messages WHERE conversation_id = ? ORDER BY enviado_em ASC, livia_chave ASC`
  ).all(req.params.conversationId);
  db.prepare('UPDATE conversations SET nao_lido = 0 WHERE id = ?').run(req.params.conversationId);
  res.json(rows);
});

router.post('/', (req, res) => {
  const { conversation_id, telefone, texto, tipo = 'texto', direcao = 'saida', arquivo_url } = req.body;
  const conversa = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversation_id);
  if (!conversa) return res.status(404).json({ erro: 'Conversa não encontrada' });
  if (conversa.origem === 'livia') {
    return res.status(409).json({ erro: 'Conversa atendida pela Lívia: responda pelo WhatsApp da Lívia.' });
  }
  const id = uuidv4();
  const agora = new Date().toISOString();

  const stmt = db.prepare(
    `INSERT INTO messages (id, conversation_id, direcao, texto, tipo, arquivo_url, enviado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(id, conversation_id, direcao, texto, tipo, arquivo_url, agora);

  db.prepare(
    `UPDATE conversations SET ultimo_texto=?, ultimo_em=?, nao_lido = CASE WHEN ?='entrada' THEN 1 ELSE nao_lido END WHERE id=?`
  ).run(texto || '', agora, direcao, conversation_id);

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

