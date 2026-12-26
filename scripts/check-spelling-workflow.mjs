// Local end-to-end spelling check. Only loopback, no credentials or production bindings.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {VocabularyService} from '../worker/service.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=resolve(process.argv[2]||'.'), out=process.argv[3];
const exerciseFaults=process.argv.includes('--faults');
if(out) mkdirSync(out,{recursive:true});
const db=new DatabaseSync(':memory:');
const storage={async setAlarm(){},sql:{exec(query,...args){
 const stmt=db.prepare(query);
 args=args.map(v=>v instanceof ArrayBuffer?new Uint8Array(v):v);
 if(stmt.columns().length){const rows=stmt.all(...args);return {toArray:()=>rows,rowsWritten:0};}
 return {toArray:()=>[],rowsWritten:Number(stmt.run(...args).changes)};
}},transactionSync(work){
 db.exec('BEGIN');
 try{const result=work();db.exec('COMMIT');return result;}
 catch(error){db.exec('ROLLBACK');throw error;}
}};
let clock=Date.now();
const log=[],filtered=[],blocked=[],errors=[],secret='synthetic-spelling-local-only-owner-secret';
const rejectExternal=async()=>{blocked.push('provider');throw Error('Unexpected external request');};
globalThis.fetch=rejectExternal;
const service=new VocabularyService(storage,{
 ADMIN_AUTH_SECRET:secret,SESSION_SIGNING_SECRET:'local-fixture-signing-secret-only',
 OPENAI_API_KEY:'fixture',OPENAI_ENABLED:'true',AUDIO_ENABLED:'true',AI_ENABLED:'true',ALLOWED_ORIGINS:''
},{now:()=>clock,fetcher:rejectExternal,speechFetcher:async()=>{
 const wav=readFileSync('demo-audio/matter-mixed/words/solid.wav');
 wav.writeUInt16LE(log.length+1,wav.length-2);
 log.push(hash(wav));return wav;
}});
service.connectionFetcher=rejectExternal;
const hash=data=>createHash('sha256').update(data).digest('hex').slice(0,16);
const saves=[],published=[],requests=[];
let origin,packId,dropSave=false,dropPublish=false;
const server=createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,origin),path=url.pathname;
 if(path.startsWith('/api/')){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const body=Buffer.concat(chunks);
  const response=await service.fetch(new Request(url,{method:req.method,headers:req.headers,...(body.length?{body}:{})}));
  requests.push([req.method,path,response.status]);
  if(response.ok && req.method==='POST' && path==='/api/teacher/sets'){
   const {pack}=await response.clone().json();
   if(pack.name==='Matter')packId=pack.id;
   saves.push([pack.name,pack.version,pack.words.map(w=>w.word)]);
   if(dropSave){dropSave=false;res.destroy();return;}
  }
  if(response.ok && path==='/api/admin/publish'){
   published.push((await response.clone().json()).pack.version);
   if(dropPublish){dropPublish=false;res.destroy();return;}
  }
  res.writeHead(response.status,Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));return;
 }
 const file={'/':'index.html','/practice/':'practice/index.html','/practice/index.html':'practice/index.html','/release.json':'release.json','/favicon.ico':'favicon.ico','/site.webmanifest':'site.webmanifest'}[path];
 if(!file || typeof file!=='string'){res.writeHead(404).end();return;}
 let bytes=readFileSync(join(root,file));
 if(file.endsWith('.html')){
  res.setHeader('Content-Type','text/html;charset=utf-8');
  if(file==='index.html')bytes=bytes.toString().replace('renderSetup();warning();openSharedReview();',
   'window.fixture={current:selectedList,loadVocabulary,outputPack,collectArchive,refreshSetWorkspace,openTermImport,get ai(){return ai}};renderSetup();warning();openSharedReview();');
 }
 res.end(bytes);
 }catch(e){errors.push(e.message);res.writeHead(500).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
origin='http://127.0.0.1:'+server.address().port;
service.origins.add(origin);
const browser=await chromium.launch({headless:true});
let page;
async function profile(width=1280){
 const p=await browser.newPage({viewport:{width,height:860},serviceWorkers:'block'});
 p.setDefaultTimeout(9000);
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,360));});
 await p.route('**/*',r=>{
  if(new URL(r.request().url()).origin===origin)return r.continue();
  if(new URL(r.request().url()).hostname==='local.adguard.org')filtered.push('adguard');else blocked.push(r.request().url().split('?')[0]);return r.abort();
 });
 return p;
}
const rows=JSON.parse(readFileSync('tests/fixtures/spelling-workflow.json'));
async function secondTeacher(){
 async function post(path,body,token){
  const r=await service.fetch(new Request(origin+'/api'+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)}));
  const value=await r.json();assert.equal(r.status,200,JSON.stringify(value.error));return value;
 }
 const {invite}=await post('/admin/invitations',{label:'Synthetic teacher'},secret);
 const {token}=await post('/teacher/accept',{invite,username:'secondteacher',name:'Second Teacher',password:'synthetic spelling local only'});
 const pack={kind:'spellingcoach-pack',v:1,id:packId,name:'Matter',version:1,words:[{word:'other',vocabulary:null}]};
 await post('/teacher/sets',{pack,expectedVersion:0,deferAudio:true},token);
 assert.equal(record().pack.words[0].word,'solid');
}
async function create(name,words){
 await page.click('#new-list');await page.fill('#create-list-name',name);
 await page.fill('#create-list-words',words.join('\n'));await page.click('#save-list-draft');
 await page.waitForSelector('#prepare-share-screen');
}
const record=()=>service.accounts.readSet('operator',packId);
async function drain(){
 for(let i=0;i<12;i++){
  clock+=120000;
  await service.accounts.processQueue();
  if(record()?.recordings.every(c=>c.status==='ready'))return;
 }
 throw Error(JSON.stringify(record()?.recordings));
}
async function edit(word,sentence,pronunciation){
 const item=page.locator('.audio-term[data-word="'+word+'"]');
 if(!await item.locator('.audio-sentence-input').isVisible())await item.locator('.audio-edit').click();
 if(sentence)await item.locator('.audio-sentence-input').fill(sentence);
 if(pronunciation)await item.locator('input').last().fill(pronunciation);
 const n=saves.length;
 await item.locator('button[type=submit]').click();
 await page.waitForFunction(()=>!document.querySelector('.spelling-audio-editor button[type=submit]:disabled'));
 assert.ok(saves.length>n,await item.innerText());
 await drain();
}
async function clips(){
 const list=[];
 for(let i=0;i<3;i++){
  const response=await service.fetch(new Request(origin+'/api/packs/'+packId+'/audio/'+published.at(-1)+'/'+i+'-s'));
  assert.equal(response.status,200);
  list.push(hash(Buffer.from(await response.arrayBuffer())));
 }
 return list;
}
async function archives(){
 for(const missing of [false,true]){
  const a=await page.evaluate(async missing=>{
   const list=fixture.current(),pack=fixture.outputPack(list,await fixture.loadVocabulary(list));
   if(missing)pack.words[2].spelling.pronunciation='ee-vap-uh-rate';
   const {blob,manifest}=await fixture.collectArchive([{list,pack}],{terms:true,images:true,audio:true});
   const data=await new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.readAsDataURL(blob);});
   return {pack,manifest,data};
  },missing);
  const bytes=Buffer.from(a.data.split(',')[1],'base64');
  assert.equal(a.manifest.missingAudio.length,+missing);
  const name=missing?'partial':'complete';
  if(out){
   writeFileSync(join(out,name+'.zip'),bytes);
   writeFileSync(join(out,name+'.json'),JSON.stringify(a.pack,null,2));
   writeFileSync(join(out,name+'-manifest.json'),JSON.stringify(a.manifest,null,2));
  }
  const p=await profile();
  await p.goto(origin);await p.evaluate(()=>fixture.openTermImport());
  await p.setInputFiles('#terms-source',{name:name+'.zip',mimeType:'application/zip',buffer:bytes});
  await p.waitForSelector('#terms-save:enabled');
  await p.locator('#terms-include-audio').check();
  await p.click('#terms-save');await p.waitForSelector('#terms-import-panel',{state:'hidden'});
  const result=await p.evaluate(async()=>({words:await fixture.loadVocabulary(fixture.current()),clips:fixture.current().archiveAudio.length}));
  assert.deepEqual(result.words.map(w=>w.word),Object.keys(rows));
  assert.equal(result.clips,3-Number(missing));
  console.log('Restored',name,result.clips); await p.close();
 }
}
async function student(link){
 const start=requests.length;
 const p=await profile(390);
 await p.goto(origin+'/practice/');
 await p.getByText('Open a practice set',{exact:true}).waitFor();
 await p.goto(origin+'/practice/?preview=1#pack='+packId+'&draft=expired');
 await p.getByText('Preview unavailable',{exact:true}).waitFor();
 await p.goto(link);await p.click('#shared-start');await p.waitForSelector('#practice-screen');
 await p.waitForSelector('#answer-input:enabled');
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.ok(requests.slice(start).every(([,url])=>!/^\/api\/(teacher|admin)/.test(url)));
 return p;
}
try{
 page=await profile();
 await page.goto(origin);await page.fill('#teacher-secret',secret);await page.click('#teacher-login');
 await page.waitForSelector('#teacher-open-publishing');
 await create('Space',['Moon']);await page.locator('#workspace-back').evaluate(b=>b.click());
 await create('Matter',Object.keys(rows));await drain();
 await secondTeacher();console.log('Initial words',saves,log.length);
 assert.equal(await page.isDisabled('#ai-publish'),true);
 for(const [word,sentence] of Object.entries(rows))await edit(word,sentence);
 await page.locator('#shared-mode').evaluate(el=>{el.value='spelling';el.dispatchEvent(new Event('change'));});
 await page.click('#ai-publish');
 await page.waitForFunction(()=>!!fixture.ai.published);
 const link=await page.evaluate(()=>fixture.ai.published);
 const initial=await clips(), count=log.length;
 console.log('Published',published,initial,link);
 await archives();
 const p=await student(link);
 await p.fill('#answer-input','test');await p.press('#answer-input','Enter');
 await p.click('#pause-button');await p.waitForSelector('#pause-overlay');
 dropSave=exerciseFaults;
 await edit('evaporate',null,'ee-vap-uh-rate');
 assert.equal(dropSave,false);assert.deepEqual(await clips(),initial);
 await student(link);
 await page.click('#ai-publish');
 await page.waitForFunction(()=>document.querySelector('#ai-publish').hidden);
 const updated=await clips();
 assert.deepEqual(updated.slice(0,2),initial.slice(0,2));
 assert.notEqual(updated[2],initial[2]);assert.equal(log.length-count,1);
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
 const evidence={filtered,saves,published,link,initial,updated,log,requests,errors,blocked};
 if(out)writeFileSync(join(out,'journey.json'),JSON.stringify(evidence,null,2));
 console.log('PASS',published,updated,log.length);
} catch(e){
 console.error(requests.slice(-7),errors,blocked,await page?.locator('body').innerText().then(s=>s.slice(-720)));
 throw e;
} finally{await browser.close();server.closeAllConnections();server.close();db.close();}
