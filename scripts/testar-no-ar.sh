#!/usr/bin/env bash
# Teste rápido do CRM no ar (roda na VPS). Usa a senha do ~/crm/.env sem mostrá-la.
set -uo pipefail
D="${1:-https://crm.vetornexo.com.br}"
J="$(mktemp)"; C="$(mktemp)"
P="$(grep -E '^CRM_SENHA=' ~/crm/.env | tail -1 | cut -d= -f2-)"
U="$(grep -E '^CRM_USUARIO=' ~/crm/.env | tail -1 | cut -d= -f2-)"
python3 -c 'import json,sys; print(json.dumps({"usuario":sys.argv[1],"senha":sys.argv[2]}))' "$U" "$P" > "$J"
echo "sem login: $(curl -s -o /dev/null -w '%{http_code}' "$D/api/contacts")"
echo "senha errada: $(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"usuario":"x","senha":"y"}' "$D/api/auth/login")"
echo "login: $(curl -s -c "$C" -H 'Content-Type: application/json' --data @"$J" "$D/api/auth/login")"
rm -f "$J"
echo "sincronizar: $(curl -s -m 120 -b "$C" -X POST "$D/api/livia/sincronizar" | head -c 400)"
echo "status: $(curl -s -b "$C" "$D/api/livia/status" | head -c 500)"
echo "agenda: $(curl -s -b "$C" "$D/api/agenda" | python3 -c 'import json,sys; d=json.load(sys.stdin); d=d if isinstance(d,list) else d.get("agenda",d.get("itens",[])); print(len(d), "itens")' 2>&1)"
echo "conversas: $(curl -s -b "$C" "$D/api/messages" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(len(d) if isinstance(d,list) else str(d)[:120])' 2>&1)"
rm -f "$C"
