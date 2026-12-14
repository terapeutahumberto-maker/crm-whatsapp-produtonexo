/**
 * Login do CRM.
 *
 * Antes o CRM não tinha login nenhum: qualquer pessoa com o endereço via contatos,
 * agenda e financeiro. Agora toda a API (/api/...) e o tempo real (Socket.io) exigem
 * sessão. Usuário e senha vêm do .env (CRM_USUARIO / CRM_SENHA), nunca do código.
 *
 * Sessão = cookie assinado com HMAC-SHA256 (SESSION_SECRET), válido por 12 horas.
 */
const crypto = require('crypto');

const COOKIE = 'crm_sessao';
const DURACAO_MS = 12 * 60 * 60 * 1000;
const SEGREDO_PADRAO = 'crm_whatsapp_2026_produtonexo_mudar_em_producao';

function ehExemplo(v) { return /^troque_/i.test(String(v || '')); }

let segredo = process.env.SESSION_SECRET;
if (!segredo || segredo === SEGREDO_PADRAO || segredo.length < 16 || ehExemplo(segredo)) {
  segredo = crypto.randomBytes(32).toString('hex');
  console.warn('[Auth] SESSION_SECRET ausente ou fraco no .env: usando um segredo temporário (as sessões caem quando o servidor reinicia).');
}

function usuarioEsperado() { return process.env.CRM_USUARIO || 'admin'; }
function senhaConfigurada() { return !!process.env.CRM_SENHA && !ehExemplo(process.env.CRM_SENHA); }

function assinar(texto) {
  return crypto.createHmac('sha256', segredo).update(texto).digest('base64url');
}

function iguais(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    crypto.timingSafeEqual(ba, ba); // gasta o mesmo tempo
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

function criarToken(usuario) {
  const payload = Buffer.from(JSON.stringify({ u: usuario, exp: Date.now() + DURACAO_MS })).toString('base64url');
  return `${payload}.${assinar(payload)}`;
}

function lerToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, assinatura] = token.split('.');
  if (!payload || !assinatura || !iguais(assinar(payload), assinatura)) return null;
  try {
    const dados = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!dados || typeof dados.exp !== 'number' || dados.exp < Date.now()) return null;
    return dados;
  } catch (e) { return null; }
}

function lerCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(par => {
    const i = par.indexOf('=');
    if (i < 0) return;
    const k = par.slice(0, i).trim();
    const v = par.slice(i + 1).trim();
    if (k) { try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; } }
  });
  return out;
}

function sessaoDe(req) {
  return lerToken(lerCookies(req.headers && req.headers.cookie)[COOKIE]);
}

function cookieSeguro(req) {
  return req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

// Bloqueio de força bruta: 5 erros por IP = 15 minutos de espera (só aquele IP; ninguém tranca o dono de fora).
// Cada erro também espera 1 segundo para responder, o que torna adivinhar senha muito lento.
const tentativas = new Map();
function bloqueadoChave(chave, limite) {
  const t = tentativas.get(chave);
  if (!t) return 0;
  if (t.n >= limite && Date.now() - t.ts < 15 * 60 * 1000) return t.ts + 15 * 60 * 1000;
  if (Date.now() - t.ts >= 15 * 60 * 1000) tentativas.delete(chave);
  return 0;
}
function bloqueadoAte(ip) { return bloqueadoChave(ip, 5); }
function registrarErro(ip) {
  [ip].forEach(k => {
    const t = tentativas.get(k) || { n: 0, ts: 0 };
    if (Date.now() - t.ts >= 15 * 60 * 1000) { t.n = 0; }
    t.n += 1; t.ts = Date.now();
    tentativas.set(k, t);
  });
}

function rotas(express) {
  const router = express.Router();

  router.get('/sessao', (req, res) => {
    const s = sessaoDe(req);
    res.json({ logado: !!s, usuario: s ? s.u : null, senha_configurada: senhaConfigurada() });
  });

  router.post('/login', (req, res) => {
    const ip = req.ip || 'ip';
    if (bloqueadoAte(ip)) return res.status(429).json({ erro: 'Muitas tentativas. Espere 15 minutos.' });
    if (!senhaConfigurada()) {
      return res.status(503).json({ erro: 'Senha do CRM não configurada. Defina CRM_SENHA no arquivo .env do servidor.' });
    }
    const { usuario, senha } = req.body || {};
    // no celular o teclado põe maiúscula e espaço sozinho: usuário sem diferença de maiúscula e sem espaços nas pontas
    const okUsuario = iguais(String(usuario || '').trim().toLowerCase(), usuarioEsperado().trim().toLowerCase());
    const okSenha = iguais(String(senha || '').trim(), String(process.env.CRM_SENHA).trim());
    if (!okUsuario || !okSenha) {
      registrarErro(ip);
      return setTimeout(() => res.status(401).json({ erro: 'Usuário ou senha inválidos.' }), 1000);
    }
    tentativas.delete(ip);
    const partes = [`${COOKIE}=${criarToken(usuarioEsperado())}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${DURACAO_MS / 1000}`];
    if (cookieSeguro(req)) partes.push('Secure');
    res.setHeader('Set-Cookie', partes.join('; '));
    res.json({ ok: true, usuario: usuarioEsperado() });
  });

  router.post('/logout', (req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  return router;
}

// Rotas da API que ficam abertas (a Meta chama o webhook sem cookie).
// Este filtro é montado com app.use('/api', ...): o Express casa '/api' sem diferenciar
// maiúsculas, então '/API/...' também passa por aqui. req.path já vem sem o '/api'.
const ABERTAS = [/^\/auth\//i, /^\/whatsapp\/webhook\/oficial\/?$/i];

function exigirLogin(req, res, next) {
  if (ABERTAS.some(r => r.test(req.path))) return next();
  if (sessaoDe(req)) return next();
  res.status(401).json({ erro: 'Faça login para continuar.' });
}

function socketAuth(socket, next) {
  const s = lerToken(lerCookies(socket.handshake.headers.cookie)[COOKIE]);
  if (s) return next();
  next(new Error('nao_autenticado'));
}

module.exports = { senhaConfigurada, rotas, exigirLogin, socketAuth, sessaoDe, _criarToken: criarToken, _lerToken: lerToken };
