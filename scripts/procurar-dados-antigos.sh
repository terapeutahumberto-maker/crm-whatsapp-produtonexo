#!/usr/bin/env bash
# Procura dados antigos do CRM na VPS (só LÊ, não apaga nem muda nada).
# Mostra só contagens e nomes de campos, nunca o conteúdo (nomes, telefones etc.).
# Uso (na VPS):  bash procurar-dados-antigos.sh
set -u
echo "== Programas: docker e pm2"
sudo docker ps -a --format '{{.Names}} {{.Image}} {{.Status}}' 2>/dev/null | grep -iv caddy | head -20
command -v pm2 >/dev/null && pm2 jlist 2>/dev/null | python3 -c 'import json,sys
try:
  for p in json.load(sys.stdin): print("pm2:",p.get("name"),p.get("pm2_env",{}).get("pm_cwd"),p.get("pm2_env",{}).get("status"))
except Exception: pass'

echo "== Pastas com outro CRM (server/db.js)"
find "$HOME" /opt /srv /root -path '*/node_modules' -prune -o -path '*/server/db.js' -print 2>/dev/null | head -20

echo "== Arquivos de banco encontrados"
find "$HOME" /opt /srv /root /var/lib/docker/volumes -path '*/node_modules' -prune -o \
  \( -name 'crm.json*' -o -name 'crm.db' -o -name '*.sqlite' \) -print 2>/dev/null | grep -v '/proc/' | head -40 | while read -r f; do
  echo "$(stat -c '%y %s' "$f" 2>/dev/null | cut -c1-16,36-) $f"
done

analisa_json() {
python3 - "$1" <<'PY'
import json,sys
f=sys.argv[1]
try:
  d=json.load(open(f,encoding='utf-8'))
except Exception as e:
  print("   (não li:",type(e).__name__,")"); sys.exit()
t=(d or {}).get('tables',{}) if isinstance(d,dict) else {}
vazio={'id','criado_em','atualizado_em','created_at','updated_at'}
for nome,linhas in sorted(t.items()):
  if not isinstance(linhas,list): continue
  com=[l for l in linhas if isinstance(l,dict) and any(k not in vazio and v not in (None,'') for k,v in l.items())]
  campos=sorted({k for l in com for k in l})[:12]
  print(f"   {nome}: {len(linhas)} linhas, {len(com)} com dados; campos: {','.join(campos)}")
PY
}

echo "== Conteúdo dos crm.json (só contagens)"
find "$HOME" /opt /srv /root -path '*/node_modules' -prune -o -name 'crm.json' -print 2>/dev/null | head -10 | while read -r f; do
  echo " $f"; analisa_json "$f"
done

echo "== Backups"
ls -la "$HOME/backups" 2>/dev/null | tail -15
T=$(mktemp -d)
for b in $(ls -tr "$HOME"/backups/crm-*.tgz 2>/dev/null | head -1); do
  echo " mais antigo: $b"
  tar -tzf "$b" 2>/dev/null | head -20
  tar -xzf "$b" -C "$T" 2>/dev/null
  [ -f "$T/data/crm.json" ] && { echo "  crm.json dentro do backup:"; analisa_json "$T/data/crm.json"; }
done
rm -rf "$T"

echo "== Banco atual do CRM (contagem por tabela)"
sudo docker exec crm node -e '
const initSqlJs=require("sql.js");const fs=require("fs");
initSqlJs().then(S=>{const db=new S.Database(fs.readFileSync(process.env.DB_PATH||"/data/crm.db"));
const t=db.exec("SELECT name FROM sqlite_master WHERE type=\"table\" ORDER BY name")[0];
for(const [n] of (t?t.values:[])){const c=db.exec("SELECT COUNT(*) FROM "+n)[0].values[0][0];console.log("  "+n+": "+c);}})' 2>&1 | head -30
ls -la "$HOME/crm/data" 2>/dev/null
echo "== FIM"
