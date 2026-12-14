const express = require('express');
const router = express.Router();
const livia = require('../integracoes/livia');

// Situação da integração (ligada? última sincronização? erro?)
router.get('/status', (req, res) => {
  res.json(livia.status());
});

// Sincronizar agora (botão no CRM)
router.post('/sincronizar', async (req, res) => {
  const r = await livia.sincronizar();
  res.status(r.ok ? 200 : 502).json(r);
});

// Dias travados na agenda da Lívia (feriado, imprevisto)
router.get('/bloqueios', (req, res) => {
  res.json(livia.bloqueios());
});

router.post('/bloqueios', async (req, res) => {
  if (!livia.ativo()) return res.status(400).json({ erro: 'Integração com a Lívia desligada.' });
  const { data, cidade, motivo } = req.body || {};
  try {
    const r = await livia.acaoAgenda({ acao: 'bloquear', data, cidade: cidade || '', motivo: motivo || '' });
    res.status(r.ok ? 200 : 422).json(r);
  } catch (e) { res.status(502).json({ erro: e.message }); }
});

router.delete('/bloqueios', async (req, res) => {
  if (!livia.ativo()) return res.status(400).json({ erro: 'Integração com a Lívia desligada.' });
  const { data, cidade } = req.body || {};
  try {
    const r = await livia.acaoAgenda({ acao: 'desbloquear', data, cidade: cidade || '' });
    res.status(r.ok ? 200 : 422).json(r);
  } catch (e) { res.status(502).json({ erro: e.message }); }
});

module.exports = router;
