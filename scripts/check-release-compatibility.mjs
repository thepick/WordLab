// Run from the candidate checkout with a trusted, unchanged export of the previous release.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve,join} from 'node:path';
import {rehearsal,manifest,hash,baseline} from './rehearsal-store.mjs';

const previous=process.env.WORDLAB_PREVIOUS,output=process.argv[2];
assert(previous&&output,'Set WORDLAB_PREVIOUS to the previous export and supply a results directory');
const builds={old:manifest(previous,true),new:manifest('.')};
mkdirSync(output,{recursive:true});
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
let code='old',worker='old',loseReply=false;
const errors=[],blocked=[],matrix=[],screens=[],observations={};
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,origin),path=url.pathname;
  if(path.startsWith('/api/')){
   const chunks=[];for await(const c of req)chunks.push(c);
   const body=Buffer.concat(chunks);
   const response=await f.handle(new Request(url,{method:req.method,headers:req.headers,...(body.length?{body}:{})}));
   if(loseReply&&req.method==='POST'&&path==='/api/teacher/sets'&&response.ok){
    loseReply=false;res.writeHead(200,{'Content-Type':'application/json'}).end('{');return;
   }
   res.writeHead(response.status,Object.fromEntries(response.headers));
   res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  res.writeHead(404).end();
 }catch(e){errors.push(e.message);res.writeHead(500).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const f=rehearsal(previous,origin);
globalThis.fetch=async()=>{throw Error('No external fetch allowed');};
const id='matter-release',link=origin+'/practice/#pack='+id;
const browser=await chromium.launch({headless:true});
async function page(width){
 const context=await browser.newContext({viewport:{width,height:880},serviceWorkers:'block'});
 await context.route('**/*',r=>{
  const url=new URL(r.request().url());
  if(url.origin===origin){
   if(url.pathname.startsWith('/api/'))return r.continue();
   // Serve the unmodified local bytes directly. System web filters may inject extra scripts over HTTP.
   const file=new Map([['/','index.html'],['/practice/','practice/index.html'],['/favicon.ico','favicon.ico'],['/site.webmanifest','site.webmanifest'],['/release.json','release.json']]).get(url.pathname);
   if(!file)return r.fulfill({status:404,body:''});
   return r.fulfill({body:readFileSync(resolve(code==='old'?previous:'.',file)),contentType:file.endsWith('html')?'text/html; charset=utf-8':'application/octet-stream'});
  }
  blocked.push(url.hostname);
  return r.abort();
 });
 const p=await context.newPage();p.setDefaultTimeout(10000);
 p.on('pageerror',e=>errors.push(e.message));
 return p;
}
const teacher=await page(1280),student=await page(390);
async function snap(p,name){
 await p.screenshot({path:join(output,name+'.png')});screens.push(name);
}
async function serve(next){
 worker=next;await f.use(next);
}
async function visit(p,url,file){
 const response=p.url()===url?await p.reload():await p.goto(url);
 assert.equal(hash(await response.body()),builds[code].assets[file]);
}
const record=()=>f.service.accounts.readSet('operator',id);
async function drain(){
 for(let i=0;i<50;i++){
  if(!f.db.prepare('SELECT 1 FROM teacher_audio_queue WHERE due IS NOT NULL').get())break;
  f.advance(80000);await f.service.accounts.processQueue();
 }
 assert(record().recordings.every(row=>row.status==='ready'));
}
async function openSet(){
 await teacher.locator('#library-items').getByRole('button',{name:'Matter',exact:true}).click();
 await teacher.waitForSelector('#prepare-share-screen');
 await teacher.waitForSelector('#pictures-generate-main:not([hidden])',{state:'attached'});
}
async function startEdit(text){
 const item=teacher.locator('.audio-term[data-word="evaporate"]');
 if(!await item.locator('.audio-edit').isVisible()&&!await item.locator('.audio-sentence-input').isVisible())await teacher.click('#workspace-nav-audio');
 if(!await item.locator('.audio-sentence-input').isVisible())await item.locator('.audio-edit').click();
 const input=item.locator('input').last();if(text!==undefined)await input.fill(text);
 return {input,button:item.locator('button[type=submit]')};
}
async function submitEdit(edit,text,lost=false){
 const start=f.responses.length,prior=record().pack.version;
 const saved=teacher.waitForResponse(r=>r.url().endsWith('/api/teacher/sets')&&r.request().method()==='POST');
 const recovered=lost?teacher.waitForResponse(r=>r.url().endsWith('/api/teacher/sets/'+id)&&r.request().method()==='GET'):null;
 loseReply=lost;
 await edit.button.click();assert((await saved).ok());if(recovered)assert((await recovered).ok());
 await teacher.waitForFunction(()=>!document.querySelector('.spelling-audio-editor button[type=submit]:disabled'));
 assert.equal(loseReply,false);assert.equal(record().pack.version,prior+1);
 assert.equal(record().pack.words[2].spelling.pronunciation,text);
 assert.equal(f.responses.slice(start).filter(r=>r.method==='POST'&&r.path==='/api/teacher/sets').length,1);
 await drain();
}
async function session(){
 return student.evaluate(()=>JSON.parse(localStorage.getItem('spell.state')).session);
}
async function practice(first=false){
 const start=f.responses.length;
 await visit(student,link,'practice/index.html');
 if(!first)await student.getByText('Continue practice',{exact:true}).waitFor();
 await student.click('#shared-start');await student.waitForSelector('#answer-input:enabled');
 assert.equal(student.url(),link);await student.waitForFunction(()=>document.activeElement.id==='answer-input');assert(await student.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const s=await session();
 if(!first){
  assert.deepEqual(s.log,observations.partialLog);assert.equal(s.current,observations.current);
 }
 assert(f.responses.slice(start).some(r=>r.path==='/api/packs/'+id&&r.status===200));
 return s;
}
async function publicSnapshot(){
 const {data,status}=await f.api('GET','/packs/'+id);assert.equal(status,200);
 const clips=[];
 for(let i=0;i<3;i++){
  const r=await f.handle(new Request(origin+'/api/packs/'+id+'/audio/'+data.pack.version+'/'+i+'-s'));
  assert.equal(r.status,200);clips.push(hash(Buffer.from(await r.arrayBuffer())));
 }
 return {pack:data.pack,clips};
}
async function checkPair(label){
 await visit(teacher,origin,'index.html');
 if(label==='previous'){
  await teacher.fill('#teacher-secret',f.secret);await teacher.check('#teacher-remember');await teacher.click('#teacher-login');
 }
 await openSet();
 const disabled=code==='new'&&worker==='old';
 if(disabled){
  await teacher.locator('#pictures-status').filter({hasText:/Refresh picture status/}).waitFor({state:'attached'});
  assert(await teacher.isDisabled('#pictures-generate-main'));
  const vocabulary=teacher.locator('#workspace-vocabulary');
  if(!await vocabulary.evaluate(e=>e.open))await teacher.click('#workspace-vocabulary-toggle');
  await teacher.click('#pictures-panel > summary');
  const warning=teacher.locator('#pictures-status');
  await warning.waitFor({state:'visible'});
  await warning.evaluate(e=>e.scrollIntoView({block:'center'}));
  const inline=teacher.locator('[data-picture-review-word="solid"]');
  await inline.getByText(/Refresh picture status/).waitFor();
  assert(await inline.getByRole('button',{name:'Generate this picture'}).isDisabled());
  await snap(teacher,'compatibility-warning');
  // A submit already in transit during the switch must be refused by the old parser.
  const late=await f.api('POST','/teacher/pictures/jobs',{setId:id,expectedVersion:record().pack.version,missingOnly:true},'stale-queued');
  assert.equal(late.status,400);assert.equal(f.db.prepare('SELECT count(*) n FROM picture_jobs').get().n,0);
  observations.latePictureSubmit=late.status;
 }else await teacher.waitForSelector('#pictures-generate-main:enabled',{state:'attached'});
 const s=await practice(label==='previous');
 matrix.push({label,page:code,worker,teacherRevision:record().pack.version,progress:s.log.length,sessionVersion:s.v,publicVersion:(await publicSnapshot()).pack.version,pictureGeneration:disabled?'blocked':'available'});
 console.log(label,code,worker,'private version',record().pack.version);
}
try{
 await serve('old');
 const rows=JSON.parse(readFileSync('tests/fixtures/spelling-workflow.json'));
 const pack={kind:'spellingcoach-pack',v:2,id,name:'Matter',version:1,words:Object.entries(rows).map(([word,sentence])=>({
  word,spelling:{sentence,pronunciation:''},
  vocabulary:{contentType:'definition',senseId:'intended',partOfSpeech:word==='evaporate'?'verb':'noun',definition:({solid:'Matter with a fixed shape.',liquid:'Matter that flows and takes the shape of its container.',evaporate:'To change from a liquid into a gas.'})[word],examples:[],clozeQuestions:[],meaningDistractors:[],acceptedSpellings:[],readingLevel:5,status:'approved'}
 }))};
 const initial=await f.api('POST','/teacher/sets',{pack,expectedVersion:0});
 assert.equal(initial.status,200,JSON.stringify(initial.data.error));
 await drain();
 const publish=()=>f.api('POST','/admin/publish',{pack:record().pack,mode:'spelling',visibility:'public'});
 const publication=await publish();assert.equal(publication.status,200,JSON.stringify(publication.data.error));
 const original=await publicSnapshot();
 const schema=f.schema();
 const job=await f.api('POST','/generate',{words:['textile']},'old-queued');
 assert.equal(job.status,201);
 const jobPath='/jobs/'+job.data.id;
 await checkPair('previous');
 await student.fill('#answer-input','test');await student.press('#answer-input','Enter');
 await student.click('#pause-button');await student.waitForSelector('#pause-overlay[open]');
 const paused=await session();assert.equal(paused.log.length,1);
 observations.partialLog=paused.log;observations.current=paused.current;
 const oldDraft='ee-vap-uh-rate',newDraft='ih-vap-uh-rate';
 const edit=await startEdit(oldDraft);
 const before=teacher.url(),scroll=await teacher.evaluate(()=>scrollY);
 const localVersion=await student.evaluate(()=>JSON.parse(localStorage.getItem('spell.state')).v);
 await serve('new');code='new';
 assert.equal(await edit.input.inputValue(),oldDraft);
 assert(await edit.input.evaluate(e=>document.activeElement===e));
 assert.equal(await teacher.evaluate(()=>scrollY),scroll);assert.equal(before,teacher.url());
 await snap(teacher,'previous-tab-draft');
 await submitEdit(edit,oldDraft);
 observations.oldTabSave=record().pack.version;
 assert.deepEqual(await publicSnapshot(),original);
 const completed=await f.api('POST',jobPath+'/step');
 assert.equal(completed.data.status,'complete');assert.equal(f.calls.text,1);
 code='old';await checkPair('old-pages-after-update');
 code='new';await checkPair('candidate');
 await snap(student,'resumed-student');
 await submitEdit(await startEdit(newDraft),newDraft,true);
 observations.lostSaveReply=record().pack.version;
 await teacher.waitForFunction(()=>document.querySelector('.audio-term[data-word="evaporate"]').textContent.includes('Ready'));
 await snap(teacher,'candidate-teacher');
 const retained=structuredClone(record());
 f.db.exec("CREATE TRIGGER fail_copy BEFORE INSERT ON pack_audio WHEN (SELECT count(*) FROM pack_audio WHERE pack=NEW.pack AND version=NEW.version)=1 BEGIN SELECT RAISE(ABORT,'interrupt publication'); END");
 const failure=await publish();f.db.exec('DROP TRIGGER fail_copy');
 assert.equal(failure.status,500);assert.deepEqual(await publicSnapshot(),original);
 assert.equal(f.db.prepare('SELECT count(*) n FROM pack_audio WHERE pack=? AND version=?').get(id,retained.pack.version).n,0);
 observations.failedPublish=failure.status;
 const newJob=await f.api('POST','/generate',{words:['fabric'],target:id},'new-queued');
 assert.equal(newJob.status,201);
 await serve('old');
 await checkPair('candidate-pages-after-revert');
 assert.deepEqual(record(),retained);
 assert.equal((await f.api('POST',jobPath+'/step')).data.status,'complete');
 assert.equal(f.calls.text,1);
 const resumed=await f.api('POST','/jobs/'+newJob.data.id+'/step');
 assert.equal(resumed.data.status,'complete');assert.equal(f.calls.text,2);
 code='old';await checkPair('full-code-revert');
 assert.deepEqual(record(),retained);assert.deepEqual(await publicSnapshot(),original);
 const rollbackEdit=await startEdit();
 assert.equal(await rollbackEdit.input.inputValue(),newDraft);
 await snap(teacher,'reverted-teacher');
 assert.equal((await session()).log.length,1);
 assert.deepEqual(f.schema(),schema);
 const successful=await publish();assert.equal(successful.status,200);
 const current=await publicSnapshot();assert.equal(current.pack.version,retained.pack.version);
 assert.deepEqual(current.clips.slice(0,2),original.clips.slice(0,2));assert.notEqual(current.clips[2],original.clips[2]);
 await serve('new');assert.deepEqual(await publicSnapshot(),current);assert.deepEqual(record(),retained);
 assert.equal(f.calls.pictures,0);assert.equal(f.responses.filter(row=>row.method==='POST'&&row.path==='/api/teacher/pictures/jobs').length,1);
 assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(f.blocked,[]);
 const storage={localVersion,sessionVersion:paused.v,packVersion:retained.pack.v,privateFields:Object.keys(retained),tables:schema.map(row=>row.name),schemaHash:hash(JSON.stringify(schema))};
 writeFileSync(join(output,'rehearsal.json'),JSON.stringify({baseline,builds,matrix,storage,observations,original,current,calls:f.calls,errors,blocked,screens,responses:f.responses},null,2));
 console.log('PASS',f.calls);
}catch(error){
 await snap(teacher,'failure-teacher');await snap(student,'failure-student');
 console.error('Last responses',f.responses.slice(-4),errors,blocked);
 throw error;
}finally{
 await browser.close();await new Promise(r=>server.close(r));f.db.close();
}
