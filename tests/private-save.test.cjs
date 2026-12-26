const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture(){
 const context=vm.createContext({document:{body:{dataset:{entry:'teacher'}}},location:{hostname:'localhost'},GenerationSettings:require('../src/generation-settings.js'),
  state:{lists:[]},$:()=>({}),calls:[],loadVocabulary:async l=>l.rows,outputPack:(l,words)=>({id:l.id,version:l.packVersion,words}),
  ensureTeacherImages:async()=>{},save:()=>true,status(){},selectedList:()=>context.state.lists[0]});
 const run=code=>vm.runInContext(code,context);
 for(const name of ['set-workspace','set-storage','private-storage','teacher']){
  const file='src/'+name+'.js';run(fs.readFileSync(file,'utf8'));
 }
 run(`ai.token='A';ai.root='https://test.invalid';ai.role='teacher';renderPrivateAudio=watchPrivateAudio=teacherStatus=()=>{};
 const list={id:'same',rows:[{word:'solid'}],packVersion:2,remoteVersion:1,updatedAt:'now'};
 state.lists.push(list);
 let remote;
 service=async (path,options)=>{
  calls.push(path);
  if(options.method==='POST'){remote=options.body.pack;throw Error('lost response');}
  return {pack:remote,audioStatus:{ready:1}};
 };`);
 return {run,context};
}
test('lost private acknowledgment reads back exact snapshot before any retry',async()=>{
 const {run,context}=fixture();
 await run('autosaveTeacherSet(list)');
 assert.deepEqual(context.calls,['/teacher/sets','/teacher/sets/same']);
 assert.equal(run('list.remoteVersion'),2);
});
test('same version with different words is a conflict, never a successful save',async()=>{
 const {run}=fixture();
 run("const base=service;service=async(...args)=>{const v=await base(...args);v.pack={...v.pack,words:[{word:'liquid'}]};return v;}");
 await assert.rejects(run('autosaveTeacherSet(list)'),/Export/);
 assert.equal(run('list.remoteVersion'),1);assert.equal(run('list.remoteConflict'),true);
});
test('defer import audio until clips uploaded, then refresh without generating',async()=>{
 const {run,context}=fixture();
 run(`list.archiveAudio=[{}];service=async(path,{body})=>{calls.push(body.deferAudio);return {pack:body.pack}};
 uploadImportedAudio=async()=>{calls.push('uploaded');return {audioStatus:{ready:1}}};`);
 await run('autosaveTeacherSet(list)');
 assert.deepEqual(context.calls,[true,'uploaded']);assert.equal(run('list.audioStatus.ready'),1);
});
test('another edit waits for read-back after both save and first probe lose their replies',async()=>{
 const {run,context}=fixture();
 run(`let count=0;
 service=async(path,options)=>{
  calls.push(path);
  if(options.method==='POST'){
   if(!remote){remote=options.body.pack;throw Error('lost');}
   if(options.body.expectedVersion!==remote.version)throw Error('stale');
   return {pack:options.body.pack};
  }
  if(++count===1)throw Error('offline');
  return {pack:remote};
 };`);
 await assert.rejects(run('autosaveTeacherSet(list)'),/unconfirmed/);
 await run("list.packVersion=3;list.updatedAt='new';list.rows=[{word:'liquid'}];autosaveTeacherSet(list)");
 assert.deepEqual(context.calls,['/teacher/sets','/teacher/sets/same','/teacher/sets/same','/teacher/sets']);
 assert.equal(run('list.remoteVersion'),3);
});

test('a full local store keeps the prior pointer and asks the teacher to copy the unsaved draft',async()=>{
 const {run}=fixture();
 run(`list.vocabKey='before';
 vocabularyRevision=()=>({});sameVocabularyRevision=()=>true;newListId=()=> 'new';
 getStore=async()=>({put:async()=>{throw Object.assign(Error('full'),{name:'QuotaExceededError'})}})`);
 await assert.rejects(run('saveLocal({list,records:[]})'),/Copy your unsaved draft/);
 assert.equal(run('list.vocabKey'),'before');
});
