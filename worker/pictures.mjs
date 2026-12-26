import {ApiError,requireInput,shape,shortId} from './validation.mjs';
import {verifyImage} from './media.mjs';
import MediaModel from '../src/media-model.js';
import {PICTURE_MODELS,PICTURE_ESTIMATE_USD} from './picture-provider.mjs';

const LEASE=10*60000,ACTIVE=['queued','planning','rendering','reviewing'];
const fail=(status,code,message)=>{throw new ApiError(status,code,message);};
const json=value=>Response.json(value,{headers:{'Cache-Control':'no-store'}});
const source=(row,context='')=>({word:row.word,definition:row.vocabulary?.definition || '',partOfSpeech:row.vocabulary?.partOfSpeech || '',example:row.vocabulary?.examples?.[0] || '',context,readingLevel:row.vocabulary?.readingLevel || 5});
const signature=(row,context)=>JSON.stringify([row.id || row.word,source(row,context),row.image?.id || null]);
async function body(request) {
 requireInput(/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || ''),'Send a JSON request.');
 const reader=request.body?.getReader();requireInput(reader,'Provide picture settings.');let size=0;const parts=[];
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>24000){await reader.cancel();fail(413,'picture_input','Picture settings are too large.');}parts.push(value);}
 try{const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{fail(400,'picture_input','Check the picture settings.');}
}
export class PictureService {
 constructor(s) {
  this.s=s;this.inFlight=new Set();
  s.sql.exec('CREATE TABLE IF NOT EXISTS picture_jobs (owner TEXT NOT NULL,id TEXT PRIMARY KEY,set_id TEXT NOT NULL,created INTEGER NOT NULL,due INTEGER,value TEXT NOT NULL)');
  s.sql.exec('CREATE INDEX IF NOT EXISTS picture_jobs_owner ON picture_jobs(owner,set_id,created)');
  s.sql.exec('CREATE TABLE IF NOT EXISTS picture_rules (owner TEXT NOT NULL,image TEXT NOT NULL,study_only INTEGER NOT NULL,PRIMARY KEY(owner,image))');
 }
 config(identity){const routing=this.s.aiRouteState(identity);return{enabled:this.s.media.enabled() && this.s.env.PICTURE_GENERATION_ENABLED!=='false',keyConfigured:routing.activeProvider!=='unavailable'||routing.directRecheckDue,routing,balance:this.s.usageTracker.summary(identity).balance,models:PICTURE_MODELS,estimatePerPictureUsd:PICTURE_ESTIMATE_USD,budgetNote:'Estimated API credit use includes planning, artwork, and automatic review. OpenAI credits are used first; enabled OpenRouter backup uses OpenAI models only after confirmed credit exhaustion. Actual credit use may differ. Uncertain requests are never automatically retried.'};}
 read(owner,id){const row=this.s.one('SELECT value FROM picture_jobs WHERE owner=? AND id=?',owner,id);if(!row)fail(404,'not_found','This picture job is unavailable.');return JSON.parse(row.value);}
 write(job,due=null){this.s.sql.exec('UPDATE picture_jobs SET value=?,due=? WHERE owner=? AND id=?',JSON.stringify(job),due,job.owner,job.id);}
 writeEntry(job,entry,due,review=false) {
  const current=this.read(job.owner,job.id);if(!review&&(current.status==='cancelled'||current.entries.some(e=>e.word===entry.word&&e.status==='uncertain')))return current;
  current.entries=current.entries.map(row=>row.word===entry.word?entry:row);
  if(current.status==='cancelled'){this.write(current);return current;}
  current.status=current.entries.some(row=>['planning','rendering','reviewing'].includes(row.status))?'running':current.entries.some(row=>row.status==='queued')?'queued':'complete';
  const next=due!==undefined?due:current.status==='queued'?this.s.now():current.status==='running'?this.s.now()+LEASE:null;
  this.write(current,next);return current;
 }
 detail(job){const {owner,keyRevision,identity,requestKey,fingerprint,...safe}=job;return{...safe,requestId:requestKey || null,entries:job.entries.map(({snapshot,input,usageIds,...entry})=>entry)};}
 context(record){return record?.generationSettings?.context || '';}
 // Finished reviews are independent of the most recent 30 attempts.
 reviewState(identity,setId,now=this.s.now()) {
  const s=this.s,owner=identity.teacherId,record=s.accounts.readSet(owner,setId);
  const result=new Map();
  if(!record || !s.accounts.unchanged(identity))return result;
  const words=new Map(record.pack.words.map(row=>[row.word,row])),seen=new Set();
  for(const row of s.rows('SELECT created,value FROM picture_jobs WHERE owner=? AND set_id=? ORDER BY created DESC,rowid DESC',owner,setId)){
   const job=JSON.parse(row.value);
   for(const entry of job.entries){
    const word=entry.word;
    if(seen.has(word)||entry.cancelled||!['candidate','approved','removed','uncertain'].includes(entry.status))continue;
    if(entry.status==='uncertain'){
     if(!result.has(word))result.set(word,{jobId:job.id,entry:{word,status:'uncertain',message:entry.message}});
     continue;
    }
    seen.add(word);
    if(entry.status!=='candidate')continue;
    const term=words.get(word),expiresAt=row.created+30*86400000;
    let status='candidate',message;
    if(!term || signature(term,this.context(record))!==entry.snapshot || job.keyRevision!==identity.keyRevision){
     status='stale';message='The term or account changed. Generate a new picture.';
    }else if(now>=expiresAt){
     status='expired';message='Review expired. Generate a new picture.';
    }else if(!entry.image || s.media.asset(owner,entry.image.id)?.state!=='ready'){
     status='missing';message='Picture unavailable. Generate a new picture.';
    }
    const safe=status==='candidate'?this.detail({...job,entries:[entry]}).entries[0]:{word,status,message};
    // The older picture can still be approved, but only the newer request can be retried.
    const uncertainJobId=result.get(word)?.jobId;
    if(uncertainJobId && status!=='candidate')continue;
    result.set(word,{jobId:job.id,entry:{...safe,expiresAt,...(uncertainJobId?{uncertainJobId}:{})}});
   }
  }
  return result;
 }
 requireCandidate(identity,job,word){
  const current=this.reviewState(identity,job.setId).get(word);
  if(current?.jobId!==job.id||current.entry.status!=='candidate')
   fail(409,'picture_stale',current?.entry.message || 'This picture is unavailable. Refresh the set to review current pictures.');
 }
 check(identity,job,entry) {
  if(!this.s.accounts.unchanged(identity)||identity.keyRevision!==job.keyRevision)fail(409,'picture_stale','Your account or provider keys changed. Generate again with the current settings.');
  const latest=this.read(job.owner,job.id);
  if(latest.entries.some(e=>e.word===entry.word&&e.status==='uncertain'))fail(409,'picture_uncertain','This request has already timed out.');
  if(latest.status==='cancelled')fail(409,'picture_cancelled','Picture generation was canceled.');
  const record=this.s.accounts.readSet(job.owner,job.setId),row=record?.pack.words.find(r=>r.word===entry.word);
  if(!row || signature(row,this.context(record))!==entry.snapshot)fail(409,'picture_stale','This word or its meaning changed. Generate its picture again.');
  return{record,row};
 }
 checkedOwners=new Set();
 recoverStudyRules(owner) {
  // The previous Worker saved the image before recording its restriction. Recover
  // affirmative evidence only, once per owner per instance, outside a rejected edit.
  if(this.checkedOwners.has(owner))return;
  this.s.sql.exec(`INSERT INTO picture_rules (owner,image,study_only)
   SELECT j.owner,json_extract(e.value,'$.image.id'),1
   FROM picture_jobs j,json_each(j.value,'$.entries') e
   WHERE j.owner=? AND json_extract(e.value,'$.plan.study_only')=1
    AND json_extract(e.value,'$.image.id') IS NOT NULL
   ON CONFLICT(owner,image) DO UPDATE SET study_only=1 WHERE study_only=0`,owner);
  this.checkedOwners.add(owner);
 }
 rules(pack,owner) {
  if(pack.media?.display==='hidden' || pack.media?.display==='study')return;
  for(const row of pack.words)if(row.image && this.s.one('SELECT study_only FROM picture_rules WHERE owner=? AND image=?',owner,row.image.id)?.study_only)
   fail(400,'picture_study_only','This picture needs Study only. Change image display or remove the picture before allowing practice.');
 }
 async start(identity,input,requestKey) {
  requireInput(shape(input,['setId','expectedVersion','replaceWords','feedback','missingOnly','reviewJobId','maxPictures','maxCostUsd']) && shortId(input.setId) && Number.isSafeInteger(input.expectedVersion),'Choose a saved set.');
  const {maxPictures,maxCostUsd}=input;
  requireInput(maxPictures===undefined || Number.isInteger(maxPictures)&&maxPictures>=1&&maxPictures<=200,'Choose a picture limit from 1 to 200.');
  requireInput(maxCostUsd===undefined || typeof maxCostUsd==='number'&&maxCostUsd>0&&maxCostUsd<=100,'Choose a positive estimated credit allowance up to 100 USD.');
  requireInput(input.feedback===undefined || typeof input.feedback==='string'&&input.feedback.length<=1000&&!/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input.feedback),'Use plain text feedback of up to 1,000 characters.');
  requireInput(input.replaceWords===undefined || Array.isArray(input.replaceWords)&&input.replaceWords.length>0&&input.replaceWords.length<=200&&input.replaceWords.every(w=>typeof w==='string'&&w.length<=80),'Choose words to replace explicitly.');
  requireInput(!requestKey || /^[a-zA-Z0-9_.:-]{1,100}$/.test(requestKey),'Use a valid request identifier.');
  const owner=identity.teacherId,fingerprint=JSON.stringify(input),s=this.s;
  const result=s.atomic(()=>{
   if(!s.accounts.unchanged(identity))fail(409,'picture_stale','Your account changed. Reload and try again.');
   const prior=requestKey&&s.one("SELECT value FROM picture_jobs WHERE owner=? AND json_extract(value,'$.requestKey')=?",owner,requestKey);
   const old=prior&&JSON.parse(prior.value);if(old){if(old.fingerprint!==fingerprint)fail(409,'picture_request_conflict','This request identifier was already used for different picture settings.');return old;}
   const cfg=this.config(identity);if(!cfg.enabled)fail(503,'pictures_disabled','Picture generation is unavailable. Existing pictures remain usable.');
   if(!cfg.keyConfigured)fail(400,'picture_key_required','Connect your OpenAI key or configure credit-exhaustion backup in Teacher settings → API keys.');
   const record=s.accounts.readSet(owner,input.setId);if(!record || record.pack.version!==input.expectedVersion)fail(409,'picture_set_changed','Save this set and reopen it before generating pictures.');
   if(s.one('SELECT 1 FROM picture_jobs WHERE owner=? AND due IS NOT NULL LIMIT 1',owner))fail(409,'picture_active','Finish or cancel your current picture job first.');
   const replace=new Set(input.replaceWords || []);requireInput([...replace].every(w=>record.pack.words.some(r=>r.word===w)),'A selected word is no longer in this set.');
   requireInput(input.missingOnly===undefined||typeof input.missingOnly==='boolean','Check picture selection.');
   requireInput(input.reviewJobId===undefined||shortId(input.reviewJobId),'Check the current picture review.');
   const explicit=replace.size&&!input.missingOnly;
   const reviews=this.reviewState(identity,input.setId);
   if(explicit)for(const word of replace){
    const choice=reviews.get(word);
    if((input.reviewJobId || ['candidate','uncertain'].includes(choice?.entry.status)) && input.reviewJobId!==(choice?.entry.uncertainJobId||choice?.jobId))
     fail(409,'picture_review_changed','Picture status changed. Save your edits, refresh pictures and review the current result before replacing it.');
   }
   const selected=record.pack.words.filter(r=>(!replace.size||replace.has(r.word)) &&
    (explicit||!r.image&&!['candidate','uncertain'].includes(reviews.get(r.word)?.entry.status)));
   const rows=maxPictures===undefined?selected:selected.slice(0,maxPictures);
   requireInput(rows.length,'This selection already has pictures. Choose an individual picture to regenerate.');
   const reservedCostUsd=maxCostUsd===undefined?undefined:Math.round(rows.length*PICTURE_ESTIMATE_USD*1e6)/1e6;
   requireInput(maxCostUsd===undefined || reservedCostUsd<=maxCostUsd,'The credit reservation exceeds your allowance. Choose fewer pictures or increase the credit allowance.');
   const context=this.context(record),job={id:crypto.randomUUID(),owner,setId:input.setId,created:s.now(),status:'queued',keyRevision:identity.keyRevision,identity:{role:'teacher',teacherId:owner,...(identity.isAdmin?{isAdmin:true}:{epoch:identity.epoch})},requestKey:requestKey || null,fingerprint,maxCostUsd,reservedCostUsd,models:PICTURE_MODELS,entries:rows.map(row=>({word:row.word,status:row.vocabulary?.definition?'queued':'needs_clarification',...(row.vocabulary?.definition?{}:{message:'Add the intended definition or textbook context, then generate this word again.'}),snapshot:signature(row,context),input:source(row,context)})),feedback:input.feedback || ''};
   if(!job.entries.some(e=>e.status==='queued'))job.status='complete';
   s.sql.exec('INSERT INTO picture_jobs VALUES (?,?,?,?,?,?)',owner,job.id,job.setId,job.created,job.status==='queued'?s.now():null,JSON.stringify(job));return job;
  });
  await s.scheduleNextWork();return this.detail(result);
 }
 async process() {
  const s=this.s,now=s.now();
  const row=s.one('SELECT * FROM picture_jobs WHERE due IS NOT NULL AND due<=? ORDER BY created LIMIT 1',now);if(!row || this.inFlight.has(row.id))return;
  let job=JSON.parse(row.value);if(job.status==='cancelled'){this.write(job);return;}
  const interrupted=job.entries.find(e=>['planning','rendering','reviewing'].includes(e.status));
  if(interrupted){interrupted.status='uncertain';interrupted.message='The previous paid request could not be confirmed. It will not be retried automatically.';}
  const entry=job.entries.find(e=>e.status==='queued');if(!entry){job.status='complete';this.write(job);await s.scheduleNextWork();return;}
  this.inFlight.add(job.id);job.status='running';entry.status='planning';this.write(job,now+LEASE);
  const receiptIds=[];let identity;
  try {
   await s.scheduleNextWork();
   identity=await s.accounts.authenticate(job.identity);this.check(identity,job,entry);
   let claim=s.claimDirectRecheck(identity),provider=claim?'openai':s.aiRouteState(identity).activeProvider;
   const result=await s.pictureGenerator({entry:entry.input,key:identity.credentials?.openai,fetcher:s.connectionFetcher,feedback:job.feedback,
    getTarget:()=>{this.check(identity,job,entry);if(provider==='openrouter'&&(!s.usageTracker.getSettings(identity).fallbackEnabled||!identity.credentials?.openrouter))fail(503,'picture_key_required','Picture backup is unavailable.');return{provider,key:identity.credentials?.[provider]};},
    onCreditExhausted:()=>{this.check(identity,job,entry);s.markOpenAIExhausted(identity);provider=s.aiRouteState(identity).activeProvider;return provider==='openrouter';},
    onDirectSuccess:()=>{s.confirmDirectRecheck(identity,claim);claim=null;},
    onStage:async(stage,info={})=>{this.check(identity,job,entry);if(!this.config(identity).enabled)fail(503,'pictures_disabled','Picture generation is paused.');entry.status=stage;this.writeEntry(job,entry,s.now()+LEASE);const id=s.usageTracker.begin(identity,'pictures_'+stage,info.provider || provider,info.model || PICTURE_MODELS[stage==='planning'?'planner':stage==='rendering'?'image':'reviewer']);receiptIds.push({id,stage});await s.scheduleNextWork();},
    onUsage:async({usage,stage,rejected,errorCode})=>{const receipt=receiptIds.findLast(r=>r.stage===stage&&!r.finished);if(receipt){s.usageTracker.finish(receipt.id,{usage,rejected,errorCode});receipt.finished=true;}}
   });
   this.check(identity,job,entry);
   entry.plan=result.plan;entry.review=result.review;entry.status=result.status;
   entry.message=result.message || (result.status==='candidate'?'Check the picture and approve it before sharing.':result.status==='needs_clarification'?'Clarify this word’s meaning and generate again.':'The automatic check did not accept this picture.');
   if(result.status==='candidate') {
    const image=MediaModel.validate(result.image);await verifyImage(result.bytes,image);this.check(identity,job,entry);
    const reservation=s.media.start(identity,{images:[image]});const asset=s.media.asset(job.owner,image.id);
    if(asset.state!=='ready')await s.env.WORDLAB_IMAGES.put(asset.object_key,result.bytes,{httpMetadata:{contentType:image.type}});
    this.check(identity,job,entry);
    if(entry.plan?.study_only)s.sql.exec('INSERT OR REPLACE INTO picture_rules VALUES (?,?,1)',job.owner,image.id);
    s.sql.exec("UPDATE image_assets SET state='ready' WHERE owner=? AND id=? AND state<>'deleting'",job.owner,image.id);
    s.sql.exec('DELETE FROM image_imports WHERE owner=? AND id=?',job.owner,reservation.id);
    entry.image=image;
   }
  } catch(error) {
   entry.status=error.code==='picture_stale'?'stale':error.code==='picture_cancelled'?'removed':error.code==='picture_uncertain'?'uncertain':'failed';
   entry.message=entry.status==='stale'?'The word, meaning, or account changed. Generate again using the current set.':entry.status==='uncertain'?'A paid result could not be confirmed. No automatic retry was made.':entry.status==='removed'?'Canceled. Any request already sent may still use credits.':'Picture generation did not complete. Check your OpenAI credits and optional OpenRouter backup, or try this word again.';
   if(error instanceof ApiError && error.code==='image_quota')entry.message=error.message;
  } finally {
   this.inFlight.delete(job.id);
   for(const receipt of receiptIds)if(!receipt.finished)s.usageTracker.finish(receipt.id,{errorCode:entry.status==='uncertain'?'picture_uncertain':'picture_incomplete'});
   this.writeEntry(job,entry);await s.scheduleNextWork();
  }
 }
 async approve(identity,job,input) {
  requireInput(shape(input,['word','expectedVersion','reviewJobId'])&&(input.reviewJobId===undefined||input.reviewJobId===job.id)&&typeof input.word==='string'&&Number.isSafeInteger(input.expectedVersion),'Choose a picture and saved set version.');
  const entry=job.entries.find(e=>e.word===input.word);requireInput(entry?.image && ['candidate','approved'].includes(entry.status),'Generate and review this picture first.');
  const current=this.s.accounts.readSet(job.owner,job.setId);
  if(entry.status==='approved'&&current?.pack.words.some(r=>r.word===entry.word&&r.image?.id===entry.image.id))return this.s.accounts.setDetail(job.owner,current);
  if(!current || current.pack.version!==input.expectedVersion)fail(409,'picture_set_changed','The saved set changed. Reload before approving this picture.');
  if(!await this.s.media.available(job.owner,entry.image.id))fail(409,'picture_missing','Picture unavailable. Generate a new picture.');
  this.requireCandidate(identity,job,entry.word);
  const latest=this.s.accounts.readSet(job.owner,job.setId);
  if(latest?.pack.version!==input.expectedVersion)fail(409,'picture_set_changed','The saved set changed. Reload before approving this picture.');
  const pack=structuredClone(latest.pack);pack.v=2;pack.version++;pack.media??={display:'hidden',tests:false};
  if(entry.plan?.study_only)pack.media={display:'study',tests:false};
  pack.words=pack.words.map(r=>r.word===entry.word?{...r,image:entry.image}:r);
  return this.s.accounts.saveSet(identity,{pack,expectedVersion:current.pack.version},()=>{
  entry.status='approved';entry.message='Saved privately. Update the student link to share this picture.';this.writeEntry(job,entry,undefined,true);
  this.s.sql.exec('INSERT INTO picture_rules VALUES (?,?,?) ON CONFLICT(owner,image) DO UPDATE SET study_only=MAX(study_only,excluded.study_only)',job.owner,entry.image.id,entry.plan?.study_only?1:0);
  });
 }
 async route(request) {
  const url=new URL(request.url),match=url.pathname.match(/^\/api\/teacher\/pictures\/(config|jobs)(?:\/([a-zA-Z0-9-]+)(?:\/(cancel|approve|remove))?)?$/);if(!match)return null;
  const identity=await this.s.principal(request);if(identity.role!=='teacher')fail(403,'forbidden','Teacher access is required.');
  if(!this.s.accounts.unchanged(identity))fail(409,'picture_stale','Your account changed. Sign in again.');
  const [,kind,id,action]=match,method=request.method;
  if(kind==='config'&&!id&&method==='GET')return json(this.config(identity));
  if(kind==='jobs'&&!id){
   if(method==='POST')return json(await this.start(identity,await body(request),request.headers.get('Idempotency-Key')));
   if(method==='GET'){const setId=url.searchParams.get('setId');requireInput(!setId || shortId(setId),'Choose a saved set.');return json({...(setId?{reviews:[...this.reviewState(identity,setId).values()]}:{}),jobs:this.s.rows('SELECT value FROM picture_jobs WHERE owner=?'+(setId?' AND set_id=?':'')+' ORDER BY created DESC,rowid DESC LIMIT 30',identity.teacherId,...(setId?[setId]:[])).map(r=>this.detail(JSON.parse(r.value)))});}
  }
  if(kind==='jobs'&&id){
   const input=method==='POST'&&['approve','remove'].includes(action)?await body(request):null;
   const job=this.read(identity.teacherId,id);
   if(!action&&method==='GET')return json(this.detail(job));
   if(action==='cancel'&&method==='POST'){job.status='cancelled';for(const entry of job.entries)if(ACTIVE.includes(entry.status)){entry.status='removed';entry.cancelled=true;entry.message='Canceled. Requests already sent may still be charged.';}this.write(job);return json(this.detail(job));}
   if(action==='approve'&&method==='POST')return json(await this.approve(identity,job,input));
   if(action==='remove'&&method==='POST'){
    requireInput(shape(input,['word','reviewJobId'])&&(input.reviewJobId===undefined||input.reviewJobId===job.id)&&typeof input.word==='string','Choose a picture.');
    const entry=job.entries.find(e=>e.word===input.word);
    if(entry?.status==='removed')return json(this.detail(job));
    requireInput(entry?.status==='candidate','Only an unattached candidate can be discarded here.');
    if(!await this.s.media.available(job.owner,entry.image.id))fail(409,'picture_missing','Picture unavailable. Generate a new picture.');
  this.requireCandidate(identity,job,entry.word);
    this.recoverStudyRules(job.owner);
    entry.status='removed';entry.message='Candidate discarded.';delete entry.image;
    return json(this.detail(this.writeEntry(job,entry,undefined,true)));
   }
  }
  fail(404,'not_found','This picture operation is unavailable.');
 }
}
