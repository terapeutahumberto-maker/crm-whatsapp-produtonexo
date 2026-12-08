const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');
const fs = require('fs');
require('dotenv').config();

const { db, init } = require('./db');

// Inicializa banco
const database = init();

// Exporta db ANTES de carregar rotas para evitar circular dependency
module.exports.db = database;

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling']
});

// Middlewares
app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Arquivos estáticos (frontend)
app.use(express.static(path.join(__dirname, '../public')));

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

server.listen(PORT, HOST, () => {
  console.log(`================================================`);
  console.log(` CRM WhatsApp ProdutoNexo rodando`);
  console.log(`  Local:  http://localhost:${PORT}`);
  console.log(`  Rede:   http://${HOST === '0.0.0.0' ? 'SEU_IP' : HOST}:${PORT}`);
  console.log(`  Banco:  ${process.env.DB_PATH || './data/crm.db'}`);
  console.log(`================================================`);
});

module.exports.app = app;
module.exports.server = server;
module.exports.io = io;
global.__crmIo = io;
