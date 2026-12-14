#!/usr/bin/env bash
# Roda no Cloud Shell da Oracle: renova o acesso (Bastion) se preciso, atualiza o CRM,
# procura dados antigos (só leitura) e abre um link de entrada de uso único (15 min).
# Uso: bash cloudshell-tudo.sh <sha256 do código do link> [branch]
set -u
H="${1:-}"; BR="${2:-fix/login-celular}"
U="https://raw.githubusercontent.com/terapeutahumberto-maker/crm-whatsapp-produtonexo/$BR/scripts"
cd "$HOME"
for f in instalar-oracle-docker.sh procurar-dados-antigos.sh link-entrar.sh; do
  curl -fsSL "$U/$f" -o "$HOME/.crm-$f" || { echo "ERRO baixando $f"; exit 1; }
done
echo "== Scripts baixados: $(md5sum $HOME/.crm-*.sh | awk '{print substr($1,1,8)}' | tr '\n' ' ')"

if ! bash ~/v.sh true 2>/dev/null; then
  echo "== Acesso vencido: criando sessão nova do Bastion (leva 1 a 3 min)"
  B=$(oci bastion bastion list -c "$OCI_TENANCY" --all --query 'data[0].id' --raw-output)
  I=$(oci compute instance list -c "$OCI_TENANCY" --query 'data[0].id' --raw-output)
  oci bastion session create-managed-ssh --bastion-id "$B" --target-resource-id "$I" \
    --target-os-username ubuntu --ssh-public-key-file ~/.ssh/bkey.pub --session-ttl 10800 \
    --wait-for-state SUCCEEDED >/dev/null 2>&1 || echo "== aviso: criar sessão deu erro"
  for i in 1 2 3 4 5 6; do bash ~/v.sh true 2>/dev/null && break; sleep 10; done
fi
bash ~/v.sh 'echo "== VPS OK: $(hostname)"' || { echo "ERRO: sem acesso à VPS"; exit 1; }

echo "== Atualizando o CRM ($BR)"
bash ~/v.sh "bash -s crm.vetornexo.com.br $BR" < "$HOME/.crm-instalar-oracle-docker.sh" 2>&1 | grep -E '^== |ERRO|rror' | tail -15

echo "== Versão no ar: $(bash ~/v.sh 'cd ~/crm/app && git log --oneline -1' 2>/dev/null)"
echo "== Dados antigos"
bash ~/v.sh 'bash -s' < "$HOME/.crm-procurar-dados-antigos.sh" 2>&1 | tail -60

if [ -n "$H" ]; then
  bash ~/v.sh "bash -s $H" < "$HOME/.crm-link-entrar.sh"
fi
echo "== TUDO-FIM"
