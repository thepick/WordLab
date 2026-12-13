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

const png=(()=>{const chunk=(type,data)=>{const bytes=Buffer.concat([Buffer.from(type),data]),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(Imports.crc32(bytes));return Buffer.concat([size,bytes,crc]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(2,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,20,100,200,255,50,140,220,255]))),chunk('IEND',Buffer.alloc(0))]);})();
const hash=createHash('sha256').update(png).digest('hex');
const call=async(method,path,body)=>{const response=await fetch(origin+'/api'+path,{method,headers:{Authorization:'Bearer '+secret,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
const pack=Vocabulary.validatePack({kind:'spellingcoach-pack',v:2,id:'picture-browser-pilot',version:1,name:'Synthetic picture pilot',words:['microscope','cooperation'].map((word,i)=>({id:'entry-'+i,word,vocabulary:{contentType:'definition',senseId:'intended',partOfSpeech:'noun',definition:i?'Working together toward a shared goal.':'An instrument used to see very small objects.',examples:[],clozeQuestions:[],meaningDistractors:[],acceptedSpellings:[],readingLevel:5,status:'approved'}}))});
await call('POST','/teacher/sets',{pack,expectedVersion:0,deferAudio:true});
const prepared=service.accounts.readSet('operator',pack.id);
for(const clip of prepared.recordings){Object.assign(clip,{status:'ready',provider:'openrouter',voice:'en_paul_neutral',cacheKey:JSON.stringify([clip.skill,clip.text,'openrouter','mistralai/voxtral-mini-tts-2603','en_paul_neutral'])});service.sql.exec('INSERT INTO teacher_audio VALUES (?, ?, ?)', 'operator',clip.cacheKey,new Uint8Array([1,2,3]));}
service.accounts.writeSet('operator',prepared);
const audioBefore=structuredClone(prepared.recordings);
let releaseSecond,secondStarted,releaseReplacement,releaseReview,replacementStarted,reviewStarted;
const replacementWaiting=new Promise(resolve=>replacementStarted=resolve),reviewWaiting=new Promise(resolve=>reviewStarted=resolve);
const secondWaiting=new Promise(resolve=>secondStarted=resolve);
service.pictureGenerator=async({entry,onStage,feedback})=>{providerCalls++;await onStage('planning');await onStage('rendering');if(providerCalls===2){secondStarted();await new Promise(resolve=>releaseSecond=resolve);}if(providerCalls===3){replacementStarted();await new Promise(resolve=>releaseReplacement=resolve);}await onStage('reviewing');if(providerCalls===3){reviewStarted();await new Promise(resolve=>releaseReview=resolve);}return{status:'candidate',bytes:png,image:{id:hash,hash,type:'image/png',width:2,height:1,size:png.length,alt:entry.word==='microscope'?'A student peers through an instrument at a leaf slide.':'Two students steady opposite ends of one model.'},plan:{intended_sense:entry.definition,scene_description:entry.word==='microscope'?'A student inspects a leaf slide using an eyepiece and lenses.':'Two students jointly assemble one model.',study_only:false},review:{passed:true}};};
let browser,page;
try{
 browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1280,height:960}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);await page.locator('#teacher-secret').fill(secret);await page.locator('#teacher-login').focus();await page.keyboard.press('Enter');await page.locator('#teacher-open-publishing').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.activeElement===document.querySelector('#setup-title'));
 assert.equal(await page.locator('#sample-pack').count(),0);assert.equal(await page.locator('#local-learning-actions').isVisible(),false);
 await page.locator('#setup-screen').screenshot({path:path.join(output,'login-workspace.png')});
 const titleFocus=await page.locator('#setup-title').evaluate(el=>({style:getComputedStyle(el).outlineStyle,width:getComputedStyle(el).outlineWidth}));
 assert(titleFocus.style==='none'||parseFloat(titleFocus.width)===0,'Programmatically focused workspace heading must not show a blue outline');
 await page.keyboard.press('Tab');const controlFocus=await page.evaluate(()=>({tag:document.activeElement.tagName,style:getComputedStyle(document.activeElement).outlineStyle,width:getComputedStyle(document.activeElement).outlineWidth}));
 assert(['BUTTON','INPUT','SELECT','A','SUMMARY'].includes(controlFocus.tag));assert(controlFocus.style!=='none'&&parseFloat(controlFocus.width)>0,'Keyboard controls must retain a visible focus indicator');
 await page.locator('#library-items').getByRole('button',{name:'Synthetic picture pilot',exact:true}).click();await page.locator('#prepare-share-screen').waitFor({state:'visible'});
 // Seed a learning-progress sentinel in this disposable account's browser storage.
 const progress=await page.evaluate(()=>{for(const key of Object.keys(localStorage)){if(!key.startsWith('spell.teacher:'))continue;const value=JSON.parse(localStorage.getItem(key));if(!value.lists?.length)continue;const id=value.lists.find(l=>l.packId==='picture-browser-pilot')?.id;if(!id)continue;value.learning[id]={microscope:{fixtureMastery:7},cooperation:{fixtureMastery:3}};value.familiar[id]={microscope:true};localStorage.setItem(key,JSON.stringify(value));return {key,id,learning:value.learning[id],familiar:value.familiar[id]};}throw Error('Missing disposable teacher state');});
 console.log('Reload seeded progress');await page.reload();await page.locator('#teacher-open-publishing').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.activeElement===document.querySelector('#setup-title'));
 await page.setViewportSize({width:390,height:844});
 assert(await page.locator('#setup-title').evaluate(el=>getComputedStyle(el).outlineStyle==='none'||parseFloat(getComputedStyle(el).outlineWidth)===0),'Restored login heading has no outline on mobile');
 await page.locator('#setup-screen').screenshot({path:path.join(output,'login-workspace-mobile.png')});await page.setViewportSize({width:1280,height:960});
 await page.locator('#library-items').getByRole('button',{name:'Synthetic picture pilot',exact:true}).click();await page.locator('#prepare-share-screen').waitFor({state:'visible'});
 await page.waitForFunction(()=>!document.querySelector('#pictures-generate-main').hidden&&!document.querySelector('#pictures-generate-main').disabled);
 await page.locator('#workspace-vocabulary').evaluate(e=>{if(!e.open)e.querySelector('summary').click();});
 assert.equal(await page.locator('#pictures-panel').evaluate(e=>e.open),false);
 for(const id of ['pictures-max','pictures-budget','teacher-usage-checkpoint','teacher-balance-usd','teacher-balance-expiry'])assert.equal(await page.locator('#'+id).count(),0);
 await page.locator('#pictures-generate-main').waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('#pictures-generate-main').disabled);
 assert.equal(await page.locator('#pictures-cost').count(),0);
 assert.equal(await page.getByText('Actual credit balance may be lower: unpriced requests.',{exact:true}).count(),0);
 const balanceLink=page.locator('#pictures-balance');await balanceLink.waitFor({state:'visible'});
 assert.equal(await balanceLink.getAttribute('rel'),'noopener noreferrer');
 const billingUrl='https://platform.openai.com/settings/organization/billing/overview';
 await page.context().route(billingUrl,route=>route.fulfill({contentType:'text/html',body:'<h1>OpenAI Billing test fixture</h1><p>API credit balance: 52.93 USD</p>'}));
 assert.equal(page.context().pages().length,1,'No balance tabs open without a click');
 const popupPromise=page.waitForEvent('popup');await balanceLink.click();const billingTab=await popupPromise;await billingTab.waitForLoadState();
 assert.equal(billingTab.url(),billingUrl);assert.equal(await billingTab.evaluate(()=>window.opener),null);await billingTab.close();
 assert.equal(await page.locator('#pictures-cost').count(),0);
 assert.equal(await page.getByText('Actual credit balance may be lower: unpriced requests.',{exact:true}).count(),0);
 assert.equal(providerCalls,0,'Checking balance makes no image generation request');
 const topButtons=await page.locator('.vocabulary-generation-actions').evaluate(el=>{const a=el.querySelector('#ai-generate').getBoundingClientRect(),b=el.querySelector('#pictures-generate-main').getBoundingClientRect();return{aligned:Math.abs(a.top-b.top)<=1};});assert(topButtons.aligned,'Top generation buttons align on desktop');
 const firstSettings=page.locator('.generated-word-settings').first();await firstSettings.locator('summary').click();
 for(const label of ['Image description','Image source','Image credit','Image license'])assert.equal(await firstSettings.getByLabel(label,{exact:true}).count(),0);
 assert.equal(await firstSettings.getByRole('button',{name:'Save image settings',exact:true}).count(),0);
 const row=firstSettings.locator('.image-generation-row');const aligned=await row.evaluate(el=>{const a=el.querySelector('input').getBoundingClientRect(),b=el.querySelector('button').getBoundingClientRect();return Math.abs(a.bottom-b.bottom)<=1;});assert(aligned,'Per-word instructions and button have aligned bottoms');
 await page.locator('.vocabulary-generation-actions').screenshot({path:path.join(output,'top-generation-actions.png')});await firstSettings.screenshot({path:path.join(output,'word-image-settings-desktop.png')});
 await page.setViewportSize({width:390,height:844});assert(await row.evaluate(el=>{const a=el.querySelector('input').getBoundingClientRect(),b=el.querySelector('button').getBoundingClientRect();return b.top>=a.bottom;}),'Phone generation controls stack');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await firstSettings.screenshot({path:path.join(output,'word-image-settings-mobile.png')});await page.setViewportSize({width:1280,height:960});
 console.log('Starting generation');await page.locator('#pictures-generate-main').click();
 await page.locator('#pictures-progress').waitFor({state:'visible'});assert.equal(await page.locator('#pictures-progress-bar').getAttribute('value'),null);
 await page.waitForFunction(()=>document.querySelector('#pictures-status').textContent.includes('request saved'));
 assert.equal(service.one('SELECT COUNT(*) n FROM packs').n,0);
 await service.pictures.process();const second=service.pictures.process();await secondWaiting;
 await page.waitForFunction(()=>document.querySelector('#pictures-progress-label').textContent.includes('Creating the image'));
 await page.locator('#pictures-progress').screenshot({path:path.join(output,'processing-desktop.png')});await page.setViewportSize({width:390,height:844});await page.locator('#pictures-progress').screenshot({path:path.join(output,'processing-mobile.png')});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.setViewportSize({width:1280,height:960});
 const candidate=word=>page.locator('.picture-candidate').filter({has:page.locator('h4',{hasText:word})});
 await candidate('microscope').getByRole('button',{name:'Approve',exact:true}).waitFor({state:'visible',timeout:20000});await candidate('microscope').getByRole('button',{name:'Approve',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#pictures-status').textContent.includes('approved and saved'));
 assert.equal(service.accounts.readSet('operator',pack.id).pack.words[0].image.id,hash);assert.equal(service.accounts.readSet('operator',pack.id).pack.media.display,'hidden');assert.equal(await page.locator('#pictures-enabled').isChecked(),false);assert.equal(service.one('SELECT COUNT(*) n FROM packs').n,0);
 releaseSecond();await second;
 await candidate('cooperation').getByRole('button',{name:'Approve',exact:true}).waitFor({state:'visible',timeout:20000});await candidate('cooperation').getByRole('button',{name:'Approve',exact:true}).click();
 await page.waitForFunction(()=>document.querySelectorAll('.picture-candidate h4').length>=2 && Array.from(document.querySelectorAll('.picture-candidate h4')).every(h=>h.textContent.includes('approved')),{},{timeout:20000});
 assert.deepEqual(service.accounts.readSet('operator',pack.id).recordings,audioBefore,'Picture approval must reuse all prepared clips unchanged');
 const after=await page.evaluate(({key,id})=>{const value=JSON.parse(localStorage.getItem(key));return{learning:value.learning[id],familiar:value.familiar[id],version:value.lists.find(l=>l.id===id).remoteVersion};},progress);
 assert.deepEqual(after.learning,progress.learning);assert.deepEqual(after.familiar,progress.familiar);assert.equal(after.version,service.accounts.readSet('operator',pack.id).pack.version);
 await page.locator('#pictures-enabled').check();await page.waitForFunction(()=>document.querySelector('#images-display').value==='practice');
 await page.locator('#images-display').selectOption('study');await page.locator('#images-tests').check();await page.waitForTimeout(350);
 assert.equal(service.accounts.readSet('operator',pack.id).pack.media.display,'study');assert.equal(service.accounts.readSet('operator',pack.id).pack.media.tests,true);
 await page.locator('#pictures-enabled').uncheck();await page.waitForTimeout(350);assert.equal(service.accounts.readSet('operator',pack.id).pack.media.display,'hidden');
 await page.locator('#shared-mode').selectOption('vocabulary');await page.locator('#ai-publish').click();await page.waitForFunction(()=>document.querySelector('#ai-student-link').value.includes('/practice/'));
 let publicPack=await call('GET','/packs/'+pack.id);assert(publicPack.pack.words.every(row=>!row.image),'Pictures-off published snapshots must omit image references');assert(service.accounts.readSet('operator',pack.id).pack.words.every(row=>row.image),'Private originals must remain saved');
 await page.locator('#pictures-enabled').check();await page.waitForTimeout(350);await page.locator('#ai-publish').click();await page.waitForTimeout(350);publicPack=await call('GET','/packs/'+pack.id);assert(publicPack.pack.words.every(row=>row.image));
 // Approved art remains explicitly replaceable; discarding the new candidate preserves its private and public originals.
 const originalJob=service.one('SELECT id FROM picture_jobs').id;
 const approvedCard=page.locator('.picture-candidate[data-key="'+originalJob+':microscope"]');
 await approvedCard.locator('textarea').fill('Show the eyepiece more clearly.');await approvedCard.getByRole('button',{name:'Regenerate',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#pictures-status').textContent.includes('request saved'));
 const replacementJob=service.rows('SELECT id FROM picture_jobs WHERE id<>?',originalJob)[0].id;
 const replacing=service.pictures.process();await replacementWaiting;
 await page.waitForFunction(()=>document.querySelector('#pictures-progress-label').textContent.includes('microscope: Creating'));
 await approvedCard.getByRole('button',{name:'Regenerating…',exact:true}).waitFor({state:'visible'});assert.equal(await approvedCard.locator('progress').getAttribute('value'),null);
 await approvedCard.locator('textarea').fill('Keep this feedback while status changes.');await approvedCard.locator('textarea').focus();releaseReplacement();await reviewWaiting;
 await page.waitForFunction(()=>document.querySelector('#pictures-progress-label').textContent.includes('microscope: Checking'));
 assert.equal(await approvedCard.locator('textarea').inputValue(),'Keep this feedback while status changes.');assert.match(await approvedCard.locator('.picture-progress-caption').textContent(),/Checking/);
 releaseReview();await replacing;await page.locator('#pictures-balance').focus();
 const replacement=page.locator('.picture-candidate[data-key="'+replacementJob+':microscope"]');await replacement.getByRole('button',{name:'Remove',exact:true}).waitFor({state:'visible',timeout:20000});await replacement.getByRole('button',{name:'Remove',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#pictures-status').textContent.includes('Candidate removed'));
 assert.equal(service.accounts.readSet('operator',pack.id).pack.words[0].image.id,hash);assert.equal(service.pictures.read('operator',replacementJob).entries[0].status,'removed');assert.equal(service.pictures.read('operator',replacementJob).feedback,'Show the eyepiece more clearly.');

 const inlineSettings=page.locator('.generated-word-settings').first();if(!await inlineSettings.evaluate(e=>e.open))await inlineSettings.locator('summary').click();
 const inlineGeneration=inlineSettings.locator('.image-generation-row');await inlineGeneration.locator('input').fill('Show a clearer leaf.');await inlineGeneration.getByRole('button',{name:'Generate replacement picture',exact:true}).click();
 await inlineGeneration.getByRole('button',{name:'Regenerating…',exact:true}).waitFor({state:'visible'});assert.equal(await inlineGeneration.locator('progress').isVisible(),true);assert.equal(await inlineGeneration.locator('progress').getAttribute('value'),null);
 await page.getByRole('button',{name:'Cancel remaining pictures',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#pictures-progress-label').textContent.includes('canceled'));
 assert.match(await inlineGeneration.locator('.picture-progress-caption').textContent(),/Canceled/);assert.equal(providerCalls,3,'Canceling the queued replacement makes no provider call');
 assert.match(await approvedCard.locator('.picture-progress-caption').textContent(),/Approved/);assert.match(await replacement.locator('.picture-progress-caption').textContent(),/Candidate removed/);
 await page.locator('#pictures-panel').screenshot({path:path.join(output,'pictures-desktop.png')});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.setViewportSize({width:390,height:844});await page.locator('#pictures-panel').screenshot({path:path.join(output,'pictures-mobile.png')});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,output,syntheticGeneratorCalls:providerCalls,concreteAndAbstract:true,approveWhileSecondRunning:true,privateApproval:true,progressPreserved:true,audioReused:true,explicitPublication:true,offSnapshotOmitsPictures:true,desktopAndMobile:true,approvedRegeneration:true,candidateRemoval:true,pageErrors:errors}));
}catch(error){console.error(error.stack);if(page){console.error(await page.locator('#pictures-status').textContent().catch(()=>''));console.error(await page.locator('#ai-publish-status').textContent().catch(()=>''));await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});}process.exitCode=1;}finally{releaseSecond?.();if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
