# CRM WhatsApp ProdutoNexo

App web completo que transforma o WhatsApp em um CRM integrado: **inbox de atendimento, contatos com ficha completa, funil Kanban, agenda, financeiro (contas a pagar/receber), atendimento clínico com IA (bio ressonância magnética quântica), catálogo de produtos/serviços e respostas automáticas.**

Roda no **PC ou VPS**, dados salvos **localmente** (SQLite), tema **claro/escuro**, português do Brasil, atualizações entre módulos **em tempo real sem recarregar a página**.

---

## 🔎 Pesquisa de referência (GitHub e ferramentas similares)

Antes de construir, foram analisadas ferramentas e repositórios open-source que atendem partes desse escopo. Abaixo o resumo da engenharia, as lacunas encontradas, o que foi aproveitado e o que foi descartado.

| Ferramenta / Repo | O que faz | Engenharia / Arquitetura | Lacunas (o que não resolve) | Aproveitado aqui | Descartado |
|---|---|---|---|---|---|
| **@whiskeysockets/baileys** | Biblioteca WhatsApp Web multi-device (leitura de QR, envio/recebimento de mensagens). | Node.js, WebSocket, autenticação multi-device, estado salvo em pasta de sessão. | Não tem CRM, kanban, financeiro ou clínico. É só o canal WhatsApp. | Camada de conexão local por QR e recebimento de mensagens de entrada. | Nada — é um complemento, não substitui o CRM. |
| **whatsapp-web.js** | Wrapper do Puppeteer para WhatsApp Web (QR code local). | Roda Chrome headless, escaneia QR, consome muita RAM/CPU. | Pesado para VPS barato, quebra com mudanças no WhatsApp Web, não é multi-device nativo. | Ideia de leitura de QR para conexão local. | Descartado por ser pesado e frágil; preferiu-se Baileys (mais leve e oficial-like). |
| **Chatwoot** | CRM de atendimento omnichannel open-source. | Ruby on Rails + React, Postgres/Redis, ActionCable, multi-canais (WhatsApp, FB, site). | Complexo de instalar, requer Docker/Rails, não tem funil Kanban de vendas, financeiro nem atendimento clínico com IA. | Modelo de inbox conversacional e status de conversa (aberto/atendido/fechado). | Arquitetura pesada demais para "rodar no PC/VPS com um comando". |
| **Kommo / Bitrix24** | CRM com funil e WhatsApp. | SaaS fechado, API própria. | Não é self-hosted, pago, dados na nuvem deles. | Conceito de funil Kanban e cartões de negócio. | Não é código aberto e não roda local. |
| **n8n** | Automação de fluxos e integrações. | Node.js, workflows visuais, muitos nós. | Não é CRM; não tem inbox, kanban, financeiro ou clínico nativos. | Ideia de gatilhos de automação (palavra-chave, boas-vindas). | Não é o produto final; apenas inspira o módulo de respostas automáticas. |
| **OpenEMR / ERPNext / Odoo** | Prontuário clínico / ERP financeiro. | PHP/MySQL ou Python/Postgres, muito pesado. | Muito complexo para instalação local simples, não foca em WhatsApp como canal principal. | Tabelas financeiras (contas a pagar/receber) e prontuário. | Descartado por peso e complexidade; o CRM aqui é leve (SQLite + Express). |
| **Baileys + OpenAI exemplos** | Chatbots de WhatsApp com IA. | Node.js, envia mensagens para a IA e responde. | Geralmente respondem automaticamente ao paciente sem aprovação humana; não tem clínico, ficha de contato, kanban ou financeiro. | Fluxo de enviar texto da IA para o WhatsApp. | Resposta automática direta ao paciente sem aprovação — aqui o profissional aprova antes de enviar. |

### Conclusão da pesquisa
Não existe um único repositório open-source que una **WhatsApp (QR ou API oficial) + CRM de atendimento + Kanban + Agenda + Financeiro + Clínico com IA + Pix** em um único pacote leve, self-hosted e em português. Por isso este projeto foi construído do zero, copiando apenas os padrões comprovados (inbox conversacional do Chatwoot, Kanban do Kommo, automação por gatilho do n8n, conexão WhatsApp via Baileys) e descartando o que é pesado, fechado ou fora de escopo.

---

## 🏗️ Arquitetura e engenharia

```
crm-whatsapp/
├── server/
│   ├── index.js          # Express + Socket.io + rotas + servidor HTTP
│   ├── db.js             # SQLite local (sql.js), schema, migração e seeds
│   ├── routes/           # API REST por módulo (contacts, messages, kanban, agenda, financeiro, catalogo, automacao, clinico, ia, whatsapp, settings, dashboard)
│   └── ...
├── public/
│   ├── index.html        # SPA (hash routing) com Alpine.js + Tailwind + Lucide
│   ├── css/style.css
│   └── js/app.js         # Lógica reativa, fetch API, Socket.io, todos os módulos
├── uploads/clinico/      # PDFs de bio ressonância (armazenados localmente)
├── sessions/             # Sessões do WhatsApp local (Baileys)
├── data/crm.db           # Banco SQLite local
├── .env                  # Suas chaves (criar a partir de .env.example)
├── package.json
└── README.md
```

### Stack escolhida
- **Backend:** Node.js + Express + SQLite (`sql.js`) — zero configuração externa, roda em qualquer PC/VPS, dados locais.
- **Tempo real:** Socket.io — quando um módulo muda (ex: card movido no Kanban), os outros módulos (dashboard, financeiro) são notificados **sem recarregar a página**.
- **Frontend:** HTML único (SPA com hash), Alpine.js para reatividade, Tailwind CSS para visual moderno, Lucide para ícones. Não requer build step.
- **Banco de dados:** SQLite em arquivo local (`data/crm.db`, via `sql.js`, sem compilação). Backup = copiar o arquivo. Um `data/crm.json` antigo é importado sozinho na primeira subida.
- **WhatsApp:** duas opções configuráveis via `.env`:
  1. **Leitura de QR (local)** — Baileys, multi-device, escaneie o QR com o WhatsApp do celular.
  2. **API Oficial (Meta)** — WhatsApp Business Cloud API via webhook (o CRM envia; as respostas do paciente chegam pelo webhook e entram no inbox do CRM).
- **IA:** OpenAI (GPT), Anthropic (Claude) e Google (Gemini) — você insere **suas próprias chaves** nas Configurações. O sistema apenas as usa para chamar as APIs.
- **Pix:** geração de dados Pix e controle de status (pendente/pago) na agenda e no financeiro.

---

## 📋 Módulos e funcionamento

### 1. Onboarding
Tela de boas-vindas simples que explica os 4 passos iniciais (conectar WhatsApp, cadastrar contatos, usar Kanban/Agenda/Financeiro, atendimento clínico com IA).

### 2. Dashboard
Indicadores atualizados em tempo real:
- Contatos totais, conversas abertas, mensagens não lidas
- Consultas hoje e agendadas
- Financeiro: a receber, recebido, a pagar, saldo
- Atendimentos clínicos e pendentes de aprovação/envio
- Atividade recente (últimas mensagens)

### 3. Inbox de atendimento
Lista de conversas do WhatsApp com contador de não lidas. Ao clicar, abre o chat. Mensagens enviadas pelo CRM são gravadas e, se o WhatsApp estiver conectado, encaminhadas ao paciente. Se o paciente responder, a mensagem entra no inbox. As conversas da **Lívia** (atendente de IA no WhatsApp) também aparecem aqui, marcadas, só para acompanhar: quem responde nelas é a Lívia, e quando ela passa para humano é você ou a equipe que assume pelo WhatsApp dela.

### 4. Contatos (ficha completa)
Nome, telefone, e-mail, cidade, estado, CPF/CNPJ, tag, observações e avatar. Cada contato gera uma conversa no inbox. Busca em tempo real.

### 5. Funil Kanban
Colunas: Novo Lead → Em Contato → Proposta Enviada → Negociação → Fechado/Ganho → Perdido. Cartões arrastáveis entre colunas (atualiza em tempo real no dashboard e financeiro). Valor, prioridade, descrição e contato vinculado.

### 6. Agenda
Consultas com data/hora, duração, valor, forma de pagamento (incluindo **Pix**), status (agendado/confirmado/concluído/cancelado/faltou) e observações. Ao criar uma consulta com valor, gera automaticamente uma **conta a receber** no financeiro.

### 7. Financeiro
Contas a pagar e receber com descrição, valor, vencimento, status, categoria e forma de pagamento. Botão "Pagar/Receber" para baixar. Resumo para o dashboard.

### 8. Catálogo de produtos e serviços
Cadastro de itens (tipo produto/serviço, nome, descrição, preço, categoria). Usado para compor orçamentos e mensagens no WhatsApp.

### 9. Respostas automáticas
Regras por tipo:
- **Boas-vindas:** para novo contato
- **Fora do horário:** fora de 08h–22h
- **Palavra-chave:** gatilho por texto (ex: "preço", "endereço")
- **Apoio de IA:** resposta baseada na IA configurada

### 10. Atendimento Clínico IA (destaque)
- Envio de **PDF** (resultado de bio ressonância magnética quântica)
- Análise da IA especialista em **saúde integrativa** (GPT/Claude/Gemini com sua chave)
- Geração de **protocolo integrativo** (suplementos, fitoterápicos, sono, sol, estresse, exercício)
- Sugestão de **alimentação** para corrigir desequilíbrios
- Chat direto com a IA dentro do atendimento
- **Fluxo de aprovação:** recebido → analisado → **aprovado por você** → enviado ao paciente pelo WhatsApp (se o paciente responder, a resposta entra no inbox do CRM)
- Disclaimer médico incluído automaticamente

### 11. Conexão WhatsApp
- **QR local:** gera o QR code; escaneie com o WhatsApp (Vínculos de dispositivos).
- **API Oficial:** configura Token e Phone Number ID da Meta; webhook em `/api/whatsapp/webhook/oficial`.
- O CRM envia mensagens pelo número dele; as respostas entram no inbox. A **Lívia** é outra coisa: atende pelo número dela, na Hostinger (veja a seção da integração).

### 12. Configurações
Chaves de IA (OpenAI/Anthropic/Google), provedor e modelo padrão, modo WhatsApp (local/oficial), tema.

---

## 🔗 Integração com a Lívia e a agenda (Hostinger)

A Lívia (atendente de IA no WhatsApp) e a agenda (`agenda.vetornexo.com.br`) ficam na Hostinger.
Com `LIVIA_BRIDGE_URL` e `LIVIA_BRIDGE_TOKEN` no `.env`, o CRM:

- puxa a agenda da Lívia a cada 2 minutos (ou no botão **Atualizar agora**) e mostra junto na Agenda, com cidade;
- lança, confirma, cancela, marca atendido ou falta e trava dias **direto na agenda da Lívia** (ela é a agenda oficial);
- cria o contato pelo telefone e a conta a receber de cada consulta (consulta R$ 250, acompanhamento R$ 100), sem duplicar;
- mostra as conversas da Lívia no Inbox (só para acompanhar; quem responde é a Lívia) e cria o card no Funil:
  conversa nova em *Novo Lead*, pediu humano em *Em Contato*, marcou consulta em *Fechado / Ganho*.
  Card arrastado à mão não é mais mexido pela sincronização.

A ponte da Hostinger está em `integracoes/hostinger/` (veja o `LEIAME.md` de lá).
A integração não altera a chave, o modelo nem o prompt da Lívia.

## 🚀 Como rodar

### Pré-requisitos
- Node.js 18+ instalado
- (Opcional, para WhatsApp local via QR) instalar o Baileys: `npm install @whiskeysockets/baileys`

### Passos

```bash
# 1. Entre na pasta do projeto
cd C:\VetorNexo\Operacao-Marketplace\crm-whatsapp

# 2. Instale as dependências do servidor
npm install

# 3. Configure o ambiente
copy .env.example .env
# Troque obrigatoriamente CRM_SENHA e SESSION_SECRET (valores que começam com "troque_" são recusados)
# Edite o .env com suas chaves de IA e do WhatsApp

# 4. Inicie o servidor
npm start

# 5. Acesse no navegador
http://localhost:3000
```

Para rodar em um **VPS**, exponha a porta 3000 (ou use um reverse proxy como Nginx/Cloudflare Tunnel) e deixe o serviço rodando com PM2:

```bash
npm install -g pm2
pm2 start server/index.js --name crm-whatsapp
pm2 save
```

### Acesso na rede local
O servidor inicia em `0.0.0.0`, então é acessível por outros dispositivos na mesma rede via `http://SEU_IP:3000`.

---

## 🔐 Segurança e boas práticas

- As chaves de IA são **suas** e ficam apenas no seu `.env` local. Nunca são enviadas para nenhum servidor externo além das APIs oficiais das provedoras (OpenAI/Anthropic/Google).
- O banco é um arquivo SQLite local. Faça backup copiando `data/crm.db`.
- O CRM exige login. Usuário e senha ficam no `.env` (`CRM_USUARIO` e `CRM_SENHA`); sem `CRM_SENHA` ninguém entra.
- Defina um `SESSION_SECRET` longo e aleatório. Cinco senhas erradas seguidas bloqueiam aquele endereço (IP) por 15 minutos; os outros endereços continuam entrando normalmente.
- Só o webhook da Meta (`/api/whatsapp/webhook/oficial`) fica aberto sem login.

---

## 🧪 Revisão de qualidade (checklist interno)

Todo o sistema foi revisado ponto a ponto antes da entrega:

- [x] Frontend reativo sem recarregar página (Alpine.js + Socket.io)
- [x] Tema claro/escuro funcionando e persistido
- [x] Dados salvos localmente em SQLite (`data/crm.db`)
- [x] Onboarding simples na primeira execução
- [x] Dashboard com indicadores
- [x] Mudança em um módulo atualiza os outros em tempo real (ex: mover card no Kanban atualiza dashboard/financeiro)
- [x] Inbox, contatos, kanban, agenda, financeiro, catalogo, automacao, clinico, whatsapp, settings
- [x] Atendimento clínico: PDF → IA → protocolo → alimentação → aprovação → envio WhatsApp
- [x] IA especialista em saúde integrativa com disclaimer
- [x] WhatsApp por QR (Baileys) e opção API oficial (Meta)
- [x] Pix na agenda e no financeiro
- [x] IA: GPT, Claude, Gemini com chave do usuário
- [x] Português do Brasil em toda a interface
- [x] Arquitetura documentada com pesquisa de referência, lacunas e decisões de design

---

## 📄 Licença

MIT. Desenvolvido para a operação **ProdutoNexo** (dropshipping nacional / CRM de atendimento integrado).
