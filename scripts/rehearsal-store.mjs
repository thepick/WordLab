// One disposable SQLite store, with replaceable Worker code. All provider calls are synthetic.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export const baseline='c64b61fb4dbf3fef1e68c89bec15e0ec70db8dc9';
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function manifest(root,previous=false){
 const data=JSON.parse(readFileSync(resolve(root,'release.json')));
 if(previous)assert.equal(data.buildId,'3fe18851a806','Supply an original WordLab export');
 for(const [file,digest] of Object.entries(data.assets))
  assert.equal(hash(readFileSync(resolve(root,file))),digest,file);
 return data;
}
export function rehearsal(previous,origin='http://127.0.0.1:49172'){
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
 let service,clock=Date.now(),version;
 const secret='local-only-disposable-operator-password';
 const blocked=[],calls={speech:0,text:0,pictures:0},responses=[];
 const reject=async()=>{blocked.push('unexpected provider');throw Error('External provider blocked');};
 const env={ADMIN_AUTH_SECRET:secret,SESSION_SIGNING_SECRET:'synthetic-compatibility-signing-secret',AI_ENABLED:'true',AUDIO_ENABLED:'true',
  OPENAI_ENABLED:'true',OPENAI_API_KEY:'fixture',ALLOWED_ORIGINS:origin,WORDLAB_IMAGES:{put:reject,get:reject,delete:reject}};
 async function use(name){
  const root=name==='old'?previous:'.';
  const {VocabularyService}=await import(pathToFileURL(resolve(root,'worker/service.mjs')));
  version=name;
  service=new VocabularyService(storage,env,{now:()=>clock,fetcher:async({words})=>{
   calls.text++;
   return {tokens:100,records:words.map(word=>({word,definition:'A type of cloth.',partOfSpeech:'noun',
    examples:['The tailor worked with the '+word+'.','We cut the '+word+' to the right size.'],
    clozeQuestions:Array.from({length:5},(_,i)=>({sentence:'The tailor used the _____ for project '+i+'.',answer:word,explanation:'It is a kind of cloth.'})),
    meaningDistractors:['A tool for digging.','A large building.','A pair of socks.'],acceptedSpellings:[]}))};
  },speechFetcher:async()=>{
   const wav=readFileSync('demo-audio/matter-mixed/words/solid.wav');
   wav.writeUInt16LE(++calls.speech,wav.length-2);return wav;
  }});
  service.pictureGenerator=async()=>{calls.pictures++;throw Error('No pictures in rehearsal');};
  service.connectionFetcher=reject;
  service.origins.add(origin);
 }
 async function handle(request){
  const result=await service.fetch(request);
  const url=new URL(request.url),row={server:version,method:request.method,path:url.pathname,status:result.status};
  if(result.headers.get('content-type')?.includes('json')){
   const data=await result.clone().json();
   row.fields=Object.keys(data).sort();
   if(data.pack)row.pack={version:data.pack.version,v:data.pack.v,words:data.pack.words.length};
   if(data.status)row.state=data.status;
   if(data.error)row.code=data.error.code;
   if(data.reviews)row.reviews=data.reviews.length;
  }
  responses.push(row);
  return result;
 }
 async function api(method,path,body,key){
  const response=await handle(new Request(origin+'/api'+path,{method,headers:{Origin:origin,Authorization:'Bearer '+secret,
    ...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{})}));
  const data=await response.json();return {status:response.status,data};
 }
 const schema=()=>db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all();
 return {db,use,handle,api,schema,secret,responses,calls,blocked,advance:ms=>{clock+=ms;},get service(){return service;}};
}
