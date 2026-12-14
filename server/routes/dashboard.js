const express = require('express');
const router = express.Router();
const { db } = require('../db');

function getIo() { return global.__crmIo; }
function emit(modulo, evento, payload) {
  const io = getIo();
  if (!io) return;
  io.to(`modulo:${modulo}`).emit(evento, payload);
}

router.get('/indicadores', (req, res) => {
  const d = new Date();
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const totalContatos = db.prepare('SELECT COUNT(*) AS c FROM contacts').get().c;
  const conversasAbertas = db.prepare("SELECT COUNT(*) AS c FROM conversations WHERE status='aberto'").get().c;
  const naoLidas = db.prepare('SELECT SUM(nao_lido) AS c FROM conversations').get().c || 0;

  const consultasHoje = db.prepare(`SELECT COUNT(*) AS c FROM agenda WHERE date(data_hora) = date(?) AND status <> 'cancelado'`).get(hoje).c;
  const consultasAgendadas = db.prepare("SELECT COUNT(*) AS c FROM agenda WHERE status IN ('agendado','confirmado') AND date(data_hora) >= date(?)").get(hoje).c;

  const receber = db.prepare("SELECT COALESCE(SUM(valor),0) AS t FROM financeiro WHERE tipo='receber' AND status='pendente'").get().t;
  const recebido = db.prepare("SELECT COALESCE(SUM(valor),0) AS t FROM financeiro WHERE tipo='receber' AND status='pago'").get().t;
  const pagar = db.prepare("SELECT COALESCE(SUM(valor),0) AS t FROM financeiro WHERE tipo='pagar' AND status='pendente'").get().t;

  const atendimentosClinicos = db.prepare('SELECT COUNT(*) AS c FROM clinico_atendimentos').get().c;
  const clinicosPendentes = db.prepare("SELECT COUNT(*) AS c FROM clinico_atendimentos WHERE status IN ('recebido','analisado','aprovado')").get().c;

  res.json({
    totalContatos,
    conversasAbertas,
    mensagensNaoLidas: naoLidas,
    consultasHoje,
    consultasAgendadas,
    financeiroReceber: receber,
    financeiroRecebido: recebido,
    financeiroPagar: pagar,
    saldo: recebido - (db.prepare("SELECT COALESCE(SUM(valor),0) AS t FROM financeiro WHERE tipo='pagar' AND status='pago'").get().t || 0),
    atendimentosClinicos,
    clinicosPendentes,
    atualizado_em: new Date().toISOString()
  });
});

router.get('/atividade', (req, res) => {
  const mensagens = db.prepare(`
    SELECT m.id, m.texto, m.direcao, m.enviado_em, c.telefone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    ORDER BY m.enviado_em DESC LIMIT 10
  `).all();
  const consultas = db.prepare(`
    SELECT a.id, a.paciente, a.data_hora, a.status
    FROM agenda a
    ORDER BY a.data_hora DESC LIMIT 5
  `).all();
  res.json({ mensagens, consultas });
});

module.exports = router;

