// Teste de ponta a ponta: servidor local real + página real no jsdom (Alpine de verdade), sem senha digitada no navegador
const fs=require('fs'),{JSDOM,VirtualConsole}=require('jsdom');
const R=require('path').join(__dirname,'..','..','public')+'/', B=process.env.B||'http://127.0.0.1:3919';
(async()=>{
 const lr=await fetch(B+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'humberto',senha:process.env.SENHA})});
 const cookie=(lr.headers.get('set-cookie')||'').split(';')[0]; if(!cookie) {console.log('login falhou');process.exit(1);}
 const H=async p=>(await fetch(B+p,{headers:{cookie}})).json();
 let html=fs.readFileSync(R+'index.html','utf8').replace(/<script[^>]*src="[^"]*"[^>]*><\/script>/g,'');
 const stub=`<script>window.tailwind={config:{}};window.io=()=>({on(){},emit(){},off(){},disconnect(){}});</script><script>${fs.readFileSync(R+'vendor/lucide.min.js','utf8')}</script>`;
 html=html.replace('<head>',()=>'<head>'+stub).replace('</body>',()=>`<script>${fs.readFileSync(R+'js/app.js','utf8')}</script><script>${fs.readFileSync(R+'vendor/alpine.min.js','utf8')}</script></body>`);
 const errs=[];const vc=new VirtualConsole();vc.on('jsdomError',e=>errs.push(String(e.detail&&e.detail.message||e.message).slice(0,200)));vc.on('error',(...a)=>errs.push('console.error '+a.map(String).join(' ').slice(0,200)));vc.on('warn',(...a)=>errs.push('warn '+a.map(String).join(' ').slice(0,200)));
 const dom=new JSDOM(html,{runScripts:'dangerously',url:B+'/',virtualConsole:vc,pretendToBeVisual:true,beforeParse(w){
   w.fetch=(u,o={})=>fetch(String(u).startsWith('http')?u:B+u,{...o,headers:{...(o.headers||{}),cookie}});w.alert=m=>errs.push('alert '+m);w.confirm=()=>true;
   w.localStorage.setItem('crm_etapa','dashboard');}});
 const w=dom.window,d=w.document,sleep=t=>new Promise(r=>setTimeout(r,t));
 await sleep(2500);
 const app=w.Alpine.$data(d.body);
 const vis=el=>{for(let e=el;e&&e!==d.body;e=e.parentElement){if(e.style&&e.style.display==='none')return false;}return true;};
 const txt=()=>[...d.querySelectorAll('h2,h3')].filter(vis).map(e=>e.textContent.trim()).filter(Boolean);
 console.log('logado:',app.logado,'| etapa:',app.etapa,'| login visível:',vis(d.querySelector('[x-show="logado === false"]')));
 const paginas={dashboard:'Contatos',inbox:'',contatos:'',kanban:'Funil Kanban',agenda:'Agenda de Consultas',financeiro:'',catalogo:'',automacao:'',whatsapp:'',clinico:''};
 let falhas=0;
 for(const p of Object.keys(paginas)){
   const e0=errs.length; app.ir(p); await sleep(700);
   const main=d.querySelector('main .overflow-y-auto'); const n=main.querySelectorAll('*').length;
   const botoes=[...main.querySelectorAll('button')].filter(vis).map(b=>b.textContent.trim().replace(/\s+/g,' ')).filter(Boolean);
   const ok=n>15 && errs.length===e0; if(!ok)falhas++;
   console.log((ok?'OK   ':'FALHA')+' '+p.padEnd(10)+' elementos:'+String(n).padStart(4)+' | títulos: '+txt().slice(0,3).join(' / ')+' | botões: '+botoes.slice(0,6).join(', ')+(errs.length>e0?'\n      erros: '+errs.slice(e0).join(' || '):''));
 }
 // botões que abrem janelas de cadastro
 const testes=[['contatos','abrirModalContato()','modalContatoAberto'],['kanban','abrirModalCard()','modalCardAberto'],['agenda','abrirModalAgenda()','modalAgendaAberto'],['financeiro','abrirModalFinanceiro()','modalFinanceiroAberto'],['catalogo','abrirModalCatalogo()','modalCatalogoAberto'],['automacao','abrirModalAutomacao()','modalAutomacaoAberto'],['clinico','abrirModalAtendimento()','modalAtendimentoAberto']];
 for(const [p,rot,flag] of testes){
   app.ir(p); await sleep(400);
   const b=[...d.querySelectorAll('main button')].find(x=>vis(x)&&x.getAttribute('@click')===rot);
   if(!b){console.log('FALHA botão não achado: '+p+' "'+rot+'"');falhas++;continue;}
   b.click(); await sleep(300);
   const m=d.querySelector(`[x-show="${flag}"]`); const ok=app[flag]===true && m && vis(m); if(!ok)falhas++;
   console.log((ok?'OK   ':'FALHA')+' botão "'+b.textContent.trim()+'" em '+p+' abre a janela');
   app[flag]=false;
 }
 // clínico: botão de novo atendimento
 app.ir('clinico'); await sleep(400);
 const cb=[...d.querySelectorAll('main button')].filter(vis).map(x=>x.textContent.trim()); console.log('botões do clínico:',cb.slice(0,8).join(' | '));
 // dados reais
 const ag=await H('/api/agenda/'), cv=await H('/api/messages/');
 app.ir('agenda'); await sleep(600); const cards=d.querySelectorAll('main .overflow-y-auto h3, main .overflow-y-auto p').length;
 console.log('agenda na API:',Array.isArray(ag)?ag.length:ag,'| conversas na API:',Array.isArray(cv)?cv.length:cv,'| consultas no app:',app.consultas.length);
 console.log('erros no total:',errs.length?errs.join('\n  '):'nenhum'); console.log('RESULTADO: '+(falhas?falhas+' falha(s)':'tudo ok'));
 process.exit(0);
})();
