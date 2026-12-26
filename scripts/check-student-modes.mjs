// Local student-mode smoke check. Serves the selected build and synthetic public packs on loopback only.
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {extname,join,resolve,sep} from 'node:path';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=resolve(process.argv[2]||'.');
const fixturePath=join(root,'tests','fixtures','vocabulary-pack.json');
const fixture=JSON.parse(readFileSync(fixturePath,'utf8'));
const approvedWords=fixture.words.map(row=>({...row,vocabulary:row.vocabulary?{...row.vocabulary,status:'approved'}:null}));
const packs=new Map([
 ['stage-b-student-vocabulary',{pack:{...fixture,id:'stage-b-student-vocabulary',name:'Stage B synthetic vocabulary',words:approvedWords},practice:{mode:'vocabulary',allowHints:true}}],
 ['stage-b-student-mixed',{pack:{...fixture,id:'stage-b-student-mixed',name:'Stage B synthetic mixed',words:approvedWords},practice:{mode:'mixed',allowHints:true}}]
]);
const blocked=[],filtered=[],errors=[],requests=[];
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.ico':'image/x-icon','.webmanifest':'application/manifest+json'};
let origin;
const server=createServer((req,res)=>{
 try{
  const url=new URL(req.url,origin);
  if(url.pathname.startsWith('/api/')){
   requests.push([req.method,url.pathname]);
   const match=url.pathname.match(/^\/api\/packs\/([^/]+)$/);
   if(req.method==='GET'&&match){
    const assignment=packs.get(decodeURIComponent(match[1]));
    if(!assignment){res.writeHead(404,{'Content-Type':'application/json'}).end(JSON.stringify({error:{message:'Assignment not found.'}}));return;}
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({...assignment,visibility:'public',audio:[]}));return;
   }
   res.writeHead(404,{'Content-Type':'application/json'}).end(JSON.stringify({error:{message:'Unexpected local API request.'}}));return;
  }
  const path=url.pathname==='/'?'/index.html':url.pathname;
  let file=resolve(root,'.'+decodeURIComponent(path));
  if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403).end();return;}
  const info=statSync(file,{throwIfNoEntry:false});
  if(info?.isDirectory())file=join(file,'index.html');
  if(!statSync(file,{throwIfNoEntry:false})?.isFile()){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'}).end(readFileSync(file));
 }catch(error){errors.push(error.message);res.writeHead(500).end();}
});
await new Promise(resolveListen=>server.listen(0,'127.0.0.1',resolveListen));
origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true});
const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
await context.addInitScript(()=>{
 window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;this.rate=1;}};
 Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{cancel(){},getVoices(){return[];},speak(utterance){queueMicrotask(()=>{utterance.onstart?.();utterance.onend?.();});},addEventListener(){},removeEventListener(){}}});
});
await context.route('**/*',route=>{
 if(new URL(route.request().url()).origin===origin)return route.continue();
 if(new URL(route.request().url()).hostname==='local.adguard.org')filtered.push('local.adguard.org');
 else blocked.push(route.request().url().split('?')[0]);
 return route.abort();
});
const page=await context.newPage();
page.setDefaultTimeout(9000);
page.on('pageerror',error=>errors.push(error.message));
async function studentEntry(){
 await page.goto(origin+'/practice/');
 try{await page.waitForSelector('#shared-ready:not([hidden])');}catch{throw Error('Student entry did not render. '+JSON.stringify(errors));}
 assert.equal((await page.locator('#shared-title').innerText()).trim(),'Open a practice set','student entry should show its open-set prompt');
}
async function assignment(mode){
 const id='stage-b-student-'+mode, before=requests.length;
 await studentEntry();
 await page.goto(origin+'/practice/#pack='+id);
 try{await page.getByRole('button',{name:'Start practice'}).waitFor();}catch{throw Error('Assignment did not become ready '+JSON.stringify({title:await page.locator('#shared-title').innerText(),instruction:await page.locator('#shared-instruction').innerText(),status:await page.locator('#shared-ready-status').innerText(),requests,errors}));}
 assert.ok(requests.slice(before).some(([method,path])=>method==='GET'&&path==='/api/packs/'+id),mode+' assignment was not fetched');
 assert.ok((await page.locator('#shared-instruction').innerText()).trim(),mode+' assignment should show student instructions');
 assert.equal(await page.locator('#shared-study').isVisible(),true,mode+' assignment should offer flashcards');
 await page.click('#shared-study');
 await page.waitForSelector('#study-screen:not([hidden])');
 assert.equal(await page.locator('#study-back').isVisible(),false,'flashcard answer should start hidden');
 await page.click('#study-reveal');
 await page.waitForFunction(()=>!document.querySelector('#study-back').hidden);
 assert.ok((await page.locator('#study-back').innerText()).trim(),'flashcard reveal should show answer content');
 await page.click('#study-exit');
 await page.getByRole('button',{name:'Start practice'}).waitFor();
 await page.click('#shared-start');
 await page.waitForSelector('#learning-screen:not([hidden])');
 await page.locator('#learning-submit').waitFor();
 const choices=page.locator('#learning-choices input');
 if(await choices.count())await choices.first().check();
 else await page.fill('#learning-input','synthetic answer');
 await page.click('#learning-submit');
 await page.waitForFunction(()=>{
  const next=document.querySelector('#learning-next');
  const correction=document.querySelector('#learning-correction');
  return !next.hidden || !correction.hidden;
 });
 console.log(mode+': student entry, assignment fetch, flashcard reveal, practice start, answer submit passed');
}
try{
 for(const mode of ['vocabulary','mixed'])await assignment(mode);
 const before=requests.length;
 await studentEntry();
 await page.goto(origin+'/practice/#pack=stage-b-student-missing');
 await page.getByText('This set could not open',{exact:true}).waitFor();
 assert.ok(requests.slice(before).some(([method,path])=>method==='GET'&&path==='/api/packs/stage-b-student-missing'),'missing public assignment was not requested');
 assert.equal(await page.locator('#shared-start').isHidden(),true,'missing assignment must not start practice');
 console.log('missing public assignment: clear unavailable state and no start action passed');
 assert.deepEqual(blocked,[],'browser attempted a non-loopback request outside the known AdGuard probe');
 assert.deepEqual(errors,[],'browser or local server reported an error');
 console.log('network: all non-browser-probe requests stayed on loopback; blocked AdGuard probes='+filtered.length);
}finally{
 await browser.close();
 await new Promise(resolveClose=>server.close(resolveClose));
}
