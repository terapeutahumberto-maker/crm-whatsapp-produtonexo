#!/usr/bin/env bash
# Troca a senha do CRM por uma nova, fácil de digitar no celular (só letras minúsculas e números,
# sem os parecidos 0/o, 1/l/i). Não mostra a senha. Depois rode o instalador para o container pegar a senha nova.
set -eu
ENV="$HOME/crm/.env"
NOVA="$(openssl rand -base64 64 | tr -dc 'abcdefghjkmnpqrstuvwxyz23456789' | cut -c1-10)"
[ "${#NOVA}" -eq 10 ] || { echo "falhou ao gerar"; exit 1; }
TMP="$(mktemp)"
grep -vE '^CRM_SENHA=' "$ENV" > "$TMP" || true
printf 'CRM_SENHA=%s\n' "$NOVA" >> "$TMP"
cat "$TMP" > "$ENV"; rm -f "$TMP"; chmod 600 "$ENV"
echo "== Senha trocada (10 caracteres, só minúsculas e números)."
