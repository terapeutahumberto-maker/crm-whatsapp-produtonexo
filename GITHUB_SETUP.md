# 📋 Guia: Criar Repositório no GitHub

Este guia te mostra como criar um repositório público no GitHub com o código do **CRM WhatsApp ProdutoNexo**.

---

## 🔐 Pré-requisito: Fazer login no GitHub

A aba do GitHub já está aberta no seu navegador (https://github.com/new). 

1. Faça login com sua conta GitHub (usuário/senha ou Google/Apple)
2. Se não tiver conta, clique em **"Create an account"**
3. Após logar, você será redirecionado para a página **"Create a new repository"**

---

## 📦 Passo 1: Criar o Repositório no GitHub

Na página de criação do repositório:

| Campo | Valor |
|-------|-------|
| **Repository name** | `crm-whatsapp-produtonexo` |
| **Description** | `CRM de WhatsApp completo: inbox, contatos, kanban, agenda, financeiro, atendimento clínico com IA, catálogo e automação. Roda no PC ou VPS, dados locais (SQLite/JSON), tema claro/escuro, PT-BR.` |
| **Visibility** | ⭕ **Public** (código aberto) |
| **Add a README file** | ❌ Não marque (já temos o README.md local) |
| **Add .gitignore** | ❌ Não marque (já temos o .gitignore local) |
| **Choose a license** | ❌ Não marque (já temos o LICENSE local) |

Clique em **"Create repository"**.

---

## 🚀 Passo 2: Enviar o Código para o GitHub

Abra o terminal (PowerShell ou CMD) na pasta do projeto:

```powershell
cd C:\VetorNexo\Operacao-Marketplace\crm-whatsapp
```

Execute os comandos abaixo (substitua `SEU_USUARIO` pelo seu nome de usuário do GitHub):

```powershell
# Inicializar git local
git init

# Adicionar remote do GitHub
git remote add origin https://github.com/SEU_USUARIO/crm-whatsapp-produtonexo.git

# Adicionar todos os arquivos
git add .

# Fazer o primeiro commit
git commit -m "feat: CRM WhatsApp ProdutoNexo - versão inicial completa

- Inbox de atendimento com conversas em tempo real
- Contatos com ficha completa
- Funil Kanban arrastável
- Agenda de consultas com Pix
- Financeiro (contas a pagar e receber)
- Catálogo de produtos e serviços
- Respostas automáticas (boas-vindas, fora horário, palavra-chave)
- Atendimento clínico com IA (bio ressonância magnética quântica)
- Conexão WhatsApp (QR local via Baileys e API oficial Meta)
- IA: GPT, Claude e Gemini com chave do usuário
- Dashboard com indicadores em tempo real
- Tema claro/escuro
- Dados salvos localmente (JSON/SQLite)
- Onboarding simples
- Português do Brasil"

# Enviar para o GitHub
git branch -M main
git push -u origin main
```

---

## ✅ Passo 3: Verificar

Após o push, acesse:
```
https://github.com/SEU_USUARIO/crm-whatsapp-produtonexo
```

Você verá todo o código do CRM WhatsApp ProdutoNexo disponível publicamente como código aberto (licença MIT).

---

## 📁 Estrutura do Projeto

```
crm-whatsapp/
├── .env.example          # Exemplo de variáveis de ambiente
├── .gitignore            # Arquivos ignorados pelo git
├── LICENSE               # Licença MIT
├── README.md             # Documentação completa
├── package.json          # Dependências do Node.js
├── start_server.bat      # Script para iniciar no Windows
├── server/
│   ├── index.js          # Servidor Express + Socket.io
│   ├── db.js             # Banco de dados local (JSON)
│   └── routes/           # APIs por módulo
│       ├── contacts.js
│       ├── messages.js
│       ├── kanban.js
│       ├── agenda.js
│       ├── financeiro.js
│       ├── catalogo.js
│       ├── automacao.js
│       ├── clinico.js
│       ├── ia.js
│       ├── whatsapp.js
│       ├── settings.js
│       └── dashboard.js
├── public/
│   ├── index.html        # SPA com Alpine.js + Tailwind
│   └── js/app.js         # Lógica reativa frontend
├── uploads/clinico/      # PDFs de bio ressonância
├── sessions/             # Sessões WhatsApp (Baileys)
└── data/                 # Banco de dados local
```

---

## 🔧 Após Criar o Repositório

Para rodar localmente:

```powershell
cd C:\VetorNexo\Operacao-Marketplace\crm-whatsapp
npm install
copy .env.example .env
# Edite o .env com suas chaves de IA e WhatsApp
npm start
# Acesse: http://localhost:3000
```

---

## 🆘 Precisa de Ajuda?

- Se tiver problemas no push, verifique se está logado no GitHub no terminal: `gh auth login`
- Ou use o GitHub Desktop para fazer o upload visualmente
- O código já está completo e funcionando na porta 3000
