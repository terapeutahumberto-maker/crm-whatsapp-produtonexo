#!/usr/bin/env bash
# Testa de ponta a ponta, no servidor, "criar senha pela página" -> "já entra" -> "login com a senha".
# Usa uma senha de teste aleatória que nunca aparece na tela. Depois do teste, o dono precisa criar a dele.
set -u
DOM="${1:-crm.vetornexo.com.br}"; B="https://$DOM"; D="$HOME/crm/data"; J=$(mktemp)
T=$(openssl rand -hex 24); P="teste-$(openssl rand -hex 6)"
H=$(printf %s "$T" | sha256sum | cut -d' ' -f1)
printf '{"token_sha256":"%s","expira":%s}\n' "$H" "$(( ($(date +%s) + 120) * 1000 ))" > "$D/definir-senha.json"
ok=0; falha=0; r() { if [ "$2" = "$3" ]; then echo "== OK   $1"; ok=$((ok+1)); else echo "== FALHA $1 (veio: $2)"; falha=$((falha+1)); fi; }
r "página abre" "$(curl -s -o /dev/null -w '%{http_code}' "$B/definir-senha?t=$T")" 200
r "link válido" "$(curl -s "$B/api/auth/convite?t=$T")" '{"valido":true}'
r "criar senha" "$(curl -s -c "$J" -H 'Content-Type: application/json' -d "{\"t\":\"$T\",\"senha\":\"$P\"}" "$B/api/auth/definir-senha")" '{"ok":true,"usuario":"humberto"}'
r "já entrou depois de criar" "$(curl -s -b "$J" "$B/api/auth/sessao" | grep -o '"logado":true')" '"logado":true'
r "login com a senha (usuário com maiúscula e espaço)" "$(curl -s -H 'Content-Type: application/json' -d "{\"usuario\":\" Humberto \",\"senha\":\"$P\"}" "$B/api/auth/login")" '{"ok":true,"usuario":"humberto"}'
r "senha errada recusada" "$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "{\"usuario\":\"humberto\",\"senha\":\"${P}x\"}" "$B/api/auth/login")" 401
r "link não serve 2 vezes" "$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "{\"t\":\"$T\",\"senha\":\"outra123\"}" "$B/api/auth/definir-senha")" 403
rm -f "$J"; unset P T
echo "== Log:"; sudo docker logs --since 2m crm 2>&1 | grep '\[Auth\]' | tail -n 5
echo "== Resultado: $ok ok, $falha falha(s)"
