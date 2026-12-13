/**
 * Integração do CRM com a Lívia e a agenda que ficam na Hostinger.
 *
 * A Lívia (webhook PHP na Hostinger) grava:
 *   - a agenda em livia/data/agenda.json  (a mesma do painel agenda.vetornexo.com.br)
 *   - cada conversa em livia/data/leads/<sha1(telefone)>.json
 * A ponte livia/crm_bridge.php (integracoes/hostinger/) entrega esses dados ao CRM com token.
 *
 * Aqui o CRM:
 *   - puxa a agenda e espelha na tabela `agenda` (origem = 'livia'), sem duplicar;
 *   - cria/atualiza o contato pelo telefone;
 *   - cria a conta a receber de cada consulta confirmada (consulta R$ 250, acompanhamento R$ 100);
 *   - espelha as conversas da Lívia no inbox (somente leitura) e cria o card no funil;
 *   - manda para a ponte as ações feitas no CRM (lançar, confirmar, cancelar, atendido, faltou, travar dia).
 *
 * Variáveis de ambiente (nunca no código):
 *   LIVIA_BRIDGE_URL     ex.: https://dna.vetornexo.com.br/livia/crm_bridge.php
 *   LIVIA_BRIDGE_TOKEN   token combinado com a ponte (a ponte guarda só o SHA-256)
 *   LIVIA_SYNC_MINUTOS   de quantos em quantos minutos sincroniza (padrão 2)
 *   LIVIA_DIAS_HISTORICO quantos dias de conversa puxar na primeira vez (padrão 60)
 */
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db');

const VALORES = { consulta: 250, acompanhamento: 100 };
const ORDEM_COLUNAS = { col_novo: 0, col_contato: 1, col_proposta: 2, col_negociacao: 3, col_fechado: 4, col_perdido: 5 };

const estado = {
  rodando: false,
  ultima_sincronizacao: null,
  ultimo_erro: null,
  ultima_contagem: null,
  bloqueios: [],
  escrita: null,
  aviso_whatsapp: null
};
let timer = null;

function ativo() {
  return !!(process.env.LIVIA_BRIDGE_URL && process.env.LIVIA_BRIDGE_TOKEN);
}

function emit(modulo, evento, payload) {
  const io = global.__crmIo;
  if (io) io.to(`modulo:${modulo}`).emit(evento, payload);
}

async function chamar(rota, { metodo = 'GET', corpo = null, query = {} } = {}) {
  if (!ativo()) throw new Error('Integração com a Lívia desligada (falta LIVIA_BRIDGE_URL ou LIVIA_BRIDGE_TOKEN).');
  const url = new URL(process.env.LIVIA_BRIDGE_URL);
  url.searchParams.set('r', rota);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 25000);
  try {
    const r = await fetch(url, {
      method: metodo,
      headers: { 'X-Crm-Token': process.env.LIVIA_BRIDGE_TOKEN, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: ctrl.signal
    });
    let dados = null;
    try { dados = await r.json(); } catch (e) { dados = null; }
    if (!dados) throw new Error(`A ponte respondeu sem JSON (http ${r.status}).`);
    if (!r.ok && !dados.erro) dados.erro = `http ${r.status}`;
    return dados;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('A ponte da Lívia demorou demais para responder.');
    throw e;
  } finally { clearTimeout(t); }
}

// --------------------------------------------------------------- utilidades
const soDigitos = s => String(s || '').replace(/\D+/g, '');
/** Telefone brasileiro sem DDI (10 ou 11 dígitos) ganha o 55 na frente, como a Lívia grava. */
function normalizarTelefone(s) {
  const d = soDigitos(s);
  if ((d.length === 10 || d.length === 11) && !d.startsWith('55')) return '55' + d;
  return d;
}
const agoraIso = () => new Date().toISOString();

/** "2026-10-29 08:00" (horário da Bahia, como a Lívia grava) -> "2026-10-29T08:00" (formato do CRM). */
function inicioParaCrm(inicio) {
  const m = String(inicio || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return m ? `${m[1]}T${m[2]}` : String(inicio || '');
}

function statusParaCrm(a) {
  const s = String(a.status || '').toLowerCase();
  if (s === 'cancelado') return 'cancelado';
  if (a.comparecimento === 'faltou') return 'faltou';
  if (s === 'atendido' || a.comparecimento === 'compareceu') return 'concluido';
  if (s === 'confirmado') return 'confirmado';
  return s || 'agendado';
}

function garantirContato(telefone, nome, fonte, cidade) {
  const tel = normalizarTelefone(telefone);
  if (!tel) return null;
  // procura também o número salvo sem o 55 (cadastro manual antigo) e passa a usar o com 55
  const sem55 = tel.startsWith('55') ? tel.slice(2) : null;
  let existente = db.prepare('SELECT * FROM contacts WHERE telefone = ?').get(tel);
  if (!existente && sem55) {
    existente = db.prepare('SELECT * FROM contacts WHERE telefone = ?').get(sem55);
    if (existente) db.prepare('UPDATE contacts SET telefone=? WHERE id=?').run(tel, existente.id);
  }
  const agora = agoraIso();
  if (existente) {
    const nomeAtual = String(existente.nome || '');
    const nomeRuim = !nomeAtual || nomeAtual === tel || /^\d+$/.test(nomeAtual);
    if (nome && nomeRuim) {
      db.prepare('UPDATE contacts SET nome=?, atualizado_em=? WHERE id=?').run(nome, agora, existente.id);
    }
    if (cidade && !existente.cidade) {
      db.prepare('UPDATE contacts SET cidade=? WHERE id=?').run(cidade, existente.id);
    }
    return existente.id;
  }
  const id = uuidv4();
  db.prepare(`INSERT INTO contacts (id, nome, telefone, cidade, fonte, tag, criado_em, atualizado_em)
              VALUES (?, ?, ?, ?, ?, 'lívia', ?, ?)`)
    .run(id, nome || tel, tel, cidade || null, fonte, agora, agora);
  return id;
}

/** Uma conta a receber por consulta ativa; cancelada => conta cancelada (nunca mexe em conta já paga). */
function sincronizarFinanceiro(agendaRow) {
  const conta = db.prepare("SELECT * FROM financeiro WHERE referencia_id=? AND tipo='receber'").get(agendaRow.id);
  const ativa = ['agendado', 'confirmado', 'concluido'].includes(agendaRow.status);
  const agora = agoraIso();
  const vencimento = String(agendaRow.data_hora || '').slice(0, 10) || null;
  if (ativa) {
    if (!conta) {
      db.prepare(`INSERT INTO financeiro (id, tipo, descricao, valor, vencimento, status, categoria, forma_pagamento, contato_id, referencia_id, observacoes, criado_em, atualizado_em)
                  VALUES (?, 'receber', ?, ?, ?, 'pendente', 'consulta', ?, ?, ?, ?, ?, ?)`)
        .run(uuidv4(), `${agendaRow.tipo === 'acompanhamento' ? 'Acompanhamento' : 'Consulta'} ${agendaRow.paciente || agendaRow.telefone || ''}`.trim(),
          agendaRow.valor || 0, vencimento, agendaRow.forma_pagamento || null, agendaRow.contato_id || null, agendaRow.id,
          agendaRow.origem === 'livia' ? 'Gerado pela agenda da Lívia' : null, agora, agora);
      return true;
    }
    if (conta.status === 'cancelado') {
      db.prepare("UPDATE financeiro SET status='pendente', valor=?, vencimento=?, atualizado_em=? WHERE id=?")
        .run(agendaRow.valor || conta.valor, vencimento, agora, conta.id);
      return true;
    }
    if (conta.status === 'pendente' && (conta.vencimento !== vencimento || Number(conta.valor) !== Number(agendaRow.valor || 0))) {
      db.prepare('UPDATE financeiro SET vencimento=?, valor=?, atualizado_em=? WHERE id=?')
        .run(vencimento, agendaRow.valor || 0, agora, conta.id);
      return true;
    }
    return false;
  }
  if (conta && conta.status === 'pendente' && ['cancelado', 'faltou'].includes(agendaRow.status)) {
    db.prepare("UPDATE financeiro SET status='cancelado', atualizado_em=? WHERE id=?").run(agora, conta.id);
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ agenda
function aplicarAgendamento(a) {
  const liviaId = String(a.id || '');
  if (!liviaId) return { mudou: false };
  const tel = normalizarTelefone(a.telefone);
  const cidade = String(a.cidade || '').toLowerCase() || null;
  const contatoId = garantirContato(tel, String(a.nome || '').trim(), 'livia', cidade);
  const tipo = String(a.tipo || 'consulta').toLowerCase();
  const novo = {
    contato_id: contatoId,
    paciente: String(a.nome || '').trim() || tel,
    telefone: tel || null,
    tipo,
    data_hora: inicioParaCrm(a.inicio),
    valor: VALORES[tipo] != null ? VALORES[tipo] : VALORES.consulta,
    status: statusParaCrm(a),
    cidade,
    comparecimento: a.comparecimento || null,
    observacoes: a.observacoes || null
  };
  const atual = db.prepare('SELECT * FROM agenda WHERE livia_id = ?').get(liviaId);
  let mudou = false;
  let row;
  if (!atual) {
    const id = uuidv4();
    db.prepare(`INSERT INTO agenda (id, contato_id, paciente, telefone, tipo, data_hora, duracao, valor, status, observacoes, criado_em, livia_id, cidade, origem, comparecimento, atualizado_em)
                VALUES (?, ?, ?, ?, ?, ?, 30, ?, ?, ?, ?, ?, ?, 'livia', ?, ?)`)
      .run(id, novo.contato_id, novo.paciente, novo.telefone, novo.tipo, novo.data_hora, novo.valor, novo.status,
        novo.observacoes, a.criado_em || agoraIso(), liviaId, novo.cidade, novo.comparecimento, agoraIso());
    mudou = true;
    row = db.prepare('SELECT * FROM agenda WHERE id = ?').get(id);
  } else {
    const campos = ['contato_id', 'paciente', 'telefone', 'tipo', 'data_hora', 'valor', 'status', 'cidade', 'comparecimento', 'observacoes'];
    const diferentes = campos.filter(c => String(atual[c] ?? '') !== String(novo[c] ?? ''));
    if (diferentes.length) {
      db.prepare(`UPDATE agenda SET contato_id=?, paciente=?, telefone=?, tipo=?, data_hora=?, valor=?, status=?, cidade=?, comparecimento=?, observacoes=?, atualizado_em=? WHERE id=?`)
        .run(novo.contato_id, novo.paciente, novo.telefone, novo.tipo, novo.data_hora, novo.valor, novo.status,
          novo.cidade, novo.comparecimento, novo.observacoes, agoraIso(), atual.id);
      mudou = true;
    }
    row = db.prepare('SELECT * FROM agenda WHERE id = ?').get(atual.id);
  }
  const mudouFin = sincronizarFinanceiro(row);
  return { mudou, mudouFin, row };
}

async function sincronizarAgenda() {
  const resp = await chamar('agenda');
  if (!resp.ok) throw new Error(`Ponte da Lívia recusou a leitura da agenda: ${resp.erro || 'erro'}`);
  let novos = 0; let alterados = 0; let financeiro = 0;
  const aplicar = db.transaction(lista => {
    for (const a of lista) {
      const atual = db.prepare('SELECT id FROM agenda WHERE livia_id = ?').get(String(a.id || ''));
      const r = aplicarAgendamento(a);
      if (r.mudou) { if (atual) alterados++; else novos++; }
      if (r.mudouFin) financeiro++;
    }
  });
  aplicar(Array.isArray(resp.agendamentos) ? resp.agendamentos : []);
  estado.bloqueios = Array.isArray(resp.bloqueios) ? resp.bloqueios : [];
  if (novos || alterados) { emit('agenda', 'consulta:atualizada', { origem: 'livia' }); emit('dashboard', 'atualizar'); }
  if (financeiro) emit('financeiro', 'conta:atualizada', { origem: 'livia' });
  return { agenda_novos: novos, agenda_alterados: alterados, financeiro_alterados: financeiro };
}

// --------------------------------------------------------------- conversas
function colunaAlvo(conv, contatoId) {
  if (contatoId) {
    const ag = db.prepare("SELECT COUNT(*) AS c FROM agenda WHERE contato_id=? AND status IN ('agendado','confirmado','concluido')").get(contatoId);
    if (ag && ag.c > 0) return 'col_fechado';
  }
  if (conv.optout) return 'col_perdido';
  if (conv.handoff) return 'col_contato';
  return 'col_novo';
}

function atualizarCard(conversa, conv, contatoId, nomeExibicao) {
  const card = db.prepare("SELECT * FROM kanban_cards WHERE origem='livia' AND descricao LIKE ?").get(`%[livia:${conv.hash.slice(0, 12)}]%`);
  const alvo = colunaAlvo(conv, contatoId);
  const agora = agoraIso();
  if (!card) {
    db.prepare(`INSERT INTO kanban_cards (id, coluna_id, contato_id, titulo, descricao, valor, prioridade, posicao, criado_em, movido_em, origem, automatico)
                VALUES (?, ?, ?, ?, ?, 0, 'media', 0, ?, ?, 'livia', 1)`)
      .run(uuidv4(), alvo, contatoId, `Lívia: ${nomeExibicao}`,
        `Conversa vinda da Lívia (WhatsApp). [livia:${conv.hash.slice(0, 12)}]`, agora, agora);
    return true;
  }
  let mudou = false;
  const tituloNovo = `Lívia: ${nomeExibicao}`;
  if (card.titulo !== tituloNovo && /^Lívia: (conversa [0-9a-f]{6}|\d+)$/.test(card.titulo || '')) {
    db.prepare('UPDATE kanban_cards SET titulo=? WHERE id=?').run(tituloNovo, card.id);
    mudou = true;
  }
  if (contatoId && !card.contato_id) {
    db.prepare('UPDATE kanban_cards SET contato_id=? WHERE id=?').run(contatoId, card.id);
    mudou = true;
  }
  // Só move sozinho cards que ninguém arrastou à mão, e só para a frente (ou para Perdido).
  if (card.automatico && card.coluna_id !== alvo) {
    const avancar = (ORDEM_COLUNAS[alvo] ?? 0) > (ORDEM_COLUNAS[card.coluna_id] ?? 0);
    if (avancar && !(alvo === 'col_perdido' && card.coluna_id === 'col_fechado')) {
      db.prepare('UPDATE kanban_cards SET coluna_id=?, movido_em=? WHERE id=?').run(alvo, agora, card.id);
      mudou = true;
    }
  }
  return mudou;
}

function aplicarConversa(conv) {
  const hash = String(conv.hash || '');
  if (!/^[0-9a-f]{40}$/.test(hash)) return { mudou: false };
  const tel = normalizarTelefone(conv.telefone);
  const nome = String(conv.nome || '').trim();
  const cidade = String(conv.cidade || '').toLowerCase() || null;
  const contatoId = tel ? garantirContato(tel, nome, 'livia', cidade) : null;
  const msgs = Array.isArray(conv.mensagens) ? conv.mensagens : [];
  const ultima = msgs[msgs.length - 1];
  const ultimoTexto = ultima ? String(ultima.texto || '').slice(0, 300) : '';
  const ultimoEm = conv.atualizado_em || agoraIso();
  const status = conv.optout ? 'fechado' : 'aberto';

  let conversa = db.prepare('SELECT * FROM conversations WHERE livia_hash = ?').get(hash);
  let nova = false;
  if (!conversa) {
    const id = uuidv4();
    db.prepare(`INSERT INTO conversations (id, contact_id, telefone, ultimo_texto, ultimo_em, nao_lido, status, atendente, origem, livia_hash, handoff, optout, cidade)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'Livia', 'livia', ?, ?, ?, ?)`)
      .run(id, contatoId, tel || null, ultimoTexto, ultimoEm, conv.handoff ? 1 : 0, status, hash,
        conv.handoff ? 1 : 0, conv.optout ? 1 : 0, cidade);
    conversa = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
    nova = true;
  }

  // Mensagens: espelho fiel do que a Lívia guarda (ela não guarda horário de cada mensagem).
  const atuais = db.prepare("SELECT direcao, texto FROM messages WHERE conversation_id=? AND livia_chave IS NOT NULL ORDER BY livia_chave").all(conversa.id);
  const assinaturaAtual = atuais.map(m => `${m.direcao}|${m.texto}`).join('\n');
  const assinaturaNova = msgs.map(m => `${m.role === 'user' ? 'entrada' : 'saida'}|${m.texto}`).join('\n');
  let mudouMsgs = false;
  if (assinaturaAtual !== assinaturaNova) {
    db.prepare('DELETE FROM messages WHERE conversation_id=? AND livia_chave IS NOT NULL').run(conversa.id);
    const base = Date.parse(ultimoEm) || Date.now();
    msgs.forEach((m, i) => {
      const quando = new Date(base - (msgs.length - 1 - i) * 1000).toISOString();
      db.prepare(`INSERT INTO messages (id, conversation_id, direcao, texto, tipo, lido, enviado_em, livia_chave)
                  VALUES (?, ?, ?, ?, 'texto', ?, ?, ?)`)
        .run(uuidv4(), conversa.id, m.role === 'user' ? 'entrada' : 'saida', String(m.texto || ''),
          nova ? 1 : 0, quando, `${hash}:${String(i).padStart(4, '0')}`);
    });
    mudouMsgs = true;
  }

  const naoLido = !nova && mudouMsgs && ultima && ultima.role === 'user' ? 1 : conversa.nao_lido;
  const campos = { contact_id: contatoId || conversa.contact_id, telefone: tel || conversa.telefone, ultimo_texto: ultimoTexto,
    ultimo_em: ultimoEm, status: conv.optout ? 'fechado' : conversa.status, handoff: conv.handoff ? 1 : 0,
    optout: conv.optout ? 1 : 0, cidade: cidade || conversa.cidade, nao_lido: naoLido };
  const diferentes = Object.keys(campos).filter(k => String(conversa[k] ?? '') !== String(campos[k] ?? ''));
  if (diferentes.length) {
    db.prepare(`UPDATE conversations SET contact_id=?, telefone=?, ultimo_texto=?, ultimo_em=?, status=?, handoff=?, optout=?, cidade=?, nao_lido=? WHERE id=?`)
      .run(campos.contact_id, campos.telefone, campos.ultimo_texto, campos.ultimo_em, campos.status, campos.handoff,
        campos.optout, campos.cidade, campos.nao_lido, conversa.id);
  }
  const exib = nome || (tel ? tel : `conversa ${hash.slice(0, 6)}`);
  const mudouCard = atualizarCard(conversa, conv, campos.contact_id, exib);
  return { nova, mudou: nova || mudouMsgs || diferentes.length > 0, mudouCard, conversationId: conversa.id };
}

async function sincronizarConversas() {
  const salvo = db.prepare("SELECT valor FROM settings WHERE chave='livia_conv_desde'").get();
  const dias = Number(process.env.LIVIA_DIAS_HISTORICO || 60);
  const desde = salvo ? Math.max(0, Number(salvo.valor) - 120) : Math.floor(Date.now() / 1000) - dias * 86400;
  // Páginas em ordem do mais antigo para o mais novo, até vir uma página incompleta (nada fica de fora).
  const LIMITE = 200;
  const lista = [];
  const vistos = new Set();
  let cursor = desde;
  for (let pagina = 0; pagina < 50; pagina++) {
    const resp = await chamar('conversas', { query: { desde: cursor, limite: LIMITE, ordem: 'asc' } });
    if (!resp.ok) throw new Error(`Ponte da Lívia recusou a leitura das conversas: ${resp.erro || 'erro'}`);
    const pag = Array.isArray(resp.conversas) ? resp.conversas : [];
    let novosNaPagina = 0;
    for (const c of pag) { if (!vistos.has(c.hash)) { vistos.add(c.hash); lista.push(c); novosNaPagina++; } }
    if (pag.length < LIMITE || !novosNaPagina) break;
    const ultimo = Number(pag[pag.length - 1].mtime) || cursor;
    cursor = ultimo > cursor ? ultimo : cursor + 1;
  }
  let novas = 0; let alteradas = 0; let cards = 0; let maior = salvo ? Number(salvo.valor) : 0;
  const aplicar = db.transaction(() => {
    for (const c of lista) {
      const r = aplicarConversa(c);
      if (r.nova) novas++; else if (r.mudou) alteradas++;
      if (r.mudouCard) cards++;
      if (Number(c.mtime) > maior) maior = Number(c.mtime);
    }
    if (maior) {
      db.prepare(`INSERT INTO settings (chave, valor, atualizado_em) VALUES ('livia_conv_desde', ?, ?)
                  ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em`)
        .run(String(maior), agoraIso());
    }
  });
  aplicar();
  if (novas || alteradas) { emit('inbox', 'conversa:atualizada', { origem: 'livia' }); emit('contatos', 'conversa:atualizada', { origem: 'livia' }); emit('dashboard', 'atualizar'); }
  if (cards) emit('kanban', 'card:atualizado', { origem: 'livia' });
  return { conversas_novas: novas, conversas_alteradas: alteradas, cards_alterados: cards };
}

// ------------------------------------------------------------- orquestração
async function sincronizar() {
  if (!ativo()) return { ok: false, erro: 'Integração com a Lívia desligada (falta LIVIA_BRIDGE_URL ou LIVIA_BRIDGE_TOKEN).' };
  if (estado.rodando) return { ok: false, erro: 'Já existe uma sincronização em andamento.' };
  estado.rodando = true;
  try {
    const saude = await chamar('saude');
    if (!saude.ok) throw new Error(`Ponte da Lívia: ${saude.erro || 'indisponível'}`);
    estado.escrita = !!saude.escrita;
    estado.aviso_whatsapp = !!saude.aviso_whatsapp;
    const a = await sincronizarAgenda();
    const c = await sincronizarConversas();
    estado.ultima_sincronizacao = agoraIso();
    estado.ultimo_erro = null;
    estado.ultima_contagem = { ...a, ...c };
    emit('livia', 'livia:sincronizada', { em: estado.ultima_sincronizacao, ...estado.ultima_contagem });
    return { ok: true, ...estado.ultima_contagem };
  } catch (e) {
    estado.ultimo_erro = e.message;
    console.error('[Lívia] falha na sincronização:', e.message);
    return { ok: false, erro: e.message };
  } finally {
    estado.rodando = false;
  }
}

/** Ação de agenda feita no CRM: vai para a ponte (a agenda da Hostinger é a fonte da verdade) e depois sincroniza. */
async function acaoAgenda(payload) {
  const resp = await chamar('acao', { metodo: 'POST', corpo: payload });
  if (resp.ok) {
    try { await sincronizarAgenda(); } catch (e) { console.error('[Lívia] ação feita, mas a releitura falhou:', e.message); }
  }
  return resp;
}

function status() {
  return {
    ativo: ativo(),
    sincronizando: estado.rodando,
    ultima_sincronizacao: estado.ultima_sincronizacao,
    ultimo_erro: estado.ultimo_erro,
    ultima_contagem: estado.ultima_contagem,
    escrita: estado.escrita,
    aviso_whatsapp: estado.aviso_whatsapp,
    intervalo_minutos: intervaloMinutos()
  };
}

function intervaloMinutos() {
  const n = Number(process.env.LIVIA_SYNC_MINUTOS || 2);
  return Number.isFinite(n) && n >= 1 ? n : 2;
}

function iniciar() {
  if (!ativo()) {
    console.log('[Lívia] integração desligada (defina LIVIA_BRIDGE_URL e LIVIA_BRIDGE_TOKEN no .env para ligar).');
    return;
  }
  setTimeout(() => sincronizar(), 3000);
  timer = setInterval(() => sincronizar(), intervaloMinutos() * 60 * 1000);
  console.log(`[Lívia] integração ligada: sincroniza a cada ${intervaloMinutos()} min.`);
}

function parar() { if (timer) clearInterval(timer); timer = null; }

module.exports = {
  ativo, chamar, sincronizar, sincronizarAgenda, sincronizarConversas, acaoAgenda, status, iniciar, parar,
  sincronizarFinanceiro, bloqueios: () => estado.bloqueios, VALORES, normalizarTelefone,
  _inicioParaCrm: inicioParaCrm, _statusParaCrm: statusParaCrm
};
