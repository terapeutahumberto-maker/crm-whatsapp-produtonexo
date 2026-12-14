const API = window.location.origin;
// Salas de tempo real (antes esta lista não existia e o painel travava ao abrir)
const modulos = ['dashboard', 'inbox', 'contatos', 'kanban', 'agenda', 'financeiro', 'catalogo', 'automacao', 'clinico', 'whatsapp', 'settings', 'livia'];

function app() {
  return {
    // ---------- Estado ----------
    etapa: localStorage.getItem('crm_etapa') || 'onboarding',
    paginaAtual: localStorage.getItem('crm_pagina') || 'dashboard',
    tema: localStorage.getItem('crm_tema') || 'claro',
    usuario: 'Administrador',
    tituloPagina: 'Dashboard',
    sidebarOpen: false,
    naoLidas: 0,

    indicadores: {
      totalContatos: 0, conversasAbertas: 0, mensagensNaoLidas: 0,
      consultasHoje: 0, consultasAgendadas: 0,
      financeiroReceber: 0, financeiroRecebido: 0, financeiroPagar: 0, saldo: 0,
      atendimentosClinicos: 0, clinicosPendentes: 0
    },
    atividadeMensagens: [],

    // WhatsApp
    waStatus: 'desconectado',
    qrCode: null,
    usarApiOficial: localStorage.getItem('crm_wa_api') === 'true',
    settings: {},

    // Inbox
    conversas: [],
    mensagensConversa: [],
    conversaAberta: null,
    novaMensagem: '',

    // Contatos
    contatos: [],
    buscaContato: '',
    contatoSelecionado: null,
    contatoEdit: {},
    modalContatoAberto: false,
    novoContato: { nome: '', telefone: '', email: '', tag: '' },

    // Kanban
    colunasKanban: [],
    kanbanCards: [],
    cardDrag: null,
    modalCardAberto: false,
    novoCard: { coluna_id: '', titulo: '', descricao: '', valor: '', prioridade: 'media' },

    // Agenda
    consultas: [],
    filtroDataAgenda: '',
    modalAgendaAberto: false,
    novaAgenda: { contato_id: '', paciente: '', telefone: '', data_hora: '', valor: '', forma_pagamento: '', observacoes: '' },

    // Financeiro
    lancamentos: [],
    resumoFinanceiro: { receber: 0, recebido: 0, pagar: 0, pago: 0 },
    modalFinanceiroAberto: false,
    novoLancamento: { tipo: 'receber', descricao: '', valor: '', vencimento: '', categoria: '' },

    // Catálogo
    produtosCatalogo: [],
    modalCatalogoAberto: false,
    novoItem: { tipo: 'servico', nome: '', descricao: '', preco: '', categoria: '' },

    // Automação
    automacoes: [],
    modalAutomacaoAberto: false,
    novaRegra: { tipo: 'boas_vindas', gatilho: '', resposta: '' },

    // Clínico
    atendimentosClinico: [],
    atendimentoSelecionado: null,
    chatClinico: [],
    modalAtendimentoAberto: false,
    novoAtendimento: { contato_id: '', paciente: '' },
    arquivoPDF: null,
    nomePDF: null,
    novaMsgClinico: '',

    socket: null,

    // Login
    logado: null,
    loginUsuario: '',
    loginSenha: '',
    loginErro: '',

    // Lívia (agenda e conversas da Hostinger)
    liviaStatus: { ativo: false },
    bloqueiosLivia: [],
    novoBloqueio: { data: '', cidade: '', motivo: '' },
    sincronizandoLivia: false,

    // ---------- Init ----------
    async init() {
      document.documentElement.classList.toggle('dark', this.tema === 'escuro');
      try {
        const r = await fetch(`${API}/api/auth/sessao`, { credentials: 'same-origin' });
        const s = await r.json();
        this.logado = !!s.logado;
        if (s.logado) { this.usuario = s.usuario || this.usuario; return this.iniciarApp(); }
        if (!s.senha_configurada) this.loginErro = 'Senha do CRM ainda não configurada no servidor (CRM_SENHA).';
      } catch (e) { this.logado = false; this.loginErro = 'Servidor fora do ar.'; }
      this.$nextTick(() => lucide.createIcons());
    },
    async entrar(ev) {
      this.loginErro = '';
      // o preenchimento automático do navegador nem sempre avisa o x-model: lê direto dos campos
      const f = ev && ev.target ? ev.target : null;
      if (f) {
        const u = f.querySelector('input[autocomplete="username"]'), p = f.querySelector('input[type="password"]');
        if (u && u.value) this.loginUsuario = u.value;
        if (p && p.value) this.loginSenha = p.value;
      }
      try {
        const r = await fetch(`${API}/api/auth/login`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usuario: this.loginUsuario, senha: this.loginSenha })
        });
        const j = await r.json();
        if (!r.ok) { this.loginErro = j.erro || 'Não foi possível entrar.'; return; }
        this.loginSenha = '';
        this.logado = true;
        this.usuario = j.usuario || this.usuario;
        this.iniciarApp();
      } catch (e) { this.loginErro = 'Servidor fora do ar.'; }
    },
    async sair() {
      try { await fetch(`${API}/api/auth/logout`, { method: 'POST', credentials: 'same-origin' }); } catch (e) { /* ignora */ }
      if (this.socket) { this.socket.disconnect(); this.socket = null; }
      this.logado = false;
    },

    async iniciarApp() {
      // Tema
      document.documentElement.classList.toggle('dark', this.tema === 'escuro');
      lucide.createIcons();

      // Socket.io — atualizações em tempo real entre módulos (sem recarregar)
      this.socket = io();

      // Entrar em todas as salas para receber eventos de qualquer módulo
      modulos.forEach(m => this.socket.emit('join:modulo', m));

      this.socket.on('connect', () => console.log('[Socket] conectado'));
      this.socket.on('disconnect', () => console.log('[Socket] desconectado'));

      // Ouviros de tempo real por módulo
      this.socket.on('contato:criado', () => { this.carregarContatos(); this.carregarIndicadores(); });
      this.socket.on('contato:atualizado', () => { this.carregarContatos(); this.carregarIndicadores(); });
      this.socket.on('contato:removido', () => { this.carregarContatos(); this.carregarIndicadores(); });
      this.socket.on('conversa:atualizada', () => { this.carregarInbox(); this.carregarIndicadores(); });
      this.socket.on('mensagem:nova', (data) => {
        this.naoLidas = (this.naoLidas || 0) + 1;
        this.carregarInbox();
        if (this.conversaAberta && data.conversation_id === this.conversaAberta.id) {
          this.carregarMensagens(this.conversaAberta.id);
        }
      });
      this.socket.on('card:criado', () => this.carregarKanban());
      this.socket.on('card:atualizado', () => this.carregarKanban());
      this.socket.on('card:movido', () => this.carregarKanban());
      this.socket.on('card:removido', () => this.carregarKanban());
      this.socket.on('coluna:criada', () => this.carregarKanban());
      this.socket.on('consulta:criada', () => { this.carregarAgenda(); this.carregarIndicadores(); });
      this.socket.on('consulta:atualizada', () => { this.carregarAgenda(); this.carregarIndicadores(); });
      this.socket.on('consulta:pix_atualizado', () => this.carregarAgenda());
      this.socket.on('consulta:removida', () => { this.carregarAgenda(); this.carregarIndicadores(); });
      this.socket.on('conta:criada', () => { this.carregarFinanceiro(); this.carregarIndicadores(); });
      this.socket.on('conta:atualizada', () => { this.carregarFinanceiro(); this.carregarIndicadores(); });
      this.socket.on('conta:paga', () => { this.carregarFinanceiro(); this.carregarIndicadores(); });
      this.socket.on('conta:removida', () => { this.carregarFinanceiro(); this.carregarIndicadores(); });
      this.socket.on('item:criado', () => this.carregarCatalogo());
      this.socket.on('item:atualizado', () => this.carregarCatalogo());
      this.socket.on('item:removido', () => this.carregarCatalogo());
      this.socket.on('regra:criada', () => this.carregarAutomacao());
      this.socket.on('regra:atualizada', () => this.carregarAutomacao());
      this.socket.on('regra:removida', () => this.carregarAutomacao());
      this.socket.on('atendimento:criado', () => this.carregarClinico());
      this.socket.on('atendimento:atualizado', () => this.carregarClinico());
      this.socket.on('atendimento:removido', () => this.carregarClinico());
      this.socket.on('atendimento:analisado', () => this.carregarClinico());
      this.socket.on('atendimento:aprovado', (data) => { this.carregarClinico(); if (this.atendimentoSelecionado?.id === data.id) this.carregarAtendimentoDetalhe(data.id); });
      this.socket.on('atendimento:enviado', () => this.carregarClinico());
      this.socket.on('chat:nova_mensagem', (data) => {
        if (this.atendimentoSelecionado && data.atendimento_id === this.atendimentoSelecionado.id) {
          this.carregarChatClinico(this.atendimentoSelecionado.id);
        }
      });
      this.socket.on('whatsapp:qr', (data) => { this.qrCode = data.qr; this.waStatus = 'aguardando_leitura'; });
      this.socket.on('whatsapp:conectado', (data) => { this.waStatus = 'conectado'; this.qrCode = null; });
      this.socket.on('whatsapp:desconectado', () => { this.waStatus = 'desconectado'; this.qrCode = null; });
      this.socket.on('whatsapp:status', (status) => { this.waStatus = status; });
      this.socket.on('config:atualizada', () => this.carregarSettings());
      this.socket.on('livia:sincronizada', () => { this.carregarStatusLivia(); this.carregarAgenda(); this.carregarInbox(); this.carregarKanban(); this.carregarFinanceiro(); this.carregarIndicadores(); });
      this.socket.on('connect_error', (err) => { if (err && err.message === 'nao_autenticado') this.logado = false; });

      // Carrega dados iniciais
      this.carregarTudo();
      this.carregarSettings();

      // Marca fora do onboarding
      this.etapa = 'dashboard';
      localStorage.setItem('crm_etapa', this.etapa);
    },

    // ---------- Navegação ----------
    ir(pagina) {
      this.paginaAtual = pagina;
      this.tituloPagina = this.tituloPorPagina(pagina);
      localStorage.setItem('crm_pagina', pagina);
      this.carregarDadosPagina(pagina);
      lucide.createIcons();
    },
    tituloPorPagina(p) {
      const map = {
        dashboard:'Dashboard', inbox:'Inbox de Atendimento', contatos:'Contatos', kanban:'Funil Kanban',
        agenda:'Agenda', financeiro:'Financeiro', catalogo:'Catálogo', automacao:'Respostas Automáticas',
        clinico:'Atendimento Clínico IA', whatsapp:'Conexão WhatsApp', settings:'Configurações'
      };
      return map[p] || 'CRM';
    },
    carregarDadosPagina(p) {
      switch (p) {
        case 'dashboard': this.carregarIndicadores(); break;
        case 'inbox': this.carregarInbox(); break;
        case 'contatos': this.carregarContatos(); break;
        case 'kanban': this.carregarKanban(); break;
        case 'agenda': this.carregarAgenda(); break;
        case 'financeiro': this.carregarFinanceiro(); break;
        case 'catalogo': this.carregarCatalogo(); break;
        case 'automacao': this.carregarAutomacao(); break;
        case 'clinico': this.carregarClinico(); break;
        case 'whatsapp': this.carregarStatusWhatsApp(); break;
      }
    },
    carregarTudo() {
      this.carregarIndicadores();
      this.carregarInbox();
      this.carregarContatos();
      this.carregarKanban();
      this.carregarAgenda();
      this.carregarFinanceiro();
      this.carregarCatalogo();
      this.carregarAutomacao();
      this.carregarClinico();
      this.carregarStatusWhatsApp();
      this.carregarStatusLivia();
    },

    // ---------- Util ----------
    async fetchJson(path, opts = {}) {
      const headers = { 'Content-Type': 'application/json', ...opts.headers };
      const res = await fetch(`${API}${path}`, { credentials: 'same-origin', ...opts, headers });
      if (res.status === 401) { this.logado = false; throw new Error('Sessão expirada. Entre de novo.'); }
      if (!res.ok) {
        let msg = `Erro ${res.status} em ${path}`;
        try { const j = await res.json(); if (j && j.erro) msg = j.erro; } catch (e) { /* sem JSON */ }
        throw new Error(msg);
      }
      return res.json();
    },
    formatMoeda(v) {
      const n = parseFloat(v) || 0;
      return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    },
    formatHora(iso) {
      if (!iso) return '';
      return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    },
    formatDataHora(iso) {
      if (!iso) return '';
      return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    },
    inicialNome(nome) {
      if (!nome) return '?';
      return nome.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
    },
    toggleTema() {
      this.tema = this.tema === 'claro' ? 'escuro' : 'claro';
      localStorage.setItem('crm_tema', this.tema);
      document.documentElement.classList.toggle('dark', this.tema === 'escuro');
      lucide.createIcons();
    },
    abrirSettings() { this.ir('settings'); },
    sidebarItemClass(p) {
      return this.paginaAtual === p ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/20 dark:text-brand-300' : 'hover:bg-gray-100 dark:hover:bg-gray-700';
    },
    async abrirConversa(id) {
      this.conversaAberta = this.conversas.find(c => c.id === id) || null;
      if (!this.conversaAberta) return;
      await this.carregarMensagens(id);
      this.conversaAberta.nao_lido = 0;
    },
    ajustaLayout() { /* responsive placeholder */ },

    // ---------- Dashboard ----------
    async carregarIndicadores() {
      try {
        this.indicadores = await this.fetchJson('/api/dashboard/indicadores');
        this.naoLidas = this.indicadores.mensagensNaoLidas || 0;
        this.atividadeMensagens = (await this.fetchJson('/api/dashboard/atividade')).mensagens || [];
      } catch (e) { console.error('[Dashboard] erro', e); }
    },

    // ---------- Inbox ----------
    async carregarInbox() {
      try {
        this.conversas = await this.fetchJson('/api/messages/');
        this.naoLidas = this.conversas.reduce((s, c) => s + (c.nao_lido || 0), 0);
      } catch (e) { console.error('[Inbox] erro', e); }
    },
    async carregarMensagens(conversationId) {
      try {
        this.mensagensConversa = await this.fetchJson(`/api/messages/${conversationId}/messages`);
        const conv = this.conversas.find(c => c.id === conversationId) || {};
        this.conversaAberta = conv;
        this.conversaAberta.id = conversationId;
        setTimeout(() => {
          const el = this.$refs.areaMensagens;
          if (el) el.scrollTop = el.scrollHeight;
        }, 100);
        lucide.createIcons();
      } catch (e) { console.error('[Mensagens] erro', e); }
    },
    async enviarMensagem() {
      if (!this.conversaAberta || !this.novaMensagem.trim()) return;
      if (this.conversaAberta.origem === 'livia') { alert('Esta conversa é atendida pela Lívia. Responda pelo WhatsApp da Lívia.'); return; }
      const texto = this.novaMensagem;
      try {
        await this.fetchJson('/api/messages/', {
          method: 'POST',
          body: JSON.stringify({
            conversation_id: this.conversaAberta.id,
            telefone: this.conversaAberta.telefone,
            texto,
            direcao: 'saida'
          })
        });
        this.novaMensagem = '';
        this.carregarMensagens(this.conversaAberta.id);
        // Tenta enviar via WhatsApp se conectado
        if (this.conversaAberta.telefone) {
          this.enviarWhatsAppDireto(this.conversaAberta.telefone, texto).catch(()=>{});
        }
      } catch (e) { alert(e.message || 'Erro ao enviar mensagem'); }
    },
    async enviarWhatsAppDireto(telefone, texto) {
      try {
        await this.fetchJson('/api/whatsapp/enviar', {
          method: 'POST',
          body: JSON.stringify({ telefone, texto, modo: this.usarApiOficial ? 'oficial' : 'local' })
        });
      } catch (e) { /* falha silenciosa se WA não conectado */ }
    },
    conversaItemClass(c) {
      const base = 'sidebar-item-base';
      return this.conversaAberta && this.conversaAberta.id === c.id ? 'bg-brand-50 dark:bg-brand-900/20 border border-brand-200 dark:border-brand-800' : 'hover:bg-gray-50 dark:hover:bg-gray-700/50';
    },

    // ---------- Contatos ----------
    async carregarContatos() {
      try {
        const q = this.buscaContato ? `?q=${encodeURIComponent(this.buscaContato)}` : '';
        this.contatos = await this.fetchJson(`/api/contacts/${q}`);
      } catch (e) { console.error('[Contatos] erro', e); }
    },
    get contatosFiltrados() {
      const q = this.buscaContato.toLowerCase();
      return this.contatos.filter(c =>
        (c.nome || '').toLowerCase().includes(q) ||
        (c.telefone || '').includes(q) ||
        (c.email || '').toLowerCase().includes(q)
      );
    },
    selecionarContato(c) {
      this.contatoSelecionado = c;
      this.contatoEdit = { ...c };
    },
    async salvarContato() {
      try {
        if (this.contatoSelecionado) {
          await this.fetchJson(`/api/contacts/${this.contatoSelecionado.id}`, {
            method: 'PUT', body: JSON.stringify(this.contatoEdit)
          });
        }
        this.contatoSelecionado = null;
        this.carregarContatos();
      } catch (e) { alert('Erro ao salvar contato'); }
    },
    async excluirContato() {
      if (!this.contatoSelecionado) return;
      if (!confirm('Excluir este contato?')) return;
      try {
        await this.fetchJson(`/api/contacts/${this.contatoSelecionado.id}`, { method: 'DELETE' });
        this.contatoSelecionado = null;
        this.carregarContatos();
      } catch (e) { alert('Erro ao excluir'); }
    },
    contatoSelecionadoClass(c) {
      return this.contatoSelecionado && this.contatoSelecionado.id === c.id
        ? 'bg-brand-50 dark:bg-brand-900/20 border border-brand-200 dark:border-brand-800'
        : 'hover:bg-gray-50 dark:hover:bg-gray-700/50 border-b border-gray-50 dark:border-gray-800/50 last:border-0';
    },
    abrirModalContato() {
      this.contatoSelecionado = null;
      this.contatoEdit = {};
      this.modalContatoAberto = true;
    },
    async criarContato() {
      try {
        await this.fetchJson('/api/contacts/', { method: 'POST', body: JSON.stringify(this.novoContato) });
        this.novoContato = { nome: '', telefone: '', email: '', tag: '' };
        this.modalContatoAberto = false;
        this.carregarContatos();
      } catch (e) { alert('Erro ao criar contato'); }
    },

    // ---------- Kanban ----------
    async carregarKanban() {
      try {
        this.colunasKanban = await this.fetchJson('/api/kanban/columns');
        this.kanbanCards = await this.fetchJson('/api/kanban/cards');
      } catch (e) { console.error('[Kanban] erro', e); }
    },
    cardsPorColuna(colunaId) {
      return this.kanbanCards.filter(c => c.coluna_id === colunaId).sort((a, b) => (a.posicao || 0) - (b.posicao || 0));
    },
    bgCorColuna(coluna) {
      const map = { '#10b981': 'bg-saudavel-100 text-saudavel-700', '#3b82f6': 'bg-brand-100 text-brand-700', '#f59e0b': 'bg-amber-100 text-amber-700', '#8b5cf6': 'bg-purple-100 text-purple-700', '#22c55e': 'bg-green-100 text-green-700', '#ef4444': 'bg-alerta-100 text-alerta-700' };
      return map[coluna.cor] || 'bg-gray-100 text-gray-700';
    },
    iniciarDrag(card) { this.cardDrag = card; },
    async soltarCard(event, colunaId) {
      if (!this.cardDrag) return;
      const colunas = this.colunasKanban;
      const destino = colunas.find(c => c.id === colunaId);
      const pos = this.cardsPorColuna(colunaId).length;
      try {
        await this.fetchJson(`/api/kanban/cards/${this.cardDrag.id}/move`, {
          method: 'PATCH', body: JSON.stringify({ coluna_id: colunaId, posicao: pos })
        });
      } catch (e) { alert('Erro ao mover card'); }
      this.cardDrag = null;
    },
    abrirModalCard() {
      this.novoCard = { coluna_id: this.colunasKanban[0]?.id || '', titulo: '', descricao: '', valor: '', prioridade: 'media' };
      this.modalCardAberto = true;
    },
    async salvarCard() {
      try {
        await this.fetchJson('/api/kanban/cards/', { method: 'POST', body: JSON.stringify(this.novoCard) });
        this.modalCardAberto = false;
      } catch (e) { alert('Erro ao salvar card'); }
    },

    // ---------- Agenda ----------
    async carregarAgenda() {
      try {
        let url = '/api/agenda/';
        const params = [];
        if (this.filtroDataAgenda) params.push(`de=${this.filtroDataAgenda}&ate=${this.filtroDataAgenda}`);
        if (params.length) url += '?' + params.join('&');
        this.consultas = await this.fetchJson(url);
      } catch (e) { console.error('[Agenda] erro', e); }
    },
    badgeStatusAgenda(s) {
      const map = { agendado: 'bg-blue-100 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400', confirmado: 'bg-brand-100 text-brand-700 dark:bg-brand-900/20 dark:text-brand-400', concluido: 'bg-saudavel-100 text-saudavel-700 dark:bg-saudavel-900/20 dark:text-saudavel-400', cancelado: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400', faltou: 'bg-alerta-100 text-alerta-700 dark:bg-alerta-900/20 dark:text-alerta-400' };
      return map[s] || 'bg-gray-100 text-gray-600';
    },
    abrirModalAgenda() {
      this.novaAgenda = { contato_id: '', paciente: '', telefone: '', data_hora: '', valor: '', forma_pagamento: '', observacoes: '', cidade: '', tipo: 'consulta' };
      this.modalAgendaAberto = true;
    },
    async salvarAgenda() {
      try {
        const r = await this.fetchJson('/api/agenda/', { method: 'POST', body: JSON.stringify(this.novaAgenda) });
        this.modalAgendaAberto = false;
        this.carregarAgenda();
        this.carregarFinanceiro();
        if (r && r.mensagem) alert(r.mensagem);
      } catch (e) { alert(e.message || 'Erro ao agendar'); }
    },
    async alterarStatusAgenda(id, status) {
      let avisar = false;
      const consulta = this.consultas.find(c => c.id === id);
      if (status === 'cancelado') {
        if (!confirm('Cancelar esta consulta?')) return;
        if (consulta && consulta.origem === 'livia' && this.liviaStatus.aviso_whatsapp) {
          avisar = confirm('Avisar o paciente pelo WhatsApp da Lívia?');
        }
      }
      try {
        const r = await this.fetchJson(`/api/agenda/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status, avisar }) });
        this.carregarAgenda();
        this.carregarFinanceiro();
        if (r && r.mensagem && avisar) alert(r.mensagem);
      } catch (e) { alert(e.message || 'Erro ao atualizar consulta'); }
    },
    nomeCidade(c) {
      return { gandu: 'Gandu', camamu: 'Camamu', online: 'Online' }[c] || c || '';
    },

    // ---------- Lívia ----------
    async carregarStatusLivia() {
      try {
        this.liviaStatus = await this.fetchJson('/api/livia/status');
        if (this.liviaStatus.ativo) this.bloqueiosLivia = await this.fetchJson('/api/livia/bloqueios');
      } catch (e) { console.error('[Lívia] erro', e); }
    },
    async sincronizarLivia() {
      this.sincronizandoLivia = true;
      try {
        await this.fetchJson('/api/livia/sincronizar', { method: 'POST' });
      } catch (e) { alert(e.message || 'Falha ao sincronizar com a Lívia'); }
      this.sincronizandoLivia = false;
      this.carregarStatusLivia();
      this.carregarAgenda();
      this.carregarInbox();
    },
    async travarDia() {
      if (!this.novoBloqueio.data) { alert('Escolha o dia.'); return; }
      try {
        const r = await this.fetchJson('/api/livia/bloqueios', { method: 'POST', body: JSON.stringify(this.novoBloqueio) });
        alert(r.mensagem || 'Dia travado.');
        this.novoBloqueio = { data: '', cidade: '', motivo: '' };
        this.carregarStatusLivia();
      } catch (e) { alert(e.message || 'Erro ao travar o dia'); }
    },
    async liberarDia(b) {
      if (!confirm('Liberar este dia na agenda da Lívia?')) return;
      try {
        const r = await this.fetchJson('/api/livia/bloqueios', { method: 'DELETE', body: JSON.stringify({ data: b.data, cidade: b.cidade || '' }) });
        alert(r.mensagem || 'Dia liberado.');
        this.carregarStatusLivia();
      } catch (e) { alert(e.message || 'Erro ao liberar o dia'); }
    },

    // ---------- Financeiro ----------
    async carregarFinanceiro() {
      try {
        this.lancamentos = await this.fetchJson('/api/financeiro/');
        this.resumoFinanceiro = await this.fetchJson('/api/financeiro/resumo');
      } catch (e) { console.error('[Financeiro] erro', e); }
    },
    badgeStatusFin(s) {
      const map = { pendente: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300', pago: 'bg-saudavel-100 text-saudavel-700 dark:bg-saudavel-900/20 dark:text-saudavel-400', vencido: 'bg-alerta-100 text-alerta-700 dark:bg-alerta-900/20 dark:text-alerta-400', cancelado: 'bg-gray-100 text-gray-600' };
      return map[s] || 'bg-gray-100 text-gray-600';
    },
    abrirModalFinanceiro() {
      this.novoLancamento = { tipo: 'receber', descricao: '', valor: '', vencimento: '', categoria: '' };
      this.modalFinanceiroAberto = true;
    },
    async salvarLancamento() {
      try {
        await this.fetchJson('/api/financeiro/', { method: 'POST', body: JSON.stringify(this.novoLancamento) });
        this.modalFinanceiroAberto = false;
      } catch (e) { alert('Erro ao salvar lançamento'); }
    },
    async pagarLancamento(id) {
      try {
        await this.fetchJson(`/api/financeiro/${id}/pagar`, { method: 'PATCH' });
      } catch (e) { alert('Erro ao baixar lançamento'); }
    },

    // ---------- Catálogo ----------
    async carregarCatalogo() {
      try {
        this.produtosCatalogo = await this.fetchJson('/api/catalogo/');
      } catch (e) { console.error('[Catalogo] erro', e); }
    },
    abrirModalCatalogo() {
      this.novoItem = { tipo: 'servico', nome: '', descricao: '', preco: '', categoria: '' };
      this.modalCatalogoAberto = true;
    },
    async salvarItem() {
      try {
        await this.fetchJson('/api/catalogo/', { method: 'POST', body: JSON.stringify(this.novoItem) });
        this.modalCatalogoAberto = false;
      } catch (e) { alert('Erro ao salvar item'); }
    },

    // ---------- Automação ----------
    async carregarAutomacao() {
      try {
        this.automacoes = await this.fetchJson('/api/automacao/');
      } catch (e) { console.error('[Automacao] erro', e); }
    },
    abrirModalAutomacao() {
      this.novaRegra = { tipo: 'boas_vindas', gatilho: '', resposta: '' };
      this.modalAutomacaoAberto = true;
    },
    async salvarRegra() {
      try {
        await this.fetchJson('/api/automacao/', { method: 'POST', body: JSON.stringify(this.novaRegra) });
        this.modalAutomacaoAberto = false;
      } catch (e) { alert('Erro ao salvar regra'); }
    },
    async toggleAutomacao(id, ativo) {
      try {
        const regra = this.automacoes.find(r => r.id === id);
        await this.fetchJson(`/api/automacao/${id}`, { method: 'PUT', body: JSON.stringify({ ...regra, ativo }) });
      } catch (e) { alert('Erro ao alternar regra'); }
    },
    async excluirAutomacao(id) {
      if (!confirm('Excluir regra?')) return;
      try {
        await this.fetchJson(`/api/automacao/${id}`, { method: 'DELETE' });
      } catch (e) { alert('Erro ao excluir'); }
    },

    // ---------- WhatsApp ----------
    async carregarStatusWhatsApp() {
      try {
        const st = await this.fetchJson('/api/whatsapp/status');
        this.waStatus = st.status;
        this.qrCode = null;
      } catch (e) { console.error('[WA status] erro', e); }
    },
    async conectarWhatsApp(modo) {
      try {
        await this.fetchJson('/api/whatsapp/conectar', { method: 'POST', body: JSON.stringify({ modo }) });
      } catch (e) { alert('Erro ao conectar WhatsApp'); }
    },
    async desconectarWhatsApp() {
      try {
        await this.fetchJson('/api/whatsapp/desconectar', { method: 'POST' });
      } catch (e) { console.error(e); }
    },
    textoStatusWA() {
      const map = { desconectado: 'Desconectado', conectando: 'Conectando...', aguardando_leitura: 'Aguardando leitura do QR', conectado: 'Conectado', erro: 'Erro na conexão' };
      return map[this.waStatus] || this.waStatus;
    },
    get qrVazioTexto() {
      return this.waStatus === 'conectado' ? 'WhatsApp conectado' : 'Clique em "Conectar QR" para gerar o código';
    },
    mask(s) { if (!s) return '—'; return s.slice(0, 4) + '…' + s.slice(-4); },

    // ---------- Clínico IA ----------
    async carregarClinico() {
      try {
        this.atendimentosClinico = await this.fetchJson('/api/clinico/');
      } catch (e) { console.error('[Clinico] erro', e); }
    },
    labelStatus(s) {
      const map = { recebido: 'Recebido', analisando: 'Analisando', analisado: 'Analisado', aprovado: 'Aprovado', enviado: 'Enviado', entregue: 'Entregue' };
      return map[s] || s;
    },
    badgeClinico(s) {
      const map = { recebido: 'text-gray-600', analisando: 'text-brand-600', analisado: 'text-amber-600', aprovado: 'text-saudavel-600', enviado: 'text-brand-600', entregue: 'text-saudavel-600' };
      return map[s] || 'text-gray-600';
    },
    atendimentoItemClass(a) {
      return this.atendimentoSelecionado && this.atendimentoSelecionado.id === a.id
        ? 'bg-brand-50 dark:bg-brand-900/20 border border-brand-200 dark:border-brand-800'
        : 'hover:bg-gray-50 dark:hover:bg-gray-700/50 border-b border-gray-50 dark:border-gray-800/50 last:border-0';
    },
    async selecionarAtendimento(a) {
      this.atendimentoSelecionado = a;
      await this.carregarChatClinico(a.id);
    },
    async carregarAtendimentoDetalhe(id) {
      try {
        this.atendimentoSelecionado = await this.fetchJson(`/api/clinico/${id}`);
        await this.carregarChatClinico(id);
      } catch (e) { console.error(e); }
    },
    async carregarChatClinico(id) {
      try {
        this.chatClinico = await this.fetchJson(`/api/clinico/${id}/chat`);
      } catch (e) { console.error('[Chat clinico] erro', e); }
    },
    abrirModalAtendimento() {
      this.novoAtendimento = { contato_id: '', paciente: '' };
      this.arquivoPDF = null;
      this.nomePDF = null;
      this.modalAtendimentoAberto = true;
    },
    selecionarPDF(event) {
      const file = event.target.files[0];
      if (file) { this.arquivoPDF = file; this.nomePDF = file.name; }
    },
    async criarAtendimentoClinico() {
      if (!this.novoAtendimento.paciente || !this.arquivoPDF) return alert('Informe o paciente e anexe o PDF');
      try {
        const form = new FormData();
        form.append('contato_id', this.novoAtendimento.contato_id);
        form.append('paciente', this.novoAtendimento.paciente);
        form.append('pdf', this.arquivoPDF);
        await fetch(`${API}/api/clinico/`, { method: 'POST', body: form });
        this.modalAtendimentoAberto = false;
        this.novoAtendimento = { contato_id: '', paciente: '' };
        this.arquivoPDF = null; this.nomePDF = null;
        this.carregarClinico();
      } catch (e) { alert('Erro ao criar atendimento'); }
    },
    async solicitarAnalise() {
      if (!this.atendimentoSelecionado) return;
      const id = this.atendimentoSelecionado.id;
      const provider = localStorage.getItem('crm_ia_provider') || 'gpt';
      const modelo = localStorage.getItem('crm_ia_modelo') || 'gpt-4o-mini';
      try {
        const res = await this.fetchJson('/api/ia/analise', {
          method: 'POST',
          body: JSON.stringify({ provider, modelo, tipo: 'analise', textoExame: '', observacoes: 'Solicitação de análise de bio ressonância magnética quântica' })
        });
        await this.fetchJson(`/api/clinico/${id}/analise`, {
          method: 'POST',
          body: JSON.stringify({ analise_ia: res.resposta, protocolo_sugerido: '', alimentacao_sugerida: '' })
        });
        await this.fetchJson(`/api/clinico/${id}`, { method: 'PUT', body: JSON.stringify({ status: 'analisado' }) });
        this.carregarClinico();
      } catch (e) { alert('Erro ao solicitar análise da IA. Configure sua chave de IA nas Configurações.'); }
    },
    async gerarProtocolo(tipo) {
      if (!this.atendimentoSelecionado) return;
      const id = this.atendimentoSelecionado.id;
      const provider = localStorage.getItem('crm_ia_provider') || 'gpt';
      const modelo = localStorage.getItem('crm_ia_modelo') || 'gpt-4o-mini';
      const textoExame = this.atendimentoSelecionado.analise_ia || '';
      const observacoes = this.atendimentoSelecionado.observacoes_medico || '';
      try {
        const res = await this.fetchJson('/api/ia/analise', {
          method: 'POST',
          body: JSON.stringify({ provider, modelo, tipo, textoExame, observacoes })
        });
        const atualizacao = {};
        if (tipo === 'protocolo') atualizacao.protocolo_sugerido = res.resposta;
        if (tipo === 'alimentacao') atualizacao.alimentacao_sugerida = res.resposta;
        atualizacao.status = 'analisado';
        await this.fetchJson(`/api/clinico/${id}/analise`, { method: 'POST', body: JSON.stringify(atualizacao) });
        await this.fetchJson(`/api/clinico/${id}`, { method: 'PUT', body: JSON.stringify({ status: 'analisado' }) });
        this.carregarClinico();
      } catch (e) { alert('Erro ao gerar com IA'); }
    },
    async aprovarAtendimento() {
      if (!this.atendimentoSelecionado) return;
      if (!confirm('Aprovar protocolo e sugestão alimentar para envio ao paciente?')) return;
      try {
        await this.fetchJson(`/api/clinico/${this.atendimentoSelecionado.id}/aprovar`, { method: 'PATCH', body: JSON.stringify({ aprovado: true }) });
        this.carregarClinico();
      } catch (e) { alert('Erro ao aprovar'); }
    },
    async enviarPaciente() {
      if (!this.atendimentoSelecionado) return;
      const contato = this.contatos.find(c => c.id === this.atendimentoSelecionado.contato_id);
      const telefone = contato ? contato.telefone : (this.atendimentoSelecionado.contato_telefone || '');
      if (!telefone) return alert('Este paciente não tem telefone cadastrado.');
      const texto = `*Resultado da sua bio ressonância magnética quântica — ProdutoNexo*\n\n${this.atendimentoSelecionado.protocolo_sugerido || ''}\n\n🍎 *Alimentação sugerida:*\n${this.atendimentoSelecionado.alimentacao_sugerida || ''}\n\n⚠️ Este protocolo deve ser revisado pelo profissional. Não substitui consulta médica.`;
      try {
        await this.fetchJson('/api/whatsapp/enviar', { method: 'POST', body: JSON.stringify({ telefone, texto, modo: this.usarApiOficial ? 'oficial' : 'local' }) });
        await this.fetchJson(`/api/clinico/${this.atendimentoSelecionado.id}/enviar`, { method: 'PATCH' });
        this.carregarClinico();
      } catch (e) { alert('Erro ao enviar via WhatsApp'); }
    },
    async enviarMsgClinico() {
      if (!this.atendimentoSelecionado || !this.novaMsgClinico.trim()) return;
      const id = this.atendimentoSelecionado.id;
      try {
        await this.fetchJson(`/api/clinico/${id}/chat`, {
          method: 'POST', body: JSON.stringify({ remetente: 'usuario', texto: this.novaMsgClinico })
        });
        this.novaMsgClinico = '';
        this.carregarChatClinico(id);
        // Resposta da IA no chat clínico
        const provider = localStorage.getItem('crm_ia_provider') || 'gpt';
        const modelo = localStorage.getItem('crm_ia_modelo') || 'gpt-4o-mini';
        const res = await this.fetchJson('/api/ia/analise', {
          method: 'POST',
          body: JSON.stringify({ provider, modelo, tipo: 'chat', textoExame: this.novaMsgClinico, observacoes: 'Chat direto com a IA no atendimento clínico' })
        });
        await this.fetchJson(`/api/clinico/${id}/chat`, {
          method: 'POST', body: JSON.stringify({ remetente: 'ia', texto: res.resposta })
        });
        this.carregarChatClinico(id);
      } catch (e) { alert('Erro no chat com IA'); }
    },

    // ---------- Settings ----------
    async carregarSettings() {
      try {
        this.settings = await this.fetchJson('/api/settings/');
      } catch (e) { console.error('[Settings] erro', e); }
    }
  };
}
