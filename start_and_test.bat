@echo off
cd /d "C:\VetorNexo\Operacao-Marketplace\crm-whatsapp"
start "CRM Server" /B node server/index.js > server_run.log 2>&1
timeout /t 5 >nul
echo "Servidor iniciado. Verificando..."
curl -s http://localhost:3000/api/dashboard/indicadores || echo "Falha na verificação"
