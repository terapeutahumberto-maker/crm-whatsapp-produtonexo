#!/usr/bin/env bash
# O banco antigo guardou o atendimento do Clínico vazio (só o id), mas o PDF enviado ficou salvo.
# Este script cria no CRM novo um atendimento apontando para esse PDF. Só acrescenta; backup antes.
set -eu
OLD=/opt/crm-whatsapp; D="$HOME/crm/data"; ST=$(date +%Y%m%d-%H%M)
sudo tar -czf "$HOME/backups/antes-pdf-clinico-$ST.tgz" -C "$HOME/crm" data
sudo rm -f "$D/crm.json" "$D/crm.json.importado"
sudo python3 - "$OLD" "$HOME/crm/uploads" <<'PY' | sudo tee "$D/crm.json" >/dev/null
import json,sys,os,uuid
old,up=sys.argv[1],sys.argv[2]
r=json.load(open(old+'/data/crm.db'))['tables']['clinico_atendimentos'][0]
linhas=[]
for f in sorted(os.listdir(old+'/uploads/clinico')):
    if not os.path.exists(os.path.join(up,'clinico',f)): continue
    linhas.append({'id':str(uuid.uuid4()),'paciente':'Exame enviado em 12/12 (recuperado do CRM antigo)',
      'status':'recebido','arquivo_pdf_url':'/uploads/clinico/'+f,'arquivo_nome':f,
      'observacoes_medico':'O nome do paciente não tinha sido salvo pelo CRM antigo. Abra o PDF e edite o nome.',
      'criado_em':r.get('criado_em'),'atualizado_em':r.get('atualizado_em')})
print(json.dumps({'tables':{'clinico_atendimentos':linhas}}))
PY
sudo docker restart crm >/dev/null; sleep 10
sudo docker logs --since 30s crm 2>&1 | grep -E '\[DB\]' | tail -2
sudo docker exec crm node -e '
const S=require("sql.js"),fs=require("fs");S().then(Q=>{const db=new Q.Database(fs.readFileSync("/data/crm.db"));
console.log("  clinico_atendimentos: "+db.exec("SELECT COUNT(*) FROM clinico_atendimentos")[0].values[0][0]);})'
echo "== PDF-FIM"
