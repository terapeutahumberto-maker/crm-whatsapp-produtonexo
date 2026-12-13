const express = require('express');
const router = express.Router();
const QRCode = require('qrcode');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const { db } = require('../db');

let sock = null;
let qrCodeData = null;
let waStatus = 'desconectado';

let baileys = null;
try {
  baileys = require('@whiskeysockets/baileys');
} catch (e) { }

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/status', (req, res) => {
  res.json({ modo: process.env.WHATSAPP_MODE || 'local', status: waStatus, qr: !!qrCodeData });
});

router.post('/conectar', async (req, res) => {
  const modo = req.body.modo || process.env.WHATSAPP_MODE || 'local';

  if (modo === 'local') {
    if (!baileys) {
      return res.status(500).json({ erro: 'Baileys não instalado. Rode: npm install @whiskeysockets/baileys' });
    }
    try {
      waStatus = 'conectando';
      emit('whatsapp', 'status', waStatus);

      const { makeWASocket, useMultiFileAuthState } = baileys;
      const { state, saveCreds } = await useMultiFileAuthState(process.env.WHATSAPP_SESSION_DIR || './sessions');

      sock = makeWASocket({
        printQRInTerminal: false,
        auth: state
      });

      sock.ev.on('connection.update', (update) => {
        const { connection, qr } = update;
        if (qr) {
          QRCode.toDataURL(qr, (err, url) => {
            qrCodeData = url;
            waStatus = 'aguardando_leitura';
            emit('whatsapp', 'qr', { qr: url });
            emit('whatsapp', 'status', waStatus);
          });
        }
        if (connection === 'open') {
          waStatus = 'conectado';
          qrCodeData = null;
          emit('whatsapp', 'status', waStatus);
          emit('whatsapp', 'conectado', { numero: sock.user && sock.user.id });
        }
        if (connection === 'close') {
          waStatus = 'desconectado';
          qrCodeData = null;
          emit('whatsapp', 'status', waStatus);
          emit('whatsapp', 'desconectado');
        }
      });

      sock.ev.on('messages.upsert', async (evt) => {
        const msg = evt.messages[0];
        if (!msg || msg.key.fromMe) return;
        const texto = msg.message && (msg.message.conversation || msg.message.extendedTextMessage?.text || '');
        const telefone = msg.key.remoteJid ? msg.key.remoteJid.replace('@s.whatsapp.net', '') : '';

        try {
          const jaConhecido = !!db.prepare('SELECT id FROM contacts WHERE telefone = ?').get(telefone);
          const conv = db.prepare("SELECT * FROM conversations WHERE telefone = ? AND (origem IS NULL OR origem <> 'livia')").get(telefone);
          let conversationId = conv ? conv.id : null;
          if (!conversationId) {
            let contactId = (db.prepare('SELECT id FROM contacts WHERE telefone = ?').get(telefone) || {}).id;
            if (!contactId) {
              contactId = uuidv4();
              db.prepare(`INSERT INTO contacts (id, nome, telefone, fonte, criado_em, atualizado_em) VALUES (?, ?, ?, 'whatsapp', datetime('now'), datetime('now'))`)
                .run(contactId, telefone, telefone);
            }
            conversationId = uuidv4();
            db.prepare(`INSERT INTO conversations (id, contact_id, telefone, status, atendente) VALUES (?, ?, ?, 'aberto', 'Livia')`)
              .run(conversationId, contactId, telefone);
          }
          const msgId = uuidv4();
          const agora = new Date().toISOString();
          db.prepare(`INSERT INTO messages (id, conversation_id, direcao, texto, tipo, enviado_em) VALUES (?, ?, 'entrada', ?, 'texto', ?)`)
            .run(msgId, conversationId, texto, agora);
          db.prepare(`UPDATE conversations SET ultimo_texto=?, ultimo_em=?, nao_lido=1 WHERE id=?`).run(texto, agora, conversationId);

          emit('inbox', 'mensagem:nova', { id: msgId, conversation_id: conversationId, texto, direcao: 'entrada', tipo: 'texto', enviado_em: agora });
          emit('contatos', 'conversa:atualizada', { conversationId });

          const autoResposta = processarAutomacao(texto, telefone, jaConhecido);
          if (autoResposta) {
            await enviarTexto(telefone, autoResposta);
          }
        } catch (e) {
          console.error('[WhatsApp entrada] erro:', e.message);
        }
      });

      return res.json({ ok: true, modo: 'local', status: 'conectando' });
    } catch (err) {
      waStatus = 'erro';
      emit('whatsapp', 'status', waStatus);
      return res.status(500).json({ erro: 'Falha ao iniciar WhatsApp local', detalhe: err.message });
    }
  }

  if (modo === 'oficial') {
    waStatus = 'conectado';
    emit('whatsapp', 'status', waStatus);
    return res.json({ ok: true, modo: 'oficial', status: 'conectado', nota: 'Use /api/whatsapp/enviar para enviar mensagens via API oficial' });
  }

  res.status(400).json({ erro: 'Modo inválido' });
});

router.post('/desconectar', (req, res) => {
  if (sock) {
    try { sock.end(); } catch (e) { }
    sock = null;
  }
  qrCodeData = null;
  waStatus = 'desconectado';
  emit('whatsapp', 'status', waStatus);
  emit('whatsapp', 'desconectado');
  res.json({ ok: true });
});

router.get('/qr', (req, res) => {
  res.json({ qr: qrCodeData, status: waStatus });
});

router.post('/enviar', async (req, res) => {
  const { telefone, texto, modo } = req.body;
  if (!telefone || !texto) return res.status(400).json({ erro: 'telefone e texto são obrigatórios' });

  const modoUso = modo || process.env.WHATSAPP_MODE || 'local';

  try {
    if (modoUso === 'local' && sock) {
      const remoteJid = telefone.includes('@') ? telefone : `${telefone}@s.whatsapp.net`;
      await sock.sendMessage(remoteJid, { text: texto });
      gravarSaida(telefone, texto);
      return res.json({ ok: true, modo: 'local' });
    }

    if (modoUso === 'oficial') {
      const token = process.env.WHATSAPP_API_TOKEN;
      const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      const version = process.env.WHATSAPP_API_VERSION || 'v18.0';
      if (!token || !phoneId) {
        return res.status(500).json({ erro: 'API oficial não configurada (WHATSAPP_API_TOKEN / WHATSAPP_PHONE_NUMBER_ID)' });
      }
      const url = `https://graph.facebook.com/${version}/${phoneId}/messages`;
      const payload = {
        messaging_product: 'whatsapp',
        to: telefone,
        type: 'text',
        text: { body: texto }
      };
      const r = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await r.json();
      if (!r.ok) return res.status(r.status).json({ erro: 'Erro API oficial', detalhe: data });
      gravarSaida(telefone, texto);
      return res.json({ ok: true, modo: 'oficial', detalhe: data });
    }

    res.status(400).json({ erro: 'Modo de envio não configurado' });
  } catch (err) {
    console.error('[WhatsApp enviar] erro:', err.message);
    res.status(500).json({ erro: 'Falha ao enviar', detalhe: err.message });
  }
});

async function enviarTexto(telefone, texto) {
  if (!sock) return;
  const remoteJid = String(telefone).includes('@') ? telefone : `${telefone}@s.whatsapp.net`;
  await sock.sendMessage(remoteJid, { text: texto });
  gravarSaida(telefone, texto);
}

function gravarSaida(telefone, texto) {
  try {
    const conv = db.prepare("SELECT * FROM conversations WHERE telefone = ? AND (origem IS NULL OR origem <> 'livia')").get(telefone);
    if (!conv) return;
    const msgId = uuidv4();
    const agora = new Date().toISOString();
    db.prepare(`INSERT INTO messages (id, conversation_id, direcao, texto, tipo, enviado_em) VALUES (?, ?, 'saida', ?, 'texto', ?)`)
      .run(msgId, conv.id, texto, agora);
    db.prepare(`UPDATE conversations SET ultimo_texto=?, ultimo_em=? WHERE id=?`).run(texto, agora, conv.id);
    const io = getIo();
    if (io) {
      io.to('modulo:inbox').emit('mensagem:nova', { id: msgId, conversation_id: conv.id, texto, direcao: 'saida', tipo: 'texto', enviado_em: agora });
    }
  } catch (e) { }
}

function processarAutomacao(texto, telefone, jaConhecido) {
  try {
    const lower = texto.toLowerCase().trim();
    const regras = db.prepare("SELECT * FROM automacao WHERE tipo='palavra_chave' AND ativo=1").all();
    for (const r of regras) {
      if (lower.includes(r.gatilho.toLowerCase())) return r.resposta;
    }
    const agora = new Date();
    const h = agora.getHours();
    const fora = db.prepare("SELECT * FROM automacao WHERE tipo='fora_horario' AND ativo=1 LIMIT 1").get();
    if (fora && (h < 8 || h > 22)) return fora.resposta;
    const boas = db.prepare("SELECT * FROM automacao WHERE tipo='boas_vindas' AND ativo=1 LIMIT 1").get();
    if (boas && !jaConhecido) return boas.resposta;
    return null;
  } catch (e) { return null; }
}

// Confere a assinatura da Meta (X-Hub-Signature-256) quando WHATSAPP_APP_SECRET estiver no .env.
function assinaturaMetaOk(req) {
  const segredo = process.env.WHATSAPP_APP_SECRET;
  if (!segredo) return true;
  const recebida = String(req.headers['x-hub-signature-256'] || '');
  if (!recebida.startsWith('sha256=') || !req.rawBody) return false;
  const esperada = 'sha256=' + require('crypto').createHmac('sha256', segredo).update(req.rawBody).digest('hex');
  const a = Buffer.from(recebida); const b = Buffer.from(esperada);
  return a.length === b.length && require('crypto').timingSafeEqual(a, b);
}

router.post('/webhook/oficial', (req, res) => {
  if (!assinaturaMetaOk(req)) return res.sendStatus(403);
  const body = req.body;
  try {
    const entry = body.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;
    const messages = value?.messages;
    if (messages) {
      for (const m of messages) {
        const texto = m.text?.body || '';
        const telefone = String(m.from || '').replace(/\D+/g, '');
        if (!telefone) continue;
        const contatoAntes = db.prepare('SELECT * FROM contacts WHERE telefone = ?').get(telefone);
        let contactId = contatoAntes ? contatoAntes.id : null;
        if (!contactId) {
          contactId = uuidv4();
          db.prepare(`INSERT INTO contacts (id, nome, telefone, fonte, criado_em, atualizado_em) VALUES (?, ?, ?, 'api_oficial', ?, ?)`)
            .run(contactId, telefone, telefone, new Date().toISOString(), new Date().toISOString());
        }
        let conv = db.prepare("SELECT * FROM conversations WHERE telefone = ? AND (origem IS NULL OR origem <> 'livia')").get(telefone);
        const conversaId = conv ? conv.id : uuidv4();
        if (!conv) {
          db.prepare(`INSERT INTO conversations (id, contact_id, telefone, status, atendente) VALUES (?, ?, ?, 'aberto', 'Livia')`)
            .run(conversaId, contactId, telefone);
        }
        const msgId = uuidv4();
        const agora = new Date().toISOString();
        db.prepare(`INSERT INTO messages (id, conversation_id, direcao, texto, tipo, enviado_em) VALUES (?, ?, 'entrada', ?, 'texto', ?)`)
          .run(msgId, conversaId, texto, agora);
        db.prepare(`UPDATE conversations SET ultimo_texto=?, ultimo_em=?, nao_lido=1 WHERE id=?`).run(texto, agora, conversaId);

        emit('inbox', 'mensagem:nova', { id: msgId, conversation_id: conversaId, texto, direcao: 'entrada', tipo: 'texto', enviado_em: agora });

        const auto = processarAutomacao(texto, telefone, !!contatoAntes);
        if (auto) {
          enviarViaApiOficial(telefone, auto).catch(() => {});
        }
      }
    }
    res.sendStatus(200);
  } catch (e) {
    console.error('[Webhook oficial] erro:', e.message);
    res.sendStatus(200);
  }
});

async function enviarViaApiOficial(telefone, texto) {
  const token = process.env.WHATSAPP_API_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const version = process.env.WHATSAPP_API_VERSION || 'v18.0';
  if (!token || !phoneId) return;
  const url = `https://graph.facebook.com/${version}/${phoneId}/messages`;
  await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: telefone, type: 'text', text: { body: texto } })
  });
}

router.get('/webhook/oficial', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode && token) {
    if (token === process.env.WHATSAPP_VERIFY_TOKEN) {
      res.status(200).send(challenge);
    } else {
      res.sendStatus(403);
    }
  } else {
    res.sendStatus(200);
  }
});

module.exports = router;

