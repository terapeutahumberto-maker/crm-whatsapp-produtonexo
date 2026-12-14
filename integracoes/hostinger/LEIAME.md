# Ponte CRM ⇄ Lívia (Hostinger)

A Lívia e a agenda moram na Hostinger (`dna.vetornexo.com.br/livia/` e `agenda.vetornexo.com.br`).
O CRM mora na VPS Oracle. Este arquivo, `crm_bridge.php`, é a ponte entre os dois.

## O que a ponte faz
- Entrega ao CRM a agenda (`livia/data/agenda.json`) e as conversas da Lívia (`livia/data/leads/`).
- Recebe do CRM as ações de agenda (lançar, confirmar, cancelar, atendido, faltou, travar/liberar dia)
  com **as mesmas regras do painel da agenda**: consulta de 30 min, sem choque de horário na mesma cidade,
  dia travado bloqueia, cidades Gandu e Camamu.
- Grava a agenda dentro de um único lock de arquivo e guarda uma cópia (`data/agenda.crm-bak.json`) antes de cada gravação.

## O que a ponte NÃO faz
- Não mexe no `webhook.php`, no prompt, na chave nem no modelo de IA da Lívia.
- Só lê o `wa_config.php` para mandar aviso ao paciente, e só se `permitir_aviso_whatsapp` estiver `true`
  (vem desligado).

## Instalação (somente com o OK do Humberto)
1. Gerar um token longo e aleatório (ex.: `openssl rand -hex 32`).
2. Criar `/home/u190892779/crm_bridge.json` (fora da pasta pública) com:
   ```json
   {"token_sha256": "<sha256 do token>", "ips_permitidos": ["<IP da VPS Oracle>"],
    "permitir_escrita": true, "permitir_aviso_whatsapp": false}
   ```
   Se não der para gravar fora da pasta pública, usar `livia/data/crm_bridge.json`
   (a pasta `data` já é bloqueada para o navegador pelo `.htaccess`).
3. Subir `crm_bridge.php` para `dna.vetornexo.com.br/livia/crm_bridge.php`.
4. No `.env` do CRM na Oracle: `LIVIA_BRIDGE_URL` e `LIVIA_BRIDGE_TOKEN` (o token puro, não o hash).
5. Testar: `GET ?r=saude` com o cabeçalho `X-Crm-Token` deve responder `"ok": true`; sem o cabeçalho, 401.

## Desfazer
Apagar `livia/crm_bridge.php` (e o `crm_bridge.json`). Nada mais na Lívia depende dele.
