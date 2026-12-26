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
   if(pack.name==='Matter')packId??=pack.id;
   saves.push([pack.name,pack.version,pack.words.map(w=>w.word)]);
   if(dropSave){dropSave=false;res.writeHead(200,{'Content-Type':'application/json'}).end('{');return;}
  }
  if(response.ok && path==='/api/admin/publish'){
   published.push((await response.clone().json()).pack.version);
   if(dropPublish){dropPublish=false;res.writeHead(200,{'Content-Type':'application/json'}).end('{');return;}
  }
  res.writeHead(response.status,Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));return;
 }
 const file={'/':'index.html','/practice/':'practice/index.html','/practice/index.html':'practice/index.html','/favicon.ico':'favicon.ico','/site.webmanifest':'site.webmanifest'}[path];
 if(!file || typeof file!=='string'){res.writeHead(404).end();return;}
 let bytes=readFileSync(join(root,file));
 if(file.endsWith('.html')){
  res.setHeader('Content-Type','text/html;charset=utf-8');
  if(file==='index.html')bytes=bytes.toString().replace('renderSetup();warning();openSharedReview();',
   'window.fixture={current:selectedList,loadVocabulary,outputPack,collectArchive,refreshSetWorkspace,openTermImport,save,autosaveTeacherSet,get ai(){return ai}};renderSetup();warning();openSharedReview();');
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
 const browserContext=await browser.newContext({viewport:{width,height:860},serviceWorkers:'block'});
 const p=await browserContext.newPage();
 p.setDefaultTimeout(9000);
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,360));});
 p.context().on('page',tab=>tab.on('pageerror',e=>errors.push(e.message)));
 await p.context().route('**/*',r=>{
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
  const source=process.env.WORDLAB_REFERENCE_EXPORTS;
  const restoreBytes=source?readFileSync(join(source,name+'.zip')):bytes;
  const original=source?JSON.parse(readFileSync(join(source,name+'.json'),'utf8')):a.pack;
  const p=await profile();
  await p.goto(origin);
  const signed=exerciseFaults && missing;
  const start=requests.length;
  if(signed){
   await p.selectOption('#teacher-login-kind','teacher');
   await p.fill('#teacher-username','secondteacher');
   await p.fill('#teacher-secret','synthetic spelling local only');
   await p.click('#teacher-login');await p.waitForSelector('#teacher-open-publishing');
   await p.route('**/api/teacher/sets/*/audio/*',r=>r.abort(),{times:1});
  }
  await p.evaluate(()=>fixture.openTermImport());
  await p.setInputFiles('#terms-source',{name:name+'.zip',mimeType:'application/zip',buffer:restoreBytes});
  await p.waitForSelector('#terms-save:enabled');
  await p.locator('#terms-include-audio').check();
  await p.click('#terms-save');await p.waitForSelector('#terms-import-panel',{state:'hidden'});
  if(signed){
   await p.waitForFunction(()=>document.querySelector('#setup-status').textContent.includes('sync needs retry'));
   await p.evaluate(()=>fixture.autosaveTeacherSet(fixture.current()));
   assert.ok(requests.slice(start).filter(([m,u])=>m==='PUT' && u.includes('/audio/')).length>=2);
   assert.ok(!requests.slice(start).some(([,u])=>u.endsWith('/retry')));
   assert.equal(await p.evaluate(()=>fixture.current().audioStatus.pending),false);
  }
  const result=await p.evaluate(async()=>({words:await fixture.loadVocabulary(fixture.current()),clips:fixture.current().archiveAudio.length}));
  assert.deepEqual(result.words.map(w=>w.word),Object.keys(rows));
  assert.deepEqual(result.words.map(({word,spelling,vocabulary})=>({word,spelling,vocabulary})),original.words.map(({word,spelling,vocabulary})=>({word,spelling,vocabulary})));
  assert.equal(result.clips,3-Number(missing));
  console.log('Restored',name,result.clips); await p.close();
 }
}
async function previews(){
 const before=log.length;
 await page.click('#ai-qr');
 await page.locator('#ai-qr-result img').evaluate(img=>img.decode());
 assert.equal(await page.inputValue('#ai-student-link'),await page.evaluate(()=>fixture.ai.published));
 for(const button of ['#ai-preview','#workspace-preview-draft']){
  const opened=page.context().waitForEvent('page');
  await page.locator(button).evaluate(b=>b.click());
  const q=await opened;
  q.setDefaultTimeout(6000);
  await q.waitForSelector('#shared-start');
  assert.equal(q.url().includes('draft='),button==='#workspace-preview-draft');
  await q.click('#shared-start');await q.waitForSelector('#practice-screen');
  assert.equal(await q.evaluate(()=>localStorage.getItem('spell.state')),null);
  await q.close();
 }
 assert.equal(log.length,before);
}
async function failUpdate(previous){
 // Abort the second insert inside the real publication transaction.
 db.exec("CREATE TRIGGER interrupt_copy BEFORE INSERT ON pack_audio WHEN (SELECT count(*) FROM pack_audio WHERE pack=NEW.pack AND version=NEW.version)=1 BEGIN SELECT RAISE(ABORT,'test interrupted copy'); END");
 const failure=page.waitForResponse(r=>r.url().endsWith('/api/admin/publish'));
 await page.click('#ai-publish');
 assert.equal((await failure).status(),500);
 await page.waitForSelector('#ai-publish:enabled');
 db.exec('DROP TRIGGER interrupt_copy');
 assert.deepEqual(await clips(),previous);
 assert.equal(published.length,1);
}
async function resume(p,link){
 await p.reload();
 await p.getByText('Continue practice',{exact:true}).waitFor();
 await p.click('#shared-start');await p.waitForSelector('#practice-screen');
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('spell.state')).session);
 assert.equal(saved.log.length,1);
 assert.equal(saved.spellingPrompts.evaporate,record().recordings[2].text);
 assert.equal(p.url(),link);
}
async function student(link){
 const p=await profile(390);
 const routes=[];
 p.on('request',r=>routes.push(new URL(r.url()).pathname));
 await p.goto(origin+'/practice/');
 await p.getByText('Open a practice set',{exact:true}).waitFor();
 await p.goto(origin+'/practice/?preview=1#pack='+packId+'&draft=expired');
 await p.getByText('Preview unavailable',{exact:true}).waitFor();
 await p.goto(link);await p.click('#shared-start');await p.waitForSelector('#practice-screen');
 await p.waitForSelector('#answer-input:enabled');
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.ok(routes.every(url=>!/^\/api\/(teacher|admin)/.test(url)));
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
 if(out)await p.screenshot({path:join(out,'student.png')});
 assert.equal(await p.evaluate(()=>document.activeElement.id),'answer-input');
 await p.fill('#answer-input','test');await p.press('#answer-input','Enter');
 await p.click('#pause-button');await p.waitForSelector('#pause-overlay');
 const beforeEdit=requests.length;
 dropSave=exerciseFaults;
 await edit('evaporate',null,'ee-vap-uh-rate');
 assert.equal(dropSave,false);
 if(exerciseFaults){
  const sent=requests.slice(beforeEdit);
  assert.equal(sent.filter(([m])=>m==='POST').length,1);
  assert.ok(sent.some(([m,url])=>m==='GET' && url==='/api/teacher/sets/'+packId));
 }
 assert.deepEqual(await clips(),initial);
 await student(link);
 if(exerciseFaults){
  await page.waitForSelector('#ai-publish:enabled');
  await previews();
  await page.reload();
  await page.locator('#library-items').getByRole('button',{name:'Matter',exact:true}).click();
  await page.waitForSelector('#ai-publish:enabled');
  assert.equal(await page.innerText('#ai-publish'),'Update student link');
  assert.equal(await page.inputValue('#ai-student-link'),link);
  await page.getByRole('button',{name:'Listen to evaporate',exact:true}).click();
  if(out)await page.screenshot({path:join(out,'teacher.png')});
  await failUpdate(initial);
  dropPublish=true;
 }
 await page.click('#ai-publish');
 await page.waitForFunction(()=>document.querySelector('#ai-publish').hidden);
 if(exerciseFaults){assert.equal(dropPublish,false);await resume(p,link);}
 if(exerciseFaults)assert.deepEqual(published,[4,5]);
 const updated=await clips();
 assert.deepEqual(updated.slice(0,2),initial.slice(0,2));
 assert.notEqual(updated[2],initial[2]);assert.equal(log.length-count,1);
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
 if(exerciseFaults){
  const tab=await page.context().newPage();
  tab.setDefaultTimeout(5000);
  await tab.goto(origin);
  await tab.locator('#library-items').getByRole('button',{name:'Space',exact:true}).click();
  await tab.waitForSelector('#prepare-share-screen');
  // A new metadata write in the second tab makes the original library stale.
  await tab.evaluate(()=>{fixture.current().updatedAt='second-tab';if(!fixture.save())throw Error('save failed');});
  assert.equal(await page.evaluate(()=>fixture.save()),false);
  assert.match(await page.textContent('#storage-warning'),/Another tab/);
  await tab.close();
  // Hold an acknowledged save while signing out of the original account.
  await page.reload();
  await page.locator('#library-items').getByRole('button',{name:'Matter',exact:true}).click();
  await page.waitForSelector('#ai-publish-readiness[data-state=ready]');
  let release,entered;
  const gate=new Promise(r=>release=r),held=new Promise(r=>entered=r);
  await page.route('**/api/teacher/sets',async route=>{
   const response=await route.fetch();entered();await gate;await route.fulfill({response});
  },{times:1});
  await page.evaluate(()=>{window.pending=fixture.autosaveTeacherSet(fixture.current());});
  await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(Error('private save not sent')),4000).unref())]);
  await page.locator('#teacher-logout').evaluate(b=>b.click());
  release();await page.evaluate(()=>window.pending);
  await page.waitForSelector('#teacher-secret');
  assert.equal(await page.evaluate(()=>fixture.current()),null);
  assert.equal(await page.evaluate(()=>fixture.ai.token),'');
  assert.equal(log.length,count+1);
 }
 const evidence={exerciseFaults,prompts:record().recordings.map(({key,skill,text})=>({key,skill,text})),filtered,saves,published,link,initial,updated,log,requests,errors,blocked};
 if(out)writeFileSync(join(out,'journey.json'),JSON.stringify(evidence,null,2));
 console.log('PASS',published,updated,log.length);
} catch(e){
 console.error(requests.slice(-7),errors,blocked,await page?.locator('body').innerText().then(s=>s.slice(-720)));
 throw e;
} finally{await browser.close();server.closeAllConnections();server.close();db.close();}
