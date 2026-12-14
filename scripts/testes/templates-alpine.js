const fs=require('fs'),{JSDOM}=require('jsdom');
const d=new JSDOM(fs.readFileSync(require('path').join(__dirname,'..','..','public','index.html'),'utf8')).window.document;
let bad=0;function walk(root){for(const t of root.querySelectorAll('template')){const k=[...t.content.children];const a=t.getAttribute('x-if')||t.getAttribute('x-for');
 if(k.length!==1){bad++;console.log('PROBLEMA',k.length,a);} else if(/paginaAtual/.test(a))console.log('ok',a);walk(t.content);}}
walk(d);console.log('templates com problema:',bad);
