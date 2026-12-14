#!/usr/bin/env bash
# Traz de volta para o CRM novo os atendimentos do Clínico do CRM antigo (/opt/crm-whatsapp).
# Não apaga nada: faz backup antes, só ACRESCENTA (INSERT OR IGNORE) e copia arquivos sem sobrescrever.
set -eu
OLD=/opt/crm-whatsapp; D="$HOME/crm/data"; ST=$(date +%Y%m%d-%H%M)
[ -f "$OLD/data/crm.db" ] || { echo "== não achei o banco antigo"; exit 1; }
[ -e "$D/crm.json" ] && { echo "== já existe $D/crm.json; parei para não misturar"; exit 1; }
sudo tar -czf "$HOME/backups/antes-clinico-$ST.tgz" -C "$HOME/crm" data uploads
echo "== Backup: ~/backups/antes-clinico-$ST.tgz"
sudo rm -f "$D/crm.json.importado"
python3 - "$OLD/data/crm.db" <<'PY' | sudo tee "$HOME/crm/data/crm.json" >/dev/null
import json,sys
t=json.load(open(sys.argv[1])).get('tables',{})
print(json.dumps({'tables':{k:t.get(k,[]) for k in ('clinico_atendimentos','clinico_chat')}}))
PY
echo "== Separei só os atendimentos do Clínico (sem login antigo nem colunas repetidas)"
if [ -d "$OLD/uploads" ]; then
  sudo mkdir -p "$HOME/crm/uploads"
  sudo cp -rn "$OLD/uploads/." "$HOME/crm/uploads/"
  echo "== Arquivos antigos copiados (sem sobrescrever): $(sudo find "$OLD/uploads" -type f | wc -l)"
fi
sudo docker restart crm >/dev/null; sleep 10
sudo docker logs --since 30s crm 2>&1 | grep -E '\[DB\]' | tail -3
sudo docker exec crm node -e '
const S=require("sql.js"),fs=require("fs");S().then(Q=>{const db=new Q.Database(fs.readFileSync("/data/crm.db"));
for(const t of ["clinico_atendimentos","clinico_chat","agenda","contacts","conversations","financeiro"])console.log("  "+t+": "+db.exec("SELECT COUNT(*) FROM "+t)[0].values[0][0]);})'
echo "== IMPORT-FIM"
