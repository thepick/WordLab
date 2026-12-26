import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {createHash}=require('node:crypto');
const {deflateSync}=require('node:zlib');
const Imports=require('../src/imports.js');
const Vocabulary=require('../src/vocabulary.js');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const output=process.env.WORDLAB_CHECK_OUTPUT||fs.mkdtempSync(path.join(os.tmpdir(),'wordlab-pictures-'));
fs.mkdirSync(output,{recursive:true});

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {VocabularyService}=await import(pathToFileURL(path.join(root,'worker/service.mjs')));

const db=new DatabaseSync(':memory:');
const storage={async setAlarm(){},sql:{exec(query,...args){
 const statement=db.prepare(query);args=args.map(value=>value instanceof ArrayBuffer?new Uint8Array(value):value);
 const rows=statement.columns().length?statement.all(...args):[];
 if(!statement.columns().length)statement.run(...args);return{toArray:()=>rows};
}},transactionSync(work){db.exec('BEGIN');try{const result=work();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}};
const secret='synthetic-local-browser-test-owner-secret';
const objects=new Map();
const bucket={put:async(k,v)=>objects.set(k,new Uint8Array(v)),get:async k=>objects.has(k)?{body:new Blob([objects.get(k)]).stream(),size:objects.get(k).length}:null,delete:async k=>objects.delete(k)};
const service=new VocabularyService(storage,{ADMIN_AUTH_SECRET:secret,SESSION_SIGNING_SECRET:'synthetic-local-browser-test-signing-secret',OPENAI_API_KEY:'fixture',OPENROUTER_API_KEY:'synthetic-router-key',WORDLAB_IMAGES:bucket,OPENAI_ENABLED:'true',AI_ENABLED:'true',AUDIO_ENABLED:'false',ALLOWED_ORIGINS:''});
let providerCalls=0;
service.connectionFetcher=async()=>{throw Error('Unexpected external provider request in synthetic check');};
let origin;
const server=http.createServer(async(req,res)=>{
 try {
  if(req.url.startsWith('/api/')) {
   const chunks=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks);
   const response=await service.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(body.length?{body,duplex:'half'}:{})}));
   if(response.status>=400 && response.status!==404)console.error('HTTP',req.url,response.status);
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  const url=new URL(req.url,origin);
  if(!['/','/index.html','/release.json','/favicon.ico','/site.webmanifest'].includes(url.pathname)){res.writeHead(404);res.end();return;}
  const file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
  if(!file.startsWith(root))throw Error('Invalid test path');
  res.setHeader('Content-Type',file.endsWith('.html')?'text/html':file.endsWith('.json')?'application/json':'application/octet-stream');
  res.end(fs.readFileSync(file));
 }catch(e){res.writeHead(500);res.end('Local browser test error');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;service.origins.add(origin);

const makePng=(pixels)=>{const chunk=(type,data)=>{const bytes=Buffer.concat([Buffer.from(type),data]),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(Imports.crc32(bytes));return Buffer.concat([size,bytes,crc]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(2,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from(pixels))),chunk('IEND',Buffer.alloc(0))]);};
const png=makePng([0,20,100,200,255,50,140,220,255]),orange=makePng([0,245,90,20,255,245,90,20,255]),green=makePng([0,20,180,70,255,20,180,70,255]);
const hash=createHash('sha256').update(png).digest('hex');
const call=async(method,path,body)=>{const response=await fetch(origin+'/api'+path,{method,headers:{Authorization:'Bearer '+secret,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
const pack=Vocabulary.validatePack({kind:'spellingcoach-pack',v:2,id:'picture-browser-pilot',version:1,name:'Synthetic picture pilot',words:['microscope','cooperation'].map((word,i)=>({id:'entry-'+i,word,vocabulary:{contentType:'definition',senseId:'intended',partOfSpeech:'noun',definition:i?'Working together toward a shared goal.':'An instrument used to see very small objects.',examples:[],clozeQuestions:[],meaningDistractors:[],acceptedSpellings:[],readingLevel:5,status:'approved'}}))});
pack.media={display:'practice',tests:false};await call('POST','/teacher/sets',{pack,expectedVersion:0,deferAudio:true});
const prepared=service.accounts.readSet('operator',pack.id);
for(const clip of prepared.recordings){Object.assign(clip,{status:'ready',provider:'openrouter',voice:'en_paul_neutral',cacheKey:JSON.stringify([clip.skill,clip.text,'openrouter','mistralai/voxtral-mini-tts-2603','en_paul_neutral'])});service.sql.exec('INSERT INTO teacher_audio VALUES (?, ?, ?)', 'operator',clip.cacheKey,new Uint8Array([1,2,3]));}
service.accounts.writeSet('operator',prepared);
const audioBefore=structuredClone(prepared.recordings);
let artwork=png,hold=false,releaseRender,releaseReview,renderStarted,reviewStarted,renderWaiting,reviewWaiting;
function arm(bytes){artwork=bytes;hold=true;renderWaiting=new Promise(r=>renderStarted=r);reviewWaiting=new Promise(r=>reviewStarted=r);}
service.pictureGenerator=async({entry,onStage})=>{providerCalls++;const bytes=artwork,id=createHash('sha256').update(bytes).digest('hex');await onStage('planning');await onStage('rendering');if(hold){renderStarted();await new Promise(r=>releaseRender=r);}await onStage('reviewing');if(hold){reviewStarted();await new Promise(r=>releaseReview=r);}return{status:'candidate',bytes,image:{id,hash:id,type:'image/png',width:2,height:1,size:bytes.length,alt:'Synthetic illustration for '+entry.word},plan:{intended_sense:entry.definition,scene_description:'A synthetic classroom scene.',study_only:false},review:{passed:true}};};
// Seed existing approved pictures through the real service, then test their complete replacement journey in the UI.
const initial=await call('POST','/teacher/pictures/jobs',{setId:pack.id,expectedVersion:1});await service.pictures.process();await service.pictures.process();
for(const word of ['microscope','cooperation'])await call('POST','/teacher/pictures/jobs/'+initial.id+'/approve',{word,expectedVersion:service.accounts.readSet('operator',pack.id).pack.version});
const original=service.accounts.readSet('operator',pack.id);await call('POST','/admin/publish',{pack:original.pack,mode:'vocabulary',allowHints:true,retypeOnMiss:false,allowVariants:false,visibility:'public'});
let browser,page;
try{
 browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1280,height:960}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);await page.locator('#teacher-secret').fill(secret);await page.locator('#teacher-login').click();await page.locator('#teacher-open-publishing').waitFor({state:'visible'});assert.equal(await page.locator('#setup-set-summary').textContent(),'');
 await page.locator('#library-items').getByRole('button',{name:'Synthetic picture pilot',exact:true}).click();await page.locator('#prepare-share-screen').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('#pictures-generate-main').hidden===false);await page.locator('#workspace-vocabulary').evaluate(e=>{if(!e.open)e.querySelector('summary').click();});
 const results=[];
 for(const [word,bytes,width] of [['cooperation',orange,1280],['microscope',green,390]]){
  await page.setViewportSize({width,height:844});const card=page.locator('.generated-word[data-word="'+word+'"]'),inline=card.locator('.picture-word-review'),current=card.locator('.definition-card>.definition-picture');
  await current.scrollIntoViewIfNeeded();await current.locator('img[src]').waitFor();await current.locator('img').evaluate(img=>img.decode());assert.equal(await current.getAttribute('data-image-id'),hash);
  const input=inline.getByRole('textbox',{name:'Picture instructions for '+word});await input.fill('Use different artwork and make the meaning clearer.');const generate=inline.getByRole('button',{name:'Generate replacement picture',exact:true});await generate.scrollIntoViewIfNeeded();
  assert.equal(await page.locator('#pictures-panel').evaluate(e=>e.open),false);arm(bytes);await generate.click();await inline.locator('.picture-inline-review').waitFor({state:'visible'});
  let baseline=await card.evaluate(el=>({scroll:scrollY,top:el.querySelector('.definition-card').getBoundingClientRect().top}));
  await page.waitForFunction(()=>document.querySelector('#pictures-status').textContent.includes('request saved'));const processing=service.pictures.process();await renderWaiting;
  await page.waitForFunction(word=>document.querySelector('[data-picture-review-word="'+word+'"] .picture-progress-caption').textContent.includes('Creating'),word);
  assert.equal(await page.locator('#pictures-panel').evaluate(e=>e.open),false);assert.equal(await page.locator('#pictures-progress').isVisible(),false);assert.equal(await page.locator('#pictures-gallery .definition-picture').count(),0);
  await input.fill('Keep this draft through every status update.');await input.focus();baseline=await card.evaluate(el=>({scroll:scrollY,top:el.querySelector('.definition-card').getBoundingClientRect().top}));releaseRender();await reviewWaiting;
  await page.waitForFunction(word=>document.querySelector('[data-picture-review-word="'+word+'"] .picture-progress-caption').textContent.includes('Checking'),word);assert.equal(await input.inputValue(),'Keep this draft through every status update.');releaseReview();await processing;hold=false;
  const replacementId=createHash('sha256').update(bytes).digest('hex');await inline.getByRole('button',{name:'Approve picture',exact:true}).waitFor({state:'visible'});await page.waitForFunction(word=>!document.querySelector('[data-picture-review-word="'+word+'"] .picture-inline-review button').disabled,word);
  const afterStages=await card.evaluate(el=>({scroll:scrollY,top:el.querySelector('.definition-card').getBoundingClientRect().top}));assert(Math.abs(afterStages.scroll-baseline.scroll)<=2,'Polling moved the page');assert(Math.abs(afterStages.top-baseline.top)<=2,'Asynchronous stages moved the picture anchor');
  await inline.locator('.picture-inline-preview').scrollIntoViewIfNeeded();await inline.locator('.picture-inline-preview img[src]').waitFor();await inline.locator('.picture-inline-preview img').evaluate(img=>img.decode());
  await inline.locator('.picture-inline-review').screenshot({path:path.join(output,'candidate-'+word+'-'+width+'.png')});
  // Deliberately reveal the local action, then measure the actual click and its result.
  await inline.getByRole('button',{name:'Approve picture',exact:true}).scrollIntoViewIfNeeded();const beforeApproval=await card.evaluate(el=>({scroll:scrollY,top:el.querySelector('.definition-card').getBoundingClientRect().top}));await inline.getByRole('button',{name:'Approve picture',exact:true}).click();
  await page.waitForFunction(({word,id})=>document.querySelector('.generated-word[data-word="'+word+'"] .definition-card>.definition-picture')?.dataset.imageId===id,{word,id:replacementId});
  const nextCurrent=card.locator('.definition-card>.definition-picture');await nextCurrent.locator('img').evaluate(img=>img.decode());assert.equal(await card.locator('[data-image-id="'+hash+'"]').count(),0);
  const pixels=await nextCurrent.locator('img').evaluate(img=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=1;const context=canvas.getContext('2d');context.drawImage(img,0,0);return Array.from(context.getImageData(0,0,1,1).data);});assert.deepEqual(pixels,word==='cooperation'?[245,90,20,255]:[20,180,70,255]);
  assert.equal(service.accounts.readSet('operator',pack.id).pack.words.find(row=>row.word===word).image.id,replacementId);assert.equal((await call('GET','/packs/'+pack.id)).pack.words.find(row=>row.word===word).image.id,hash,'Private approval must not replace published art');
  const afterApproval=await card.evaluate(el=>({scroll:scrollY,top:el.querySelector('.definition-card').getBoundingClientRect().top}));assert(Math.abs(afterApproval.top-beforeApproval.top)<=2,'Approval moved the current picture');assert(Math.abs(afterApproval.scroll-beforeApproval.scroll)<=2,'Approval scrolled the page');assert.equal(await input.inputValue(),'Keep this draft through every status update.');
  await nextCurrent.screenshot({path:path.join(output,'approved-'+word+'-'+width+'.png')});results.push({word,width,replacementId,pixels,stableStages:true,approvedInPlace:true});
 }
 assert.deepEqual(service.accounts.readSet('operator',pack.id).recordings,audioBefore,'Existing audio must be reused');
 async function reopen(){
 await page.reload();await page.locator('#teacher-open-publishing').waitFor({state:'visible'});await page.locator('#teacher-library-disclosure').evaluate(el=>{if(!el.open)el.querySelector('summary').click();});await page.locator('#library-items').getByRole('button',{name:'Synthetic picture pilot',exact:true}).click();await page.locator('#prepare-share-screen').waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('#pictures-generate-main').hidden);await page.locator('#workspace-vocabulary').evaluate(e=>{if(!e.open)e.querySelector('summary').click();});
 }
 await reopen();
 for(const result of results)assert.equal(await page.locator('.generated-word[data-word="'+result.word+'"] .definition-card>.definition-picture').getAttribute('data-image-id'),result.replacementId);
 const inline=page.locator('[data-picture-review-word="microscope"]');
 hold=false;artwork=orange;
 for(const action of ['remove','approve','expire']){
  const before=service.accounts.readSet('operator',pack.id).pack,calls=providerCalls;
  const job=await call('POST','/teacher/pictures/jobs',{setId:pack.id,expectedVersion:before.version,replaceWords:['microscope','cooperation']});
  const jobPath='/teacher/pictures/jobs/'+job.id;
  await service.pictures.process();
  await call('POST',jobPath+'/cancel',{});
  await service.pictures.process();assert.equal(providerCalls,calls+1);
  if(action==='expire')db.prepare('UPDATE picture_jobs SET created=created-?').run(31*86400000);
  await reopen();
  const approve=inline.getByRole('button',{name:'Approve picture',exact:true});
  if(action==='expire'){
   await inline.getByText(/Review expired/).filter({visible:true}).waitFor();
   assert.equal(await approve.isVisible(),false);
   await inline.screenshot({path:path.join(output,'expired.png')});
   break;
  }
  await approve.waitFor();
  assert.match(await inline.innerText(),/Review by/);
  const finished=page.waitForResponse(r=>r.url().endsWith(jobPath+'/'+action)&&r.ok());
  await (action==='approve'?approve:inline.getByRole('button',{name:'Discard candidate'})).click();
  await finished;await approve.waitFor({state:'hidden'});
  await reopen();await inline.getByText(action==='approve'?/microscope: Approved/:/microscope: Candidate removed/).first().waitFor();
  assert.equal(await approve.isVisible(),false);
  const after=service.accounts.readSet('operator',pack.id).pack;
  assert.equal(after.words[0].image.id,action==='approve'?createHash('sha256').update(orange).digest('hex'):before.words[0].image.id);
  assert.equal(after.words[1].image.id,before.words[1].image.id);
  assert.equal((await call('GET','/packs/'+pack.id)).pack.words[0].image.id,hash);
  artwork=action==='approve'?green:orange;
 }
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,cancelDiscard:true,cancelApprove:true,expiry:true,output,syntheticGeneratorCalls:providerCalls,results,persistedAfterReload:true,publicOriginalPreserved:true,audioReused:true,pageErrors:errors}));
}catch(error){console.error(error.stack);if(page){console.error(await page.locator('#pictures-status').textContent().catch(()=>''));console.error(await page.locator('#ai-publish-status').textContent().catch(()=>''));await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});}process.exitCode=1;}finally{releaseRender?.();releaseReview?.();if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
