#!/usr/bin/env bash
# Instala/atualiza o CRM na VPS Oracle (agentes-02) como container Docker, atrás do Caddy
# que já serve o n8n (rede docker "n8n_default", Caddyfile em ~/n8n/Caddyfile).
# Nenhuma senha aparece na tela: tudo fica em ~/crm/.env (permissão 600).
#
# Uso (na VPS, usuário ubuntu):
#   bash instalar-oracle-docker.sh crm.vetornexo.com.br [branch]
#
# Pastas:
#   ~/crm/app      código (git)
#   ~/crm/data     banco (crm.db)
#   ~/crm/uploads  arquivos enviados
#   ~/crm/.env     configuração e segredos
#   ~/backups      cópias feitas antes de cada atualização
set -euo pipefail

DOM="${1:-crm.vetornexo.com.br}"
BR="${2:-feat/integracao-livia-agenda}"
REPO="https://github.com/terapeutahumberto-maker/crm-whatsapp-produtonexo.git"
BASE="$HOME/crm"
ENV="$BASE/.env"
CADDYFILE="$HOME/n8n/Caddyfile"
REDE="n8n_default"
IMG="node:22"
ST="$(date +%Y%m%d-%H%M)"

echo "== CRM: $BASE  domínio: $DOM  branch: $BR"
mkdir -p "$BASE/data" "$BASE/uploads" "$HOME/backups"

# 1) backup (banco, .env, Caddyfile)
tar -czf "$HOME/backups/crm-$ST.tgz" -C "$BASE" --ignore-failed-read data .env 2>/dev/null || true
cp "$CADDYFILE" "$HOME/backups/Caddyfile-$ST"
echo "== Backup: ~/backups/crm-$ST.tgz e ~/backups/Caddyfile-$ST"

# 2) código
if [ -d "$BASE/app/.git" ]; then
  git -C "$BASE/app" fetch -q origin "$BR"
  git -C "$BASE/app" checkout -q -B "$BR" FETCH_HEAD
else
  git clone -q -b "$BR" "$REPO" "$BASE/app"
fi
echo "== Código: $(git -C "$BASE/app" log -1 --format='%h %s')"

# 3) .env (não apaga o que já existe; não imprime segredos)
touch "$ENV"; chmod 600 "$ENV"
valor() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- || true; }
definir() {
  if grep -qE "^$1=" "$ENV"; then
    local tmp; tmp="$(mktemp)"; grep -vE "^$1=" "$ENV" > "$tmp" || true; cat "$tmp" > "$ENV"; rm -f "$tmp"
  fi
  printf '%s=%s\n' "$1" "$2" >> "$ENV"
}
precisa() { local v; v="$(valor "$1")"; [ -z "$v" ] || [[ "$v" == troque_* ]]; }

grep -qE '^CRM_USUARIO=' "$ENV" || definir CRM_USUARIO humberto
if precisa CRM_SENHA; then definir CRM_SENHA "$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"; echo "== Senha nova criada (fica em ~/crm/.env, linha CRM_SENHA)"; fi
if precisa SESSION_SECRET; then definir SESSION_SECRET "$(openssl rand -hex 32)"; fi
definir PORT 3000
definir HOST 0.0.0.0
definir TRUST_PROXY 1
definir DB_PATH /data/crm.db
definir CORS_ORIGENS "https://$DOM"
grep -qE '^TZ=' "$ENV" || definir TZ America/Bahia
grep -qE '^LIVIA_BRIDGE_URL=' "$ENV" || definir LIVIA_BRIDGE_URL https://dna.vetornexo.com.br/livia/crm_bridge.php
[ -n "$(valor LIVIA_BRIDGE_TOKEN)" ] || definir LIVIA_BRIDGE_TOKEN "$(openssl rand -hex 32)"
echo "== SHA-256 do token da ponte (vai no crm_bridge.json da Hostinger):"
printf '%s' "$(valor LIVIA_BRIDGE_TOKEN)" | sha256sum | cut -d' ' -f1

# 4) dependências e container
sudo docker pull -q "$IMG" >/dev/null
sudo docker run --rm -v "$BASE/app:/app" -w /app "$IMG" npm install --omit=dev --no-audit --no-fund --loglevel=error
sudo docker rm -f crm >/dev/null 2>&1 || true
sudo docker run -d --name crm --restart unless-stopped --network "$REDE" \
  --env-file "$ENV" \
  -v "$BASE/app:/app" -v "$BASE/data:/data" -v "$BASE/uploads:/app/uploads" \
  -w /app "$IMG" node server/index.js >/dev/null
sleep 6
echo "== Container: $(sudo docker ps --filter name=^crm$ --format '{{.Status}}')"
sudo docker logs --tail 15 crm 2>&1 | grep -viE 'senha|secret|token' || true
echo "== Teste interno: $(sudo docker exec caddy wget -qO- http://crm:3000/api/auth/sessao 2>&1 | head -c 200)"

# 5) Caddy (acrescenta o site sem trocar o arquivo, para o container continuar vendo o mesmo arquivo)
if ! grep -qE "^$DOM[[:space:]]*\{" "$CADDYFILE"; then
  printf '\n%s {\n\treverse_proxy crm:3000\n}\n' "$DOM" | sudo tee -a "$CADDYFILE" >/dev/null
  echo "== Caddy: site $DOM acrescentado"
else
  echo "== Caddy já tem $DOM"
fi
sudo docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -1
sudo docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -1
echo "== FIM. Para desfazer: sudo docker rm -f crm; cp ~/backups/Caddyfile-$ST ~/n8n/Caddyfile (com cat >); recarregar o caddy."
