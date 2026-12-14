#!/usr/bin/env bash
# Abre um link de uso único /entrar-link (entra no CRM sem digitar senha) por 15 minutos.
# Uso: bash link-entrar.sh <sha256 do código>   (o código em si nunca passa pelo servidor)
set -eu
H="${1:-}"
echo "$H" | grep -qE '^[0-9a-f]{64}$' || { echo "precisa do sha256 (64 hex)"; exit 1; }
EXP=$(( ($(date +%s) + 900) * 1000 ))
printf '{"token_sha256":"%s","expira":%s}\n' "$H" "$EXP" > "$HOME/crm/data/link-entrar.json"
echo "== Link de entrar aberto por 15 minutos."
