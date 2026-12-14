#!/usr/bin/env bash
# Instala/atualiza o CRM na VPS Oracle, atrás do Caddy (HTTPS), sem mostrar nenhuma senha na tela.
#
# Uso (na VPS, como o usuário que roda o CRM):
#   bash scripts/instalar-oracle.sh crm.vetornexo.com.br
#
# O que faz:
#   1. Backup da pasta atual (banco data/ e .env) em ~/backups/crm-AAAAMMDD-HHMM.tgz
#   2. Atualiza o código (git pull) e as dependências (npm install --omit=dev)
#   3. Completa o .env sem apagar nada que já exista:
#        CRM_SENHA e SESSION_SECRET aleatórios (só se faltarem ou forem os de exemplo),
#        LIVIA_BRIDGE_URL/LIVIA_BRIDGE_TOKEN (token aleatório), HOST=127.0.0.1, TRUST_PROXY=1
#      Nada disso é impresso. Só o SHA-256 do token aparece, para ir no crm_bridge.json da Hostinger.
#   4. Sobe/reinicia o CRM no pm2 com o nome "crm-vetornexo"
#   5. Acrescenta o site no Caddy (se ainda não existir) e recarrega
set -euo pipefail

DOMINIO="${1:-crm.vetornexo.com.br}"
PASTA="$(cd "$(dirname "$0")/.." && pwd)"
ENV="$PASTA/.env"
PORTA_PADRAO=3000

cd "$PASTA"
echo "== CRM em: $PASTA  domínio: $DOMINIO"

# 1) backup
mkdir -p "$HOME/backups"
CARIMBO="$(date +%Y%m%d-%H%M)"
tar -czf "$HOME/backups/crm-$CARIMBO.tgz" --ignore-failed-read data .env 2>/dev/null || true
echo "== Backup: $HOME/backups/crm-$CARIMBO.tgz"

# 2) código e dependências
git pull --ff-only
npm install --omit=dev --no-audit --no-fund

# 3) .env
touch "$ENV"
chmod 600 "$ENV"
valor() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- || true; }
definir() { # definir CHAVE VALOR  (troca a linha se existir, senão acrescenta)
  if grep -qE "^$1=" "$ENV"; then
    local tmp; tmp="$(mktemp)"; grep -vE "^$1=" "$ENV" > "$tmp"; cat "$tmp" > "$ENV"; rm -f "$tmp"
  fi
  printf '%s=%s\n' "$1" "$2" >> "$ENV"
}
precisa() { local v; v="$(valor "$1")"; [ -z "$v" ] || [[ "$v" == troque_* ]]; }

grep -qE '^CRM_USUARIO=' "$ENV" || definir CRM_USUARIO humberto
if precisa CRM_SENHA; then definir CRM_SENHA "$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"; echo "== Senha nova criada (fica no .env, linha CRM_SENHA)"; fi
if precisa SESSION_SECRET; then definir SESSION_SECRET "$(openssl rand -hex 32)"; fi
grep -qE '^PORT=' "$ENV" || definir PORT "$PORTA_PADRAO"
definir HOST 127.0.0.1
definir TRUST_PROXY 1
grep -qE '^TZ=' "$ENV" || definir TZ America/Bahia
grep -qE '^DB_PATH=' "$ENV" || definir DB_PATH ./data/crm.db
grep -qE '^LIVIA_BRIDGE_URL=' "$ENV" || definir LIVIA_BRIDGE_URL https://dna.vetornexo.com.br/livia/crm_bridge.php
if [ -z "$(valor LIVIA_BRIDGE_TOKEN)" ]; then definir LIVIA_BRIDGE_TOKEN "$(openssl rand -hex 32)"; fi
PORTA="$(valor PORT)"
echo "== SHA-256 do token da ponte (vai no crm_bridge.json da Hostinger):"
printf '%s' "$(valor LIVIA_BRIDGE_TOKEN)" | sha256sum | cut -d' ' -f1
echo "== IP público desta VPS (vai em ips_permitidos):"
curl -s --max-time 5 https://api.ipify.org || true; echo

# 4) pm2
if ! command -v pm2 >/dev/null 2>&1; then sudo npm install -g pm2; fi
if pm2 describe crm-vetornexo >/dev/null 2>&1; then pm2 restart crm-vetornexo --update-env; else pm2 start server/index.js --name crm-vetornexo; fi
pm2 save >/dev/null

# 5) Caddy
CADDYFILE=/etc/caddy/Caddyfile
if [ -f "$CADDYFILE" ]; then
  if ! sudo grep -q "^$DOMINIO" "$CADDYFILE"; then
    sudo cp "$CADDYFILE" "$CADDYFILE.bak-$CARIMBO"
    printf '\n%s {\n\treverse_proxy 127.0.0.1:%s\n}\n' "$DOMINIO" "$PORTA" | sudo tee -a "$CADDYFILE" >/dev/null
    sudo caddy validate --config "$CADDYFILE" --adapter caddyfile
    sudo systemctl reload caddy
    echo "== Caddy: $DOMINIO -> 127.0.0.1:$PORTA (cópia antiga: $CADDYFILE.bak-$CARIMBO)"
  else
    echo "== Caddy já tem $DOMINIO"
  fi
else
  echo "== Não achei $CADDYFILE: o Caddy pode estar em Docker. Acrescente:  $DOMINIO { reverse_proxy 127.0.0.1:$PORTA }"
fi

sleep 3
echo "== Teste local:"; curl -s "http://127.0.0.1:$PORTA/api/auth/sessao"; echo
echo "== Pronto. Lembre: o DNS de $DOMINIO precisa apontar (registro A) para o IP desta VPS."
