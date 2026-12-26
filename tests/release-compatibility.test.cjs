const test=require('node:test'),assert=require('node:assert/strict');
const previous=process.env.WORDLAB_PREVIOUS;
async function fixture(t){
 const {rehearsal,manifest}=await import('../scripts/rehearsal-store.mjs');
 if(previous)manifest(previous,true);
 const f=rehearsal(previous);t.after(()=>{f.db.close();assert.deepEqual(f.blocked,[]);});
 await f.use(previous?'old':'new');
 return f;
}
test('a retained private set, queued job and completed receipt survive a Worker change',async t=>{
 const f=await fixture(t),schema=f.schema();
 const pack={kind:'spellingcoach-pack',v:1,id:'retained-set',version:1,name:'Lesson',words:[{word:'Moon',vocabulary:null}]};
 assert.equal((await f.api('POST','/teacher/sets',{pack,expectedVersion:0})).status,200);
 const created=await f.api('POST','/generate',{words:['textile']},'before-change');
 assert.equal(created.status,201);
 const path='/jobs/'+created.data.id;
 await f.use('new');assert.deepEqual(f.schema(),schema);
 assert.equal((await f.api('GET',path)).data.counts.pending,1);
 const result=await f.api('POST',path+'/step');
 assert.equal(result.data.status,'complete');
 await f.service.accounts.processQueue();
 assert.equal(f.calls.speech,1);
 const saved=await f.api('POST','/teacher/sets',{pack:{...pack,name:'Newer edit',version:2},expectedVersion:1});
 assert.equal(saved.status,200);
 await f.use(previous?'old':'new');
 const after=await f.api('GET','/teacher/sets/'+pack.id);
 assert.equal(after.data.pack.name,'Newer edit');
 assert.equal(after.data.audioStatus.ready,1);
 assert.deepEqual((await f.api('POST',path+'/step')).data.words,result.data.words);
 assert.equal(f.calls.text,1);
 assert.equal((await f.api('GET','/teacher/usage')).data.periods.total.requests,2);
 assert.deepEqual(f.schema(),schema);
});
test('reverting during a paid dispatch must not turn an expired lease into a second bill',async t=>{
 const f=await fixture(t);await f.use('new');
 const job=await f.api('POST','/generate',{words:['textile'],target:'set-one'},'active-request');
 const path='/jobs/'+job.data.id;
 let release,started;
 const sent=new Promise(resolve=>started=resolve);
 f.service.fetcher=async()=>{f.calls.text++;started();await new Promise(resolve=>release=resolve);throw Error('lost result');};
 const running=f.api('POST',path+'/step');
 await Promise.race([sent,running.then(()=>assert.fail('provider did not start'))]);
 try{
  for(const key of ['active-request','second-tab']){
   const duplicate=await f.api('POST','/generate',{words:['textile'],target:'set-one'},key);
   assert.equal(duplicate.data.status,'processing');
   assert.deepEqual(duplicate.data,(await f.api('GET',path)).data);
  }
  await f.use(previous?'old':'new');f.advance(120000);
  const held=await f.api('POST',path+'/step');
  assert.equal(f.calls.text,1);
  assert.equal(held.data.manualPause,true);assert.match(held.data.message,/charg|credits/i);
 }finally{release();await running;}
});

test('the new client sends target binding only to a server that accepts it',async t=>{
 const f=await fixture(t);
 const vm=require('node:vm'),source=require('node:fs').readFileSync('src/generation.js','utf8');
 for(const name of previous?['old','new']:['new']){
  await f.use(name);
  const config=(await f.api('GET','/config')).data;
  const fields=vm.runInNewContext(source+"\ngenerationTarget({id:'local',packId:'published'})",{ai:{role:'teacher',config}});
  assert.equal(fields.target,name==='new'?'published':undefined);
  const reply=await f.api('POST','/generate',{words:['textile'],...fields},'client-'+name);
  assert.equal(reply.status,201);
  assert.equal((await f.api('POST','/jobs/'+reply.data.id+'/cancel')).data.status,'cancelled');
 }
});
