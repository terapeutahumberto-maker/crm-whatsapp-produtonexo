@echo off
cd /d "C:\VetorNexo\Operacao-Marketplace\crm-whatsapp"
start "" node server/index.js
timeout /t 5 >nul
