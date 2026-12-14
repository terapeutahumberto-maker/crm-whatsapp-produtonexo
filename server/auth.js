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
const fs = require('fs');
const path = require('path');

// Senha criada pelo próprio Humberto (página "definir senha"): fica só o hash, na pasta do banco.
const PASTA_DADOS = path.dirname(path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'crm.db')));
const ARQ_SENHA = path.join(PASTA_DADOS, 'senha.json');            // {salt, hash}
const ARQ_CONVITE = path.join(PASTA_DADOS, 'definir-senha.json');  // {token_sha256, expira}
const ARQ_LINK = path.join(PASTA_DADOS, 'link-entrar.json');       // {token_sha256, expira} entrar sem senha, uso único

function lerJson(arq) { try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { return null; } }
function senhaPropria() {
  const j = lerJson(ARQ_SENHA);
  return j && /^[0-9a-f]{32}$/.test(String(j.salt)) && /^[0-9a-f]{128}$/.test(String(j.hash)) ? j : null;
}
function hashSenha(senha, salt) { return crypto.scryptSync(senha, salt, 64).toString('hex'); }
function conviteValido(token, arq) {
  const c = lerJson(arq || ARQ_CONVITE);
  if (!c || !/^[0-9a-f]{64}$/.test(String(c.token_sha256)) || !(Number(c.expira) > Date.now())) return false;
  const h = crypto.createHash('sha256').update(String(token || '')).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(String(c.token_sha256)));
}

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
function senhaConfigurada() { return !!senhaPropria() || (!!process.env.CRM_SENHA && !ehExemplo(process.env.CRM_SENHA)); }
function senhaConfere(senha) {
  const p = senhaPropria();
  if (p) return iguais(hashSenha(String(senha || '').trim(), p.salt), p.hash);
  return iguais(String(senha || '').trim(), String(process.env.CRM_SENHA).trim());
}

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

// Link de uso único para entrar sem digitar senha (criado no servidor por scripts/link-entrar.sh, vale poucos minutos)
function entrarPorLink(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const ip = req.ip || 'ip';
  if (bloqueadoAte(ip) || !conviteValido(req.query.t, ARQ_LINK)) {
    registrarErro(ip);
    return res.status(403).type('html').send('<p style="font-family:sans-serif">Este link venceu ou já foi usado.</p>');
  }
  try { fs.unlinkSync(ARQ_LINK); } catch (e) { /* já não existe */ }
  console.log('[Auth] Entrada por link de uso único.');
  const partes = [`${COOKIE}=${criarToken(usuarioEsperado())}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${DURACAO_MS / 1000}`];
  if (cookieSeguro(req)) partes.push('Secure');
  res.setHeader('Set-Cookie', partes.join('; '));
  res.redirect(302, '/');
}

function paginaDefinirSenha(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.type('html').send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Criar senha do CRM</title><style>body{font-family:system-ui,sans-serif;background:#f3f4f6;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.c{background:#fff;padding:28px;border-radius:14px;box-shadow:0 4px 20px #0001;width:320px}h1{font-size:20px;margin:0 0 6px}p{color:#555;font-size:14px}
input{width:100%;box-sizing:border-box;padding:12px;font-size:16px;border:1px solid #ccc;border-radius:8px;margin:10px 0}button{width:100%;padding:12px;font-size:16px;border:0;border-radius:8px;background:#16a34a;color:#fff}</style></head>
<body><div class="c"><h1>Criar senha do CRM</h1><p id="msg">Digite a senha que você quer usar para entrar no CRM (pelo menos 6 caracteres).</p>
<form id="f" method="post" action="/"><input type="text" name="username" autocomplete="username" value="${usuarioEsperado()}" readonly style="display:none"><input id="senha" name="senha" type="password" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Nova senha" required minlength="6"><button type="submit">Salvar senha</button></form></div>
<script>
const t=new URLSearchParams(location.search).get('t')||'';const f=document.getElementById('f'),m=document.getElementById('msg');
fetch('/api/auth/convite?t='+encodeURIComponent(t)).then(r=>r.json()).then(j=>{if(!j.valido){f.remove();m.textContent='Este link venceu ou já foi usado.';}});
f.addEventListener('submit',async e=>{e.preventDefault();const r=await fetch('/api/auth/definir-senha',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({t,senha:document.getElementById('senha').value})});
const j=await r.json().catch(()=>({}));if(r.ok){f.remove();m.textContent='Senha criada. Entrando no CRM...';history.replaceState(null,'','/definir-senha');setTimeout(()=>{location.href='/';},1500);}else{m.textContent=j.erro||'Não deu certo. Tente de novo.';}});
</script></body></html>`);
}

function rotas(express) {
  const router = express.Router();

  router.get('/sessao', (req, res) => {
    const s = sessaoDe(req);
    res.json({ logado: !!s, usuario: s ? s.u : null, senha_configurada: senhaConfigurada() });
  });

  router.post('/login', (req, res) => {
    const ip = req.ip || 'ip';
    if (bloqueadoAte(ip)) { console.log('[Auth] Login recusado: muitas tentativas (espera 15 min).'); return res.status(429).json({ erro: 'Muitas tentativas. Espere 15 minutos.' }); }
    if (!senhaConfigurada()) {
      return res.status(503).json({ erro: 'Senha do CRM não configurada. Defina CRM_SENHA no arquivo .env do servidor.' });
    }
    const { usuario, senha } = req.body || {};
    // no celular o teclado põe maiúscula e espaço sozinho: usuário sem diferença de maiúscula e sem espaços nas pontas
    const okUsuario = iguais(String(usuario || '').trim().toLowerCase(), usuarioEsperado().trim().toLowerCase());
    const okSenha = senhaConfere(senha);
    if (!okUsuario || !okSenha) {
      registrarErro(ip);
      // diagnóstico sem mostrar nada do que foi digitado
      const vazio = !String(senha || '').trim();
      console.log('[Auth] Login recusado: ' + (!okUsuario ? 'usuário diferente' : '') + (!okUsuario && !okSenha ? ' e ' : '') +
        (!okSenha ? (vazio ? 'senha vazia' : 'senha diferente') : '') + ' (fonte da senha: ' + (senhaPropria() ? 'senha criada na página' : '.env') + ').');
      return setTimeout(() => res.status(401).json({ erro: 'Usuário ou senha inválidos.' }), 1000);
    }
    tentativas.delete(ip);
    console.log('[Auth] Login ok.');
    const partes = [`${COOKIE}=${criarToken(usuarioEsperado())}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${DURACAO_MS / 1000}`];
    if (cookieSeguro(req)) partes.push('Secure');
    res.setHeader('Set-Cookie', partes.join('; '));
    res.json({ ok: true, usuario: usuarioEsperado() });
  });

  // Página de uso único para o Humberto criar a própria senha (código temporário na URL, vale 15 min).
  router.get('/convite', (req, res) => res.json({ valido: conviteValido(req.query.t) }));
  router.post('/definir-senha', (req, res) => {
    const ip = req.ip || 'ip';
    if (bloqueadoAte(ip)) return res.status(429).json({ erro: 'Muitas tentativas. Espere 15 minutos.' });
    const { t, senha } = req.body || {};
    if (!conviteValido(t)) {
      registrarErro(ip);
      return setTimeout(() => res.status(403).json({ erro: 'Este link venceu ou já foi usado.' }), 1000);
    }
    const nova = String(senha || '').trim();
    if (nova.length < 6 || nova.length > 100) return res.status(422).json({ erro: 'A senha precisa ter pelo menos 6 caracteres.' });
    const salt = crypto.randomBytes(16).toString('hex');
    const tmp = ARQ_SENHA + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ salt, hash: hashSenha(nova, salt), criada_em: new Date().toISOString() }), { mode: 0o600 });
    fs.renameSync(tmp, ARQ_SENHA);
    try { fs.unlinkSync(ARQ_CONVITE); } catch (e) { /* já não existe */ }
    console.log('[Auth] Senha nova definida pela página de uso único.');
    // já entra direto no CRM neste aparelho, sem precisar digitar a senha de novo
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

module.exports = {
  paginaDefinirSenha, entrarPorLink, senhaConfigurada, rotas, exigirLogin, socketAuth, sessaoDe, _criarToken: criarToken, _lerToken: lerToken };
