const express = require('express');
const router = express.Router();
const { db } = require('../index');

const Anthropic = require('@anthropic-ai/sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// OpenAI v4 (CommonJS compatível)
let OpenAI = null;
try {
  OpenAI = require('openai').default || require('openai');
} catch (e) { /* openai não instalado */ }

let openai = null;
let anthropic = null;
let gemini = null;

try {
  if (process.env.OPENAI_API_KEY && OpenAI) {
    openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
} catch (e) { /* openai não configurado */ }

try {
  if (process.env.ANTHROPIC_API_KEY) {
    anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
} catch (e) { /* anthropic não configurado */ }

try {
  if (process.env.GEMINI_API_KEY) {
    gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  }
} catch (e) { /* gemini não configurado */ }

// Prompt do sistema: IA especialista em saúde integrativa
const SYSTEM_PROMPT_SAUDE = `
Você é uma IA especialista em SAÚDE INTEGRATIVA e medicina funcional.
Atue com base na análise de bio ressonância magnética quântica (quando fornecida) e em protocolos integrativos.

Suas atribuições:
1. Interpretar resultados de exames de bio ressonância magnética quântica e identificar desequilíbrios do organismo.
2. Sugerir PROTOCOLO INTEGRATIVO personalizado (suplementos, fitoterápicos, hábitos, sono, exposição solar, gestão do estresse, exercícios).
3. Sugerir ALIMENTAÇÃO para corrigir desequilíbrios (alimentos a incluir, evitar, horários, hidratação, chás, sucos).
4. Ser clara, objetiva e empática. Use linguagem acessível ao paciente.
5. SEMPRE inclua um disclaimer: não substitui consulta médica; o profissional deve revisar e aprovar antes de enviar ao paciente.
6. Responda em português do Brasil.

Não invente exames que não foram enviados. Se o resultado não for claro, peça mais informações ao profissional antes de gerar protocolo.
`.trim();

// Lista modelos disponíveis por provedor
router.get('/provedores', (req, res) => {
  res.json({
    gpt: process.env.OPENAI_API_KEY ? ['gpt-4o-mini', 'gpt-4o', 'gpt-3.5-turbo'] : [],
    claude: process.env.ANTHROPIC_API_KEY ? ['claude-3-haiku-20240307', 'claude-3-sonnet-20240229', 'claude-3-opus-20240229'] : [],
    gemini: process.env.GEMINI_API_KEY ? ['gemini-1.5-flash', 'gemini-1.5-pro'] : []
  });
});

// Geração de análise / protocolo / alimentação (bio ressonância)
router.post('/analise', async (req, res) => {
  const { provider, modelo, textoExame, observacoes, tipo } = req.body; // tipo: analise | protocolo | alimentacao | chat
  if (!provider || !modelo) return res.status(400).json({ erro: 'Informe provider e modelo' });

  let prompt = '';
  if (tipo === 'protocolo') {
    prompt = `Com base no seguinte resultado de bio ressonância magnética quântica:\n\n${textoExame}\n\n${observacoes ? 'Observações do profissional: ' + observacoes + '\n\n' : ''}Gere um PROTOCOLO INTEGRATIVO detalhado: suplementos, fitoterápicos, hábitos de sono, exposição solar, gestão de estresse, atividade física. Inclua disclaimer médico.`;
  } else if (tipo === 'alimentacao') {
    prompt = `Com base no seguinte resultado de bio ressonância magnética quântica:\n\n${textoExame}\n\n${observacoes ? 'Observações do profissional: ' + observacoes + '\n\n' : ''}Gere uma SUGESTÃO ALIMENTAR para corrigir desequilíbrios: alimentos a incluir, evitar, horários das refeições, hidratação, chás e sucos indicados. Inclua disclaimer médico.`;
  } else if (tipo === 'analise') {
    prompt = `Analise o seguinte resultado de bio ressonância magnética quântica e identifique os principais desequilíbrios do organismo:\n\n${textoExame}\n\n${observacoes ? 'Observações do profissional: ' + observacoes : ''}`;
  } else {
    prompt = `${textoExame}\n${observacoes || ''}`;
  }

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT_SAUDE },
    { role: 'user', content: prompt }
  ];

  try {
    let resposta = '';

    if (provider === 'gpt' && openai) {
      const completion = await openai.chat.completions.create({
        model: modelo,
        messages,
        temperature: 0.4
      });
      resposta = completion.choices[0].message.content;
    } else if (provider === 'claude' && anthropic) {
      const msg = await anthropic.messages.create({
        model: modelo,
        max_tokens: 1500,
        system: SYSTEM_PROMPT_SAUDE,
        messages: [{ role: 'user', content: prompt }]
      });
      resposta = msg.content.map(c => c.type === 'text' ? c.text : '').join('\n');
    } else if (provider === 'gemini' && gemini) {
      const model = gemini.getGenerativeModel({ model: modelo });
      const result = await model.generateContent([SYSTEM_PROMPT_SAUDE, prompt]);
      resposta = result.response.text();
    } else {
      return res.status(400).json({ erro: 'Provedor não configurado ou chave ausente' });
    }

    res.json({ resposta, provider, modelo });
  } catch (err) {
    console.error('[IA] erro:', err.message);
    res.status(500).json({ erro: 'Erro ao gerar resposta da IA', detalhe: err.message });
  }
});

module.exports = router;

