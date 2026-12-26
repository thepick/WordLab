import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {VocabularyService} from './service.mjs';
import MediaModel from '../src/media-model.js';
import Imports from '../src/imports.js';
import {deflateSync} from 'node:zlib';

function samplePng(red=20){
 const chunk=(type,data)=>{const bytes=Buffer.concat([Buffer.from(type),data]),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(Imports.crc32(bytes));return Buffer.concat([size,bytes,crc]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(2,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=6;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,red,100,200,255,50,140,220,255]))),chunk('IEND',Buffer.alloc(0))]);
}
const png=samplePng();
const hash=createHash('sha256').update(png).digest('hex');
const image={id:hash,hash,type:'image/png',width:2,height:1,size:png.length,alt:'Two students carry a long board together.'};
const secret='picture-test-owner-secret-long-enough';
function fixture(extra={}) {
 const db=new DatabaseSync(':memory:'),objects=new Map();let now=Date.now();
 const storage={setAlarm:async()=>{},sql:{exec(query,...args){const stmt=db.prepare(query);if(stmt.columns().length)return{toArray:()=>stmt.all(...args)};stmt.run(...args);return{toArray:()=>[]};}},transactionSync(work){db.exec('BEGIN');try{const value=work();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}}};
 const env={ADMIN_AUTH_SECRET:secret,SESSION_SIGNING_SECRET:'picture-tests-signing-secret-long-enough',OPENAI_API_KEY:'synthetic-direct-key',OPENROUTER_API_KEY:'synthetic-router-key',WORDLAB_IMAGES:{put:async(k,v)=>objects.set(k,new Uint8Array(v)),get:async k=>objects.has(k)?{body:new Blob([objects.get(k)]).stream(),size:objects.get(k).length}:null,delete:async k=>objects.delete(k)},...extra};
 let service=new VocabularyService(storage,env,{now:()=>now});
 const call=async(method,path,body,token=secret,key)=>{const response=await service.fetch(new Request('https://wordlab.test/api'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})}));return{status:response.status,body:await response.json()};};
 const pack={kind:'spellingcoach-pack',v:2,id:'picture-pilot',version:1,name:'Picture pilot',words:['microscope','cooperation'].map((word,i)=>({id:'entry-'+i,word,vocabulary:{contentType:'definition',senseId:'intended',partOfSpeech:'noun',definition:i?'Working together toward a shared goal.':'An instrument used to see very small objects.',examples:[],clozeQuestions:[],meaningDistractors:[],acceptedSpellings:[],readingLevel:5,status:'approved'}}))};
 const save=()=>call('POST','/teacher/sets',{pack,expectedVersion:0,deferAudio:true});
 const start=(body={},key)=>call('POST','/teacher/pictures/jobs',{setId:pack.id,expectedVersion:pack.version,...body},secret,key);
 return{get service(){return service;},use(Worker){service=new Worker(storage,env,{now:()=>now});},call,save,start,pack,db,objects,env,advance:ms=>{now+=ms;}};
}
test('picture configuration requires teacher access and reports an explicit independent OpenRouter route',async()=>{
 const f=fixture();assert.equal((await f.call('GET','/teacher/pictures/config',undefined,'')).status,401);
 const r=await f.call('GET','/teacher/pictures/config');assert.equal(r.status,200);assert.equal(r.body.keyConfigured,true);assert.equal(r.body.enabled,true);assert(r.body.models.image);
});
test('picture jobs without limits include all missing words and keep idempotency',async()=>{
 const f=fixture();await f.save();
 const a=await f.start({},'same-picture-request');assert.equal(a.status,200);
 const b=await f.start({},'same-picture-request');assert.equal(b.body.id,a.body.id);
 assert.deepEqual(a.body.entries.map(entry=>entry.word),['microscope','cooperation']);
 assert.equal((await f.start({maxPictures:1},'same-picture-request')).status,409);
 assert.equal((await f.call('GET','/teacher/pictures/jobs?setId=picture-pilot')).body.jobs.length,1);
 assert(!JSON.stringify(a.body).includes('synthetic-router-key'));assert.equal(f.objects.size,0);
});
test('completed picture jobs do not count toward a daily generation cap',async()=>{
 const f=fixture();await f.save();
 const past={id:'past-pictures',owner:'operator',setId:'older-set',created:f.service.now()-1000,status:'complete',entries:Array.from({length:200},(_,i)=>({word:'past-word-'+i,status:'removed'}))};
 f.service.sql.exec('INSERT INTO picture_jobs VALUES (?,?,?,?,?,?)',past.owner,past.id,past.setId,past.created,null,JSON.stringify(past));
 const result=await f.start({maxPictures:2,maxCostUsd:1});assert.equal(result.status,200);
 assert.deepEqual(result.body.entries.map(entry=>entry.word),['microscope','cooperation']);
});
test('large picture jobs queue without reserving the largest possible image for every word',async()=>{
 const f=fixture();const example=f.pack.words[0];
 f.pack.words=Array.from({length:51},(_,i)=>({...example,id:'entry-'+i,word:'specimen '+i}));
 assert.equal((await f.save()).status,200);
 const result=await f.start({maxPictures:51,maxCostUsd:100});assert.equal(result.status,200);
 assert.equal(result.body.entries.length,51);
 assert.equal(result.body.entries.at(-1).word,'specimen 50');
});
test('actual image storage exhaustion fails the affected entry and preserves earlier candidates',async()=>{
 const f=fixture({IMAGE_OWNER_QUOTA_MB:image.size/(1024**2)});await f.save();
 const nextPng=samplePng(30),nextHash=createHash('sha256').update(nextPng).digest('hex');
 const nextImage={...image,id:nextHash,hash:nextHash,size:nextPng.length};
 f.service.pictureGenerator=async({entry})=>entry.word==='microscope'
  ?{status:'candidate',bytes:png,image}
  :{status:'candidate',bytes:nextPng,image:nextImage};
 const result=await f.start({maxPictures:2,maxCostUsd:1});assert.equal(result.status,200);
 await f.service.pictures.process();await f.service.pictures.process();
 const job=(await f.call('GET','/teacher/pictures/jobs/'+result.body.id)).body;
 assert.equal(job.status,'complete');
 assert.deepEqual(job.entries.map(entry=>entry.status),['candidate','failed']);
 assert.match(job.entries[1].message,/image storage is full/);
 assert.equal(f.objects.size,1);
});
test('optional legacy picture limits must be valid when supplied',async()=>{
 const f=fixture();await f.save();
 for(const input of [{maxPictures:null},{maxPictures:'1'},{maxPictures:0},{maxPictures:201},{maxCostUsd:null},{maxCostUsd:'1'},{maxCostUsd:0},{maxCostUsd:101},{unknown:true}]){
  const result=await f.start(input);assert.equal(result.status,400,JSON.stringify(input));
 }
});
test('explicit legacy picture limits and credit allowances are honored',async()=>{
 const f=fixture();await f.save();
 const insufficient=await f.start({maxCostUsd:0.25});assert.equal(insufficient.status,400);
 assert.match(insufficient.body.error.message,/reservation exceeds your allowance/);
 const limited=await f.start({maxPictures:1,maxCostUsd:0.25});assert.equal(limited.status,200);
 assert.deepEqual(limited.body.entries.map(entry=>entry.word),['microscope']);
});
test('regeneration without limits queues only the selected word even if other pictures are missing',async()=>{
 const f=fixture();await f.save();
 f.service.pictureGenerator=async()=>({status:'candidate',bytes:png,image,plan:{study_only:false}});
 const first=await f.start({maxPictures:1,maxCostUsd:1});assert.equal(first.status,200);
 await f.service.pictures.process();
 const approved=await f.call('POST','/teacher/pictures/jobs/'+first.body.id+'/approve',{word:'microscope',expectedVersion:1});assert.equal(approved.status,200);
 const replacement=await f.start({expectedVersion:2,replaceWords:['microscope'],feedback:'Show the eyepiece.'});assert.equal(replacement.status,200);
 assert.deepEqual(replacement.body.entries.map(entry=>entry.word),['microscope']);
});
test('an empty replacement selection cannot start a missing-picture job',async()=>{
 const f=fixture();await f.save();
 assert.equal((await f.start({replaceWords:[]})).status,400);
});
test('concrete and abstract pictures are generated as candidates, separately approved and never auto-published',async()=>{
 const f=fixture();await f.save();let calls=0;
 f.service.pictureGenerator=async({entry,onStage})=>{calls++;await onStage('planning');await onStage('rendering');await onStage('reviewing');return{status:'candidate',bytes:png,image,plan:{intended_sense:entry.definition,scene_description:'Clear teaching scene.',study_only:false},review:{passed:true}};};
 const job=(await f.start()).body;await f.service.pictures.process();await f.service.pictures.process();
 const done=(await f.call('GET','/teacher/pictures/jobs/'+job.id)).body;assert.equal(done.status,'complete');assert(done.entries.every(e=>e.status==='candidate'));assert.equal(calls,2);
 assert(f.service.accounts.readSet('operator',f.pack.id).pack.words.every(r=>!r.image));assert.equal(f.service.one('SELECT COUNT(*) n FROM packs').n,0);
 const approved=await f.call('POST','/teacher/pictures/jobs/'+job.id+'/approve',{word:'cooperation',expectedVersion:1});assert.equal(approved.status,200);assert.equal(approved.body.pack.version,2);assert.equal(approved.body.pack.media.display,'hidden');assert(approved.body.pack.words[1].image);assert(!approved.body.pack.words[0].image);
 const again=await f.call('POST','/teacher/pictures/jobs/'+job.id+'/approve',{word:'cooperation',expectedVersion:1});assert.equal(again.status,200);assert.equal(again.body.pack.version,2);
 assert.equal((await f.start({expectedVersion:2})).status,400);
 const remaining=await f.start({expectedVersion:2,replaceWords:["microscope"],reviewJobId:job.id});assert.equal(remaining.status,200);
 assert.deepEqual(remaining.body.entries.map(entry=>entry.word),['microscope']);
});
test('definition edits make in-flight pictures stale instead of overwriting the changed entry',async()=>{
 const f=fixture();await f.save();const job=(await f.start({maxPictures:1})).body;
 f.service.pictureGenerator=async({onStage})=>{await onStage('planning');f.pack.version=2;f.pack.words[0].vocabulary.definition='Changed intended meaning.';await f.call('POST','/teacher/sets',{pack:f.pack,expectedVersion:1,deferAudio:true});await onStage('rendering');return{status:'candidate',bytes:png,image,plan:{study_only:false}};};
 await f.service.pictures.process();const done=(await f.call('GET','/teacher/pictures/jobs/'+job.id)).body;assert.equal(done.entries[0].status,'stale');assert.equal(f.objects.size,0);
});
test('uncertain generation is saved and never automatically billed again after restart or alarm',async()=>{
 const f=fixture();await f.save();let calls=0;f.service.pictureGenerator=async({onStage})=>{calls++;await onStage('planning');const e=new Error('private provider detail');e.code='picture_uncertain';throw e;};
 const job=(await f.start({maxPictures:1})).body;await f.service.pictures.process();await f.service.pictures.process();
 const done=(await f.call('GET','/teacher/pictures/jobs/'+job.id)).body;assert.equal(done.entries[0].status,'uncertain');assert.equal(calls,1);assert(!JSON.stringify(done).includes('private provider detail'));
});
test('cancel prevents later dispatch and deletion cannot attach a candidate to a missing set',async()=>{
 const f=fixture();await f.save();let calls=0;f.service.pictureGenerator=async()=>{calls++;return{status:'candidate',bytes:png,image,plan:{study_only:false}};};
 const job=(await f.start()).body;await f.call('POST','/teacher/pictures/jobs/'+job.id+'/cancel',{});await f.service.pictures.process();assert.equal(calls,0);
 const g=fixture();await g.save();g.service.pictureGenerator=f.service.pictureGenerator;const other=(await g.start({maxPictures:1})).body;await g.service.pictures.process();g.service.sql.exec('DELETE FROM teacher_sets');assert.equal((await g.call('POST','/teacher/pictures/jobs/'+other.id+'/approve',{word:'microscope',expectedVersion:1})).status,409);
});
test('missing definitions request clarification without paid calls and missing teacher keys do not fall back',async()=>{
 const f=fixture();f.pack.words[0].vocabulary=null;await f.save();let calls=0;f.service.pictureGenerator=async()=>{calls++;throw Error('should not call');};const job=(await f.start({maxPictures:1})).body;await f.service.pictures.process();assert.equal(calls,0);assert.equal((await f.call('GET','/teacher/pictures/jobs/'+job.id)).body.entries[0].status,'needs_clarification');
 const invite=await f.call('POST','/admin/invitations',{label:'Second'});const login=await f.call('POST','/teacher/accept',{invite:invite.body.invite,username:'picture-teacher-two',name:'Teacher Two',password:'long enough password for tests'},'');const cfg=await f.call('GET','/teacher/pictures/config',undefined,login.body.token);assert.equal(cfg.body.keyConfigured,false);assert.equal((await f.call('GET','/teacher/pictures/jobs/'+job.id,undefined,login.body.token)).status,404);
});
test('hidden student snapshots omit image references while private sets retain their pictures',()=>{
 const pack={v:2,media:{display:'hidden',tests:false},words:[{word:'cooperation',image}]};
 const publicPack=MediaModel.forStudents(pack);assert(!publicPack.words[0].image);assert(pack.words[0].image);
 assert(MediaModel.forStudents({...pack,media:{display:'study',tests:false}}).words[0].image);
});
test('approving or removing one candidate survives another entry finishing in the background',async()=>{
 for(const action of ['approve','remove']){
  const f=fixture();await f.save();let release,started;const waiting=new Promise(r=>started=r);let calls=0;
  f.service.pictureGenerator=async({onStage})=>{await onStage('planning');if(++calls===2){await onStage('rendering');started();await new Promise(r=>release=r);}return{status:'candidate',bytes:png,image,plan:{study_only:false}};};
  const job=(await f.start()).body;await f.service.pictures.process();const pending=f.service.pictures.process();await waiting;
  const response=await f.call('POST','/teacher/pictures/jobs/'+job.id+'/'+action,{word:'microscope',...(action==='approve'?{expectedVersion:1}:{})});assert.equal(response.status,200);
  release();await pending;const done=(await f.call('GET','/teacher/pictures/jobs/'+job.id)).body;assert.equal(done.entries[0].status,action==='approve'?'approved':'removed');
 }
});
test('approving or removing between entries preserves background scheduling',async()=>{
 for(const action of ['approve','remove']){
  const f=fixture();await f.save();let calls=0;f.service.pictureGenerator=async()=>{calls++;return{status:'candidate',bytes:png,image,plan:{study_only:false}};};
  const job=(await f.start()).body;await f.service.pictures.process();
  await f.call('POST','/teacher/pictures/jobs/'+job.id+'/'+action,{word:'microscope',...(action==='approve'?{expectedVersion:1}:{})});
  assert.notEqual(f.service.one('SELECT due FROM picture_jobs WHERE id=?',job.id).due,null);await f.service.pictures.process();assert.equal(calls,2);
 }
});
test('pictures use vocabulary sentences by default and generate fresh scenes without a vocabulary sentence',async()=>{
 const f=fixture();f.pack.words[0].spelling={sentence:'We used a microscope to examine a leaf.',pronunciation:''};await f.save();let seen;
 f.service.pictureGenerator=async({entry})=>{seen=entry.example;return{status:'candidate',bytes:png,image,plan:{study_only:false}};};
 const job=(await f.start({maxPictures:1})).body;await f.service.pictures.process();assert.equal(seen,'','No vocabulary example means a fresh scene, even if spelling has a sentence.');
 f.pack.version=2;f.pack.words[0].vocabulary.examples=['We used a microscope to examine a drop of pond water.'];assert.equal((await f.call('POST','/teacher/sets',{pack:f.pack,expectedVersion:1,deferAudio:true})).status,200);
 assert.equal((await f.call('POST','/teacher/pictures/jobs/'+job.id+'/approve',{word:'microscope',expectedVersion:2})).status,409);
 const next=(await f.start({maxPictures:1})).body;await f.service.pictures.process();assert.equal(seen,f.pack.words[0].vocabulary.examples[0]);assert.equal(next.entries.length,1);
});
test('teacher regeneration feedback accepts ordinary multiline notes',async()=>{
 const f=fixture();await f.save();assert.equal((await f.start({feedback:'Show the leaf clearly.\nUse fewer background objects.'})).status,200);
});
test('study-only rules are rechecked when display changes, and active candidates survive cleanup',async()=>{
 const f=fixture();await f.save();f.service.pictureGenerator=async()=>({status:'candidate',bytes:png,image,plan:{study_only:true}});const job=(await f.start({maxPictures:1})).body;await f.service.pictures.process();
 f.advance(8*86400000);await f.service.media.cleanup();assert.equal(f.objects.size,1);
 const approved=await f.call('POST','/teacher/pictures/jobs/'+job.id+'/approve',{word:'microscope',expectedVersion:1});assert.equal(approved.status,200);assert.equal(approved.body.pack.media.display,'study');
 const pack=structuredClone(approved.body.pack);pack.version++;pack.media.display='practice';const rejected=await f.call('POST','/teacher/sets',{pack,expectedVersion:2,deferAudio:true});assert.equal(rejected.status,400);assert.equal(rejected.body.error.code,'picture_study_only');
});

test('pictures use direct OpenAI first and expose only their own credit checkpoint',async()=>{
 const f=fixture();await f.save();const config=(await f.call('GET','/teacher/pictures/config')).body;
 assert.equal(config.routing.activeProvider,'openai');assert.equal(config.balance.remainingNanoUsd,null);
 await f.call('PUT','/teacher/usage',{manualBalanceUsd:10});
 assert.equal((await f.call('GET','/teacher/pictures/config')).body.balance.remainingNanoUsd,10000000000);
 let seen;f.service.pictureGenerator=async args=>{seen=await args.getTarget();await args.onStage('planning',{provider:seen.provider,model:'gpt-6.2-sol'});return {status:'needs_clarification',message:'Clarify.'};};
 await f.start();await f.service.pictures.process();assert.equal(seen.provider,'openai');assert.equal(seen.key,'synthetic-direct-key');
 assert.equal(f.service.one('SELECT provider FROM ai_usage').provider,'openai');
});
test('picture route obeys confirmed exhaustion and existing backup preference',async()=>{
 const f=fixture();const identity=await f.service.accounts.authenticate({role:'teacher',teacherId:'operator',isAdmin:true});
 f.service.markOpenAIExhausted(identity);
 assert.equal((await f.call('GET','/teacher/pictures/config')).body.routing.activeProvider,'openrouter');
 await f.call('PUT','/teacher/usage',{fallbackEnabled:false});
 assert.equal((await f.call('GET','/teacher/pictures/config')).body.keyConfigured,false);
 const g=fixture({OPENAI_API_KEY:undefined});assert.equal((await g.call('GET','/teacher/pictures/config')).body.keyConfigured,false);
});

async function pendingPicture(f,options={}) {
 await f.save();
 f.service.pictureGenerator=async()=>({status:'candidate',bytes:png,image,plan:{study_only:true}});
 const started=await f.start(options);
 assert.equal(started.status,200);
 await f.service.pictures.process();
 return '/teacher/pictures/jobs/'+started.body.id;
}
const reviews=async f=>(await f.call('GET','/teacher/pictures/jobs?setId='+f.pack.id)).body;
const approval={word:'microscope',expectedVersion:1};
for(const action of ['approve','remove'])test('finished candidate survives cancellation and can persist '+action,async()=>{
 const f=fixture(),path=await pendingPicture(f);
 await f.call('POST',path+'/cancel',{});
 const act=()=>f.call('POST',path+'/'+action,action==='approve'?approval:{word:'microscope'});
 assert.equal((await act()).status,200);
 await f.service.pictures.process();
 const {body}=await f.call('GET',path);
 assert.equal(body.status,'cancelled');
 assert.deepEqual(body.entries.map(e=>e.status),[action==='approve'?'approved':'removed','removed']);
 assert.equal((await act()).status,200);
 assert.equal((await reviews(f)).reviews.length,0);
 assert.equal(f.service.accounts.readSet('operator',f.pack.id).pack.words[0].image?.id,action==='approve'?image.id:undefined);
});
test('bulk skips pending pictures, failed replacement preserves review outside recent history, discard is final',async()=>{
 const f=fixture(),path=await pendingPicture(f,{maxPictures:1});
 assert.equal((await f.start({replaceWords:['microscope'],missingOnly:true},'inline-repeat')).status,400);
 const second=await f.start({},'next-request');
 assert.deepEqual(second.body.entries.map(e=>e.word),['cooperation']);
 await f.service.pictures.process();
 assert.equal((await f.start({},'third-request')).status,400);
 f.service.pictureGenerator=async()=>{throw Error('simulated failure');};
 for(let i=0;i<31;i++){
  f.advance(1000);
  const word=i?'cooperation':'microscope';
  const choice=(await reviews(f)).reviews.find(item=>item.entry.word===word);
  assert.equal((await f.start({replaceWords:[word],reviewJobId:choice.jobId})).status,200);
  await f.service.pictures.process();
 }
 const result=await reviews(f);
 assert.equal(result.jobs.length,30);
 assert(!result.jobs.some(j=>path.endsWith(j.id)));
 assert.equal(result.reviews.find(r=>r.entry.word==='microscope').jobId,path.split('/').pop());
 assert.equal((await f.call('POST',path+'/remove',{word:'microscope'})).status,200);
 assert.equal((await f.call('POST',path+'/approve',approval)).status,400);
 assert.deepEqual((await reviews(f)).reviews.map(r=>r.entry.word),['cooperation']);
});
test('review expires precisely at 30 days, missing assets cannot be approved',async()=>{
 for(const reason of ['expired','missing']){
  const f=fixture(),path=await pendingPicture(f,{maxPictures:1});
  f.advance(30*86400000-1);
  const [choice]=(await reviews(f)).reviews;
  assert.equal(choice.entry.status,'candidate');
  assert.equal(choice.entry.expiresAt,f.service.now()+1);
  if(reason==='expired')f.advance(1);
  else {
   f.objects.clear();
   assert.equal((await f.call('POST',path+'/approve',approval)).status,409);
  }
  for(let i=0;i<2;i++){
   const [item]=(await reviews(f)).reviews;
   assert.equal(item.entry.status,reason);assert(!item.entry.image);
   assert.equal((await f.call('POST',path+'/approve',approval)).status,409);
   if(reason==='expired')f.advance(1);
  }
 }
});
test('study-only restriction and job acceptance roll back with set on write failure',async()=>{
 const f=fixture(),path=await pendingPicture(f,{maxPictures:1});
 f.db.exec("CREATE TRIGGER stop_rule BEFORE INSERT ON picture_rules BEGIN SELECT RAISE(ABORT,'stop'); END");
 assert.equal((await f.call('POST',path+'/approve',approval)).status,500);
 assert.equal(f.service.accounts.readSet('operator',f.pack.id).pack.version,1);
 assert.equal((await f.call('GET',path)).body.entries[0].status,'candidate');
});

test('twenty retained assets read twenty job rows in one pass',async()=>{
 const f=fixture();await f.save();
 for(let i=0;i<20;i++){
  const bytes=samplePng(i),id=createHash('sha256').update(bytes).digest('hex');
  f.service.pictureGenerator=async()=>({status:'candidate',bytes,image:{...image,id,hash:id,size:bytes.length}});
  const [prior]=(await reviews(f)).reviews;
  assert.equal((await f.start({replaceWords:['microscope'],reviewJobId:prior?.jobId})).status,200);
  await f.service.pictures.process();f.advance(1000);
 }
 f.advance(8*86400000);
 const s=f.service,rows=s.rows.bind(s),reads=[];
 s.rows=(sql,...args)=>{const data=rows(sql,...args);if(sql.includes('FROM picture_jobs'))reads.push(data.length);return data;};
 await s.media.cleanup();assert.equal(f.objects.size,20);assert.deepEqual(reads,[20]);
});
test('duplicate alarms and a restarted worker keep independent work scheduled after a partial failure',async()=>{
 const f=fixture(),s=f.service;await f.save();await f.start({maxPictures:1});
 let calls=0,alarm,release;
 s.storage.setAlarm=async time=>{alarm=time;};
 s.pictureGenerator=async({onStage})=>{calls++;await onStage('rendering');await new Promise(r=>release=r);return {status:'candidate',bytes:png,image};};
 s.sql.exec("UPDATE teacher_audio_queue SET due=?",s.now());
 let attempts=0;
 s.accounts.processQueue=async()=>{attempts++;throw Error('interrupted recording');};
 const first=s.runScheduledWork();
 while(!release)await new Promise(r=>setImmediate(r));
 await assert.rejects(s.runScheduledWork(),/interrupted recording/);
 assert.equal(calls,1);assert.ok(attempts>=2);assert.ok(alarm<=s.now()+1000);
 f.advance(11*60000);
 const restarted=new VocabularyService(s.storage,f.env,{now:()=>s.now()});
 restarted.pictureGenerator=s.pictureGenerator;
 let recovered=false;
 restarted.accounts.processQueue=async()=>{recovered=true;s.sql.exec("UPDATE teacher_audio_queue SET due=NULL");};
 await restarted.runScheduledWork();assert(recovered);assert.equal(calls,1);
 assert.equal((await reviews(f)).jobs[0].entries[0].status,'uncertain');
 release();await assert.rejects(first,/interrupted recording/);
 assert.equal((await reviews(f)).jobs[0].entries[0].status,'uncertain');
});

test('an old tab cannot replace a pending choice without identifying the review it saw',async()=>{
 const f=fixture(),path=await pendingPicture(f,{maxPictures:1});
 const input={replaceWords:['microscope']};
 assert.equal((await f.start(input,'old-tab')).status,409);
 assert.equal((await f.start({...input,reviewJobId:'different'},'stale-tab')).status,409);
 assert.equal((await f.start({...input,reviewJobId:path.split('/').pop()},'confirmed')).status,200);
});

test('a newer unconfirmed replacement stays protected through expiry of an earlier candidate',async()=>{
 const f=fixture(),path=await pendingPicture(f,{maxPictures:1});
 const firstId=path.split('/').pop();f.advance(1000);
 const input={replaceWords:['microscope']};
 const replacement=await f.start({...input,reviewJobId:firstId},'first-replacement');
 assert.equal(replacement.status,200);
 f.service.pictureGenerator=async()=>{throw Object.assign(Error('unconfirmed'),{code:'picture_uncertain'});};
 await f.service.pictures.process();
 const [choice]=(await reviews(f)).reviews;
 assert.equal(choice.jobId,firstId);assert.equal(choice.entry.status,'candidate');
 assert.equal(choice.entry.uncertainJobId,replacement.body.id);
 assert.equal((await f.start({...input,reviewJobId:firstId},'stale-confirmation')).status,409);
 f.advance(30*86400000);
 assert.equal((await reviews(f)).reviews[0].entry.status,'uncertain');
 assert.equal((await f.start({...input,missingOnly:true},'implicit')).status,400);
 assert.equal((await f.start({...input,reviewJobId:replacement.body.id},'confirmed')).status,200);
});

test('interrupted legacy study-only approval stays restricted through save, publication and rollback',async()=>{
 const f=fixture(),previous=process.env.WORDLAB_PREVIOUS;
 const old=previous?(await import(pathToFileURL(resolve(previous,'worker/service.mjs')))).VocabularyService:null;
 if(old)f.use(old);
 const path=await pendingPicture(f,{maxPictures:1});
 if(old)f.service.scheduleAudio=async()=>{throw Error('interrupted after save');};
 const result=await f.call('POST',path+'/approve',approval);
 assert.equal(result.status,old?500:200);
 if(!old)f.db.exec('DELETE FROM picture_rules');
 const pack=f.service.accounts.readSet('operator',f.pack.id).pack;
 assert.equal(pack.version,2);assert.equal(pack.words[0].image.id,image.id);
 assert.equal(f.db.prepare('SELECT count(*) n FROM picture_rules').get().n,0);
 f.use(VocabularyService);
 const changed={...pack,version:3,media:{display:'practice',tests:true}};
 const unsafe=()=>f.call('POST','/teacher/sets',{pack:changed,expectedVersion:2,deferAudio:true});
 assert.equal((await unsafe()).body.error?.code,'picture_study_only');
 const publication=await f.call('POST','/admin/publish',{pack:changed,mode:'vocabulary',visibility:'public'});
 assert.equal(publication.body.error?.code,'picture_study_only');
 assert.equal(f.service.accounts.readSet('operator',f.pack.id).pack.version,2);
 if(old)f.use(old);
 assert.equal((await unsafe()).body.error?.code,'picture_study_only');
});
