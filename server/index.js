const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');
const fs = require('fs');
require('dotenv').config();
if (!process.env.TZ) process.env.TZ = 'America/Bahia';

const { db, init } = require('./db');
const auth = require('./auth');

// Exporta db ANTES de carregar rotas para evitar circular dependency
module.exports.db = db;

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  transports: ['websocket', 'polling']
});
io.use(auth.socketAuth);

// Middlewares
// Só confie no cabeçalho X-Forwarded-For quando houver proxy na frente (Nginx/Cloudflare): TRUST_PROXY=1
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
const origensPermitidas = String(process.env.CORS_ORIGENS || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({ origin: origensPermitidas.length ? origensPermitidas : false, credentials: true }));
app.use(express.json({ limit: '20mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Arquivos estáticos (frontend)
app.get('/definir-senha', auth.paginaDefinirSenha);
app.get('/entrar-link', auth.entrarPorLink);
app.use(express.static(path.join(__dirname, '../public')));

// Login: tudo em /api exige sessão (menos /api/auth e o webhook da Meta)
app.use('/api/auth', auth.rotas(express));
app.use('/api', auth.exigirLogin);

// ============================================================================
// SOCKET.IO — atualizações em tempo real entre módulos (sem recarregar página)
// ============================================================================
io.on('connection', (socket) => {
  console.log('[Socket] cliente conectado:', socket.id);

  socket.on('join:modulo', (modulo) => {
    socket.join(`modulo:${modulo}`);
  });

  socket.on('leave:modulo', (modulo) => {
    socket.leave(`modulo:${modulo}`);
  });

  socket.on('disconnect', () => {
    console.log('[Socket] cliente desconectado:', socket.id);
  });
});

// Função para emitir para todos os clientes de um módulo (atualização em tempo real)
function emitModulo(modulo, evento, payload) {
  io.to(`modulo:${modulo}`).emit(evento, payload);
}
app.set('io', io);
app.set('emitModulo', emitModulo);

// ============================================================================
// ROTAS (módulos)
// ============================================================================
app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/kanban', require('./routes/kanban'));
app.use('/api/agenda', require('./routes/agenda'));
app.use('/api/financeiro', require('./routes/financeiro'));
app.use('/api/catalogo', require('./routes/catalogo'));
app.use('/api/automacao', require('./routes/automacao'));
app.use('/api/clinico', require('./routes/clinico'));
app.use('/api/ia', require('./routes/ia'));
app.use('/api/whatsapp', require('./routes/whatsapp'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/livia', require('./routes/livia'));

// Rota de API inexistente devolve JSON (não a página do sistema)
app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada' }));

// ============================================================================
// ROTA ÚNICA DO FRONTEND (SPA com hash)
// ============================================================================
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// ============================================================================
// INICIA SERVIDOR
// ============================================================================
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

global.__crmIo = io;

init().then(() => server.listen(PORT, HOST, () => {
  console.log(`================================================`);
  console.log(` CRM WhatsApp ProdutoNexo rodando`);
  console.log(`  Local:  http://localhost:${PORT}`);
  console.log(`  Rede:   http://${HOST === '0.0.0.0' ? 'SEU_IP' : HOST}:${PORT}`);
  console.log(`  Banco:  ${db.path}`);
  console.log(`================================================`);
  if (!auth.senhaConfigurada()) console.warn('[Auth] ATENÇÃO: defina uma CRM_SENHA de verdade no .env (sem o "troque_"), senão ninguém consegue entrar no CRM.');
  require('./integracoes/livia').iniciar();
})).catch(e => {
  console.error('[DB] não consegui abrir o banco:', e);
  process.exit(1);
});

module.exports.app = app;
module.exports.server = server;
module.exports.io = io;
