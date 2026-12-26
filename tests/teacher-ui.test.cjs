const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('built pages omit the retired sample list and its bundled content',()=>{
 for(const file of ['index.html','practice/index.html','WordLab v0.2.0.html']){
  const page=fs.readFileSync(file,'utf8');
  assert.doesNotMatch(page,/sample-pack|SAMPLE_PACK|weekly-vocabulary-sample|Try the sample list/);
 }
});

function harness(options={}) {
 const elements = new Map();
 const node=()=>({textContent:'',value:'',hidden:false,checked:false,dataset:{},replaceChildren(){},append(){}});
 const context = vm.createContext({Learning:require('../src/learning.js'),spellingModel:require('../src/spelling.js'),ensureTeacherImages:async()=>{},renderQuestionImage(){},renderStudyImage(){},resetMediaUI(){},GenerationSettings:require('../src/generation-settings.js'),console, URL, URLSearchParams, setTimeout, clearTimeout,
  localStorage:{setItem(){},getItem(){return null;},removeItem(){}},
  $:id => {if (!elements.has(id)) elements.set(id,node()); return elements.get(id);},
  state:{},editorInline:false,isVocabularyDraft:row=>row.vocabulary && row.vocabulary.status!=='approved',
  entryPage:options.entryPage || 'teacher', location:options.location || {origin:'https://example.test'},
  document:{body:{dataset:{entry:options.entryPage || 'teacher'}},createElement:node},
 });
 vm.runInContext(fs.readFileSync('src/service-client.js','utf8'),context);
 for(const dep of ['set-workspace','set-storage','private-storage','sharing','generation'])vm.runInContext(fs.readFileSync('src/'+dep+'.js','utf8'),context);
 vm.runInContext(fs.readFileSync('src/teacher.js','utf8'), context);
 vm.runInContext('renderWorkspaceVocabulary=()=>{};renderWorkspaceAudio=()=>{}', context);
 return {context,run:code => vm.runInContext(code,context),elements};
}

test('local teacher and practice pages use their local service; offline retains the published service',()=>{
 for (const hostname of ['localhost','127.0.0.1']) {
  const location={hostname,origin:'http://'+hostname+':8765'};
  assert.equal(harness({location}).run('ONLINE_CONFIG'),location.origin);
  assert.equal(harness({location,entryPage:'student'}).run('ONLINE_CONFIG'),location.origin);
  assert.equal(harness({location,entryPage:'offline'}).run('ONLINE_CONFIG'),'https://wordlab.mtomlinson.ca');
 }
});

test('teacher storage identity is stable and generation recovery is isolated', () => {
 const h = harness();
 h.run("ai.teacher={id:'teacher-a'}; ai.root='https://example.test'");
 assert.equal(h.run('teacherStorageKey()'),'spell.teacher:https%3A%2F%2Fexample.test:teacher-a');
 const first = h.run('generationStorageKey()');
 h.run("ai.teacher={id:'teacher-b'}");
 assert.notEqual(h.run('generationStorageKey()'),first);
});

test('key settings send only explicit direct or backup key changes', () => {
 const h = harness();
 h.elements.set('teacher-openai-key',{value:''});h.elements.set('teacher-delete-openai',{checked:false});
 h.elements.set('teacher-openrouter-key',{value:''});h.elements.set('teacher-delete-openrouter',{checked:false});
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(teacherKeyChanges())')),{});
 h.elements.get('teacher-openai-key').value=' sk-openai ';
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(teacherKeyChanges())')),{openai:'sk-openai'});
 h.elements.get('teacher-delete-openai').checked=true;
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(teacherKeyChanges())')),{openai:null});
 h.elements.get('teacher-openrouter-key').value=' router-backup ';assert.equal(h.run('teacherKeyChanges().openrouter'),'router-backup');
});

test('a failed API key save keeps the entered OpenAI key available to retry',async()=>{
 const h=harness();
 h.run("ai.token='fixture';ai.root='https://example.test';service=async()=>{throw Error('Connection interrupted. Retry saving.');};initTeacherAccounts()");
 h.context.$('teacher-openai-key').value='fixture-openai-key';
 await h.context.$('teacher-keys-form').onsubmit({preventDefault(){}});
 assert.equal(h.context.$('teacher-openai-key').value,'fixture-openai-key');
 assert.match(h.context.$('teacher-account-status').textContent,/Retry saving/);
 assert.equal(h.context.$('teacher-keys-save').disabled,false);
});

test('public study routing requires the full-example manifest entry', () => {
 const context = vm.createContext({URL, location:{origin:'https://student.test'},
  sharedReview:{pack:{id:'set',version:3,words:[{word:'solid'}]},origin:'https://service.test',audio:new Set(['e0'])},
  findPackList:()=>({id:'local'}), Dictation:{publishedClip:()=>null},
  Learning:{requiredAudio:()=>[{key:'e0',skill:'study',text:'A solid holds its shape.'},{key:'v0',skill:'vocabulary',text:'A blank holds its shape.'}]}});
 vm.runInContext((fs.readFileSync('src/dictation-ui.js','utf8')+'\n'+fs.readFileSync('src/recording-editor.js','utf8')),context);
 assert.equal(vm.runInContext("sharedAudioPath('local','solid','study','A solid holds its shape.')",context),'https://service.test/api/packs/set/audio/3/e0');
 assert.equal(vm.runInContext("sharedAudioPath('local','solid','missing-word','A solid holds its shape.')",context),null);
});

function savingHarness() {
 const h = harness();
 h.run(`state={lists:[]}; let savedCount=0; let calls=[];
  renderPrivateAudio=()=>{}; watchPrivateAudio=()=>{};
  save=()=>{savedCount++;}; status=()=>{};
  loadVocabulary=async list=>list.rows;
  outputPack=(list,rows)=>({id:list.id,version:list.packVersion || 1,words:rows});
  ai.token='token-a'; ai.root='https://example.test'; ai.role='teacher';
  let list={id:'set-a',packVersion:1,updatedAt:'first',rows:[{word:'solid',vocabulary:null}]}; state.lists.push(list);selectedList=()=>list;`);
 return h;
}
function generationHarness() {
 const h=savingHarness();
 h.run(`wordKey=word=>word;Vocabulary={spelling:spellingModel};refreshTeacher=()=>{};
  ai.generation=0;ai.autoApply=true;ai.listId=list.id;
  list.rows=[{word:'solid',vocabulary:null},{word:'liquid',vocabulary:null}];
  let firstWord={word:'solid',spelling:{sentence:'A solid holds its shape.',pronunciation:''}};
  let secondWord={word:'liquid',spelling:{sentence:'A liquid can flow.',pronunciation:''}};
  let job={id:'same-job',status:'ready',purpose:'spelling',words:[],counts:{total:2,generated:0,cached:0,failed:0,pending:2}};
  ai.job=job;
  saveVocabulary=async(target,rows,metadata)=>{target.rows=rows;Object.assign(target,metadata);savedCount++;};`);
 return h;
}

test('picture approval updates the visible image in place even while wording rendering is guarded',async()=>{
 const h=savingHarness();h.context.Vocabulary=require('../src/vocabulary.js');
 h.run(`const oldImage={id:'a'.repeat(64),hash:'a'.repeat(64),type:'image/png',width:2,height:1,size:80,alt:'Old artwork'};
  const newImage={...oldImage,id:'b'.repeat(64),hash:'b'.repeat(64),alt:'Replacement artwork'};
  list.words=['solid'];list.rows=[{word:'solid',vocabulary:null,image:oldImage}];sharing.list=list;sharing.records=list.rows;
  sameVocabularyRevision=()=>true;workspaceSavePending=()=>false;renderSharing=()=>{};refreshPictures=async()=>{};
  let guarded=false,patched=false;patchApprovedPictures=(target,before,after)=>{patched=true;if(before[0].image.id===after[0].image.id)throw Error('Image did not change');};
  saveVocabulary=async(target,rows,metadata)=>{guarded=workspacePictureUpdate?.list===target;target.rows=rows;Object.assign(target,metadata);};
  response={pack:{kind:'spellingcoach-pack',v:2,id:list.id,name:'Solid',version:2,words:[{word:'solid',vocabulary:null,image:newImage}]},audioStatus:{recordings:[]}};`);
 await h.run('applyPictureApproval(list,response,{},()=>true)');
 assert.equal(h.run('guarded'),true);assert.equal(h.run('patched'),true);
 assert.equal(h.run('sharing.records[0].image.id'),'b'.repeat(64));assert.equal(h.run('workspacePictureUpdate'),null);
});
test('generation saves each completed batch before dispatching the next one',async()=>{
 const h=generationHarness();
 h.run(`let requests=0,release;
  service=async()=>{requests++;if(requests===1)return {...job,words:[firstWord]};await new Promise(resolve=>release=resolve);return {...job,status:'complete',words:[firstWord,secondWord]};};
  let running=continueGeneration(ai.job.id,state);`);
 await new Promise(resolve=>setImmediate(resolve));
 try {assert.equal(h.run('list.rows[0].spelling?.sentence'),'A solid holds its shape.');}
 finally {h.run('release()');await h.run('running');}
 assert.equal(h.run('list.rows[1].spelling.sentence'),'A liquid can flow.');
});
test('a failed request leaves a resumable job and Continue recovers without a new generation',async()=>{
 const h=generationHarness();
 h.run(`let steps=0,paths=[];
  service=async path=>{paths.push(path);if(path.endsWith('/step')){steps++;if(steps===1)return {...job,words:[firstWord]};if(steps===2)throw Error('Connection interrupted');return {...job,status:'complete',words:[firstWord,secondWord]};}return {...job,words:[firstWord]};};`);
 await assert.rejects(h.run('continueGeneration(ai.job.id,state)'),/Connection interrupted/);
 assert.equal(h.run('list.rows[0].spelling.sentence'),'A solid holds its shape.');
 await h.run("jobAction('resume')");assert.equal(h.run('ai.job.status'),'complete');
 assert.equal(h.run('paths[2]'),'/jobs/same-job');
 assert(h.run("paths.every(path=>path.startsWith('/jobs/same-job'))"));
 assert.equal(h.run('list.rows[1].spelling.sentence'),'A liquid can flow.');
});
test('a failed draft save stops further provider steps and leaves Continue available',async()=>{
 const h=generationHarness();
 h.run(`let failSave=true,steps=0;saveVocabulary=async(target,rows,metadata)=>{if(failSave)throw Error('Draft save interrupted');target.rows=rows;Object.assign(target,metadata);};
  service=async path=>{if(path.endsWith('/step')){steps++;return steps===1?{...job,words:[firstWord]}:{...job,status:'complete',words:[firstWord,secondWord]};}return {...job,words:[firstWord]};};`);
 await assert.rejects(h.run('continueGeneration(ai.job.id,state)'),/Draft save interrupted/);assert.equal(h.run('steps'),1);
 assert.equal(h.run('ai.job.status'),'ready');
 h.run('failSave=false');await h.run("jobAction('resume')");assert.equal(h.run('ai.job.status'),'complete');
 assert.equal(h.run('list.rows[0].spelling.sentence'),'A solid holds its shape.');
});
test('Continue syncs a completed batch whose browser save succeeded but server save failed',async()=>{
 const h=generationHarness();
 h.run(`list.remoteVersion=1;let syncs=0;
  saveVocabulary=async(target,rows,metadata)=>{target.rows=rows;Object.assign(target,metadata);throw Error('Remote sync interrupted');};
  autosaveTeacherSet=async target=>{syncs++;target.remoteVersion=target.packVersion;};
  service=async()=>({...job,status:'complete',words:[firstWord,secondWord]});`);
 await assert.rejects(h.run('continueGeneration(ai.job.id,state)'),/Remote sync interrupted/);
 assert.equal(h.run('jobNeedsContinue()'),true);assert.equal(h.run('list.rows[0].spelling.sentence'),'A solid holds its shape.');
 await h.run("jobAction('resume')");assert.equal(h.run('syncs'),1);assert.equal(h.run('list.packVersion'),2);
 assert.equal(h.run('jobNeedsContinue()'),false);
});
test('a completed job restored after reload can recover a failed final save',async()=>{
 const h=generationHarness();h.run(`ai.job=null;saveVocabulary=async()=>{throw Error('Final sync failed');};service=async()=>({...job,status:'complete',words:[firstWord,secondWord]});`);
 await assert.rejects(h.run("restoreTeacherGeneration({root:ai.root,role:'teacher',id:'same-job',listId:list.id})"),/Final sync failed/);
 assert.equal(h.run('jobNeedsContinue()'),true);
});
test('cancelling an interrupted job removes its Continue state',async()=>{
 const h=generationHarness();h.run(`service=async path=>{if(path.endsWith('/cancel'))return {...job,status:'cancelled'};throw Error('Request interrupted');};`);
 await assert.rejects(h.run('continueGeneration(ai.job.id,state)'),/Request interrupted/);assert.equal(h.run('jobNeedsContinue()'),true);
 await h.run("jobAction('cancel')");assert.equal(h.run('ai.job.status'),'cancelled');assert.equal(h.run('jobNeedsContinue()'),false);
});
test('a superseded Resume response cannot restore a job after Cancel',async()=>{
 const h=generationHarness();h.run(`let release,steps=0;
  service=async path=>{if(path.endsWith('/cancel'))return {...job,status:'cancelled'};if(path.endsWith('/step')){steps++;return {...job,status:'complete'};}return new Promise(resolve=>release=()=>resolve(job));};let resuming=jobAction('resume');`);
 await h.run("jobAction('cancel')");h.run('release()');await h.run('resuming');
 assert.equal(h.run('ai.job.status'),'cancelled');assert.equal(h.run('steps'),0);
});
test('a provider cooldown resumes the same job automatically and keeps its completed drafts',async()=>{
 const h=generationHarness();
 h.run(`let clock=1000,wakes=[],paths=[];Date={now:()=>clock};setTimeout=callback=>{wakes.push(callback);};
  ai.job={...job,status:'paused',retryAt:2000,words:[firstWord]};
  service=async path=>{paths.push(path);return path.endsWith('/step')?{...job,status:'complete',words:[firstWord,secondWord]}:ai.job;};let running=continueGeneration(ai.job.id,state);`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.run('wakes.length'),1);
 assert.equal(h.run('list.rows[0].spelling.sentence'),'A solid holds its shape.');
 h.run('clock=2000;wakes.shift()()');await h.run('running');
 assert.equal(h.run('ai.job.id'),'same-job');assert.equal(h.run('ai.job.status'),'complete');
 assert(h.run("paths.every(path=>path.startsWith('/jobs/same-job'))"));
 assert.equal(h.run("paths.filter(path=>path.endsWith('/step')).length"),1);
 assert.equal(h.run('list.rows[1].spelling.sentence'),'A liquid can flow.');
});
test('reopening during a cooldown restores the saved job and continues only its remainder',async()=>{
 const h=generationHarness();
 h.run(`let clock=1000,wakes=[],paths=[];Date={now:()=>clock};setTimeout=callback=>{wakes.push(callback);};
  let waiting={...job,status:'paused',retryAt:2000,words:[firstWord]};ai.job=null;
  service=async path=>{paths.push(path);return path.endsWith('/step')?{...job,status:'complete',words:[firstWord,secondWord]}:waiting;};`);
 await h.run("restoreTeacherGeneration({root:ai.root,role:'teacher',id:'same-job',listId:list.id})");
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.run('wakes.length'),1);assert.equal(h.run('list.rows[0].spelling.sentence'),'A solid holds its shape.');
 h.run('clock=2000;wakes.shift()()');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.run('ai.job.status'),'complete');assert(h.run("paths.every(path=>path.startsWith('/jobs/same-job'))"));
 assert.equal(h.run('list.rows[1].spelling.sentence'),'A liquid can flow.');
});
test('manual pause and account switches stop automatic generation retries',async()=>{
 const h=generationHarness();
 h.run(`let clock=1000,wakes=[],dispatches=0;Date={now:()=>clock};setTimeout=callback=>{wakes.push(callback);};
  ai.job={...job,status:'paused',manualPause:true,retryAt:2000,words:[firstWord]};
  service=async()=>{dispatches++;throw Error('Must not dispatch');};`);
 await h.run('continueGeneration(ai.job.id,state)');assert.equal(h.run('wakes.length'),0);assert.equal(h.run('dispatches'),0);
 h.run("ai.job={...job,status:'paused',retryAt:2000,words:[firstWord]};let running=continueGeneration(ai.job.id,state);");
 await new Promise(resolve=>setImmediate(resolve));assert.equal(h.run('wakes.length'),1);
 h.run("ai.token='other-account';clock=2000;wakes.shift()()");await h.run('running');assert.equal(h.run('dispatches'),0);
});
test('provider cooldown uses a server-relative delay when the browser clock is ahead',async()=>{
 const h=generationHarness();
 h.run(`let wakes=[],paths=[];Date={now:()=>61000};setTimeout=callback=>{wakes.push(callback);};
  ai.job={...job,status:'paused',retryAt:2000,retryAfterMs:1000,words:[firstWord]};
  service=async path=>{paths.push(path);return {...job,status:'complete',words:[firstWord,secondWord]};};let running=continueGeneration(ai.job.id,state);`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.run('paths.length'),0);assert.equal(h.run('wakes.length'),1);
 h.run('wakes.shift()()');await h.run('running');
});

test('private autosaves serialize revisions and keep the final recording status',async()=>{
 const h=savingHarness();
 h.run(`let release; let expectations=[];
  service=async(path,options)=>{
   expectations.push(options.body.expectedVersion);
   calls.push(options.body.pack);
   if(calls.length===1) await new Promise(resolve=>release=resolve);
   return {pack:options.body.pack,audioStatus:{ready:0,total:1,pending:true,version:options.body.pack.version}};
  };
  let firstSave=autosaveTeacherSet(list);`);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.run('calls.length'),1);
 h.run("list.packVersion=2; list.updatedAt='second'; list.rows=[{word:'liquid',vocabulary:null}]; let secondSave=autosaveTeacherSet(list); release();");
 await h.run('Promise.all([firstSave,secondSave])');
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(calls.map(pack=>pack.version))')),[1,2]);
 assert.equal(h.run('list.audioStatus.version'),2);
 assert.equal(h.run('teacherSaves.size'),0);
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(expectations)')),[0,1]);
});

test('an old account response cannot save or expose recording status after switching',async()=>{
 const h=savingHarness();
 h.run(`let release;
  service=async(path,options)=>{await new Promise(resolve=>release=resolve);return {pack:options.body.pack,audioStatus:{ready:1,total:1}};};
  let pendingSave=autosaveTeacherSet(list);`);
 await new Promise(resolve=>setImmediate(resolve));
 h.run("ai.token='token-b'; state={lists:[]}; release();");
 await h.run('pendingSave');
 assert.equal(h.run('savedCount'),0);
 assert.equal(h.run('list.audioStatus'),undefined);
});

test('revision conflicts surface an explicit export and reload recovery',async()=>{
 const h=savingHarness();
 h.run("service=async()=>{const error=Error('Conflict');error.status=409;throw error;}");
 await assert.rejects(h.run('autosaveTeacherSet(list)'),/Export your local changes, then reload/);
 assert.match(h.elements.get('teacher-private-audio-status').textContent,/another tab or browser/);
 h.run("service=async()=>{throw Error('Must not send another request')}");
 await assert.rejects(h.run('autosaveTeacherSet(list)'),/version conflict/);
});

test('automatic draft application preserves approved words and avoids identical revision bumps',async()=>{
 const h=savingHarness();
 h.run(`wordKey=word=>word; Vocabulary={spelling:spellingModel,validateRecord:(word,value)=>value}; refreshTeacher=()=>{};
  list.rows=[{word:'solid',vocabulary:{status:'approved',definition:'Keep this.'}},{word:'liquid',vocabulary:null}];
  ai.listId=list.id;ai.job={words:[{word:'solid',vocabulary:{status:'draft',definition:'Ignore this.'}},{word:'liquid',vocabulary:{status:'draft',definition:'New definition.'}}]};
  saveVocabulary=async(target,rows,metadata)=>{target.rows=rows;Object.assign(target,metadata);savedCount++;};`);
 await h.run('applyTeacherDrafts()');
 assert.equal(h.run('list.rows[0].vocabulary.definition'),'Keep this.');
 assert.equal(h.run('list.rows[1].vocabulary.status'),'draft');
 assert.equal(h.run('list.packVersion'),2);
 h.run('ai.reviewDrafts=0');
 await h.run('applyTeacherDrafts()');
 assert.equal(h.run('savedCount'),1);
});

test('store handles retain their captured teacher namespace across account changes',async()=>{
 const context=vm.createContext({Vocabulary:{spelling:require('../src/spelling.js'),wordKey:word=>word,openStore:async()=>({kind:'indexedDB',get:async key=>key})},
  studentPreview:false,KEY:'spell.teacher:a',structuredClone});
 vm.runInContext((fs.readFileSync('src/coach.js','utf8')+'\n'+fs.readFileSync('src/editor.js','utf8')),context);
 const old=await vm.runInContext("getStore('indexedDB')",context);
 context.KEY='spell.teacher:b';
 const current=await vm.runInContext("getStore('indexedDB')",context);
 assert.equal(await old.get('list:x'),'spell.teacher:a:list:x');
 assert.equal(await current.get('list:x'),'spell.teacher:b:list:x');
});

test('spelling can share after word audio is ready while vocabulary waits for its clips',()=>{
 const h=harness();
 h.context.SharedReview={sharingContent:()=>({ready:true,words:[{word:'solid'}],approved:['solid'],drafts:[],missing:[]})};
 h.run(`ai.teacher={id:'teacher-a',isAdmin:false}; ai.token='token'; ai.config={dictationEnabled:true};
  sharing={list:{id:'local',words:['solid'],audioStatus:{recordings:[{key:'0-s',text:'solid. The solid keeps its shape. solid.',status:'ready'},{key:'0-e0',text:'A solid.',status:'pending'}]}},records:[{word:'solid',vocabulary:{examples:['A solid.']},spelling:{sentence:'The solid keeps its shape.',pronunciation:''}}]};`);
 h.elements.set('shared-mode',{value:'spelling'});
 h.run('renderSharing()');
 assert.equal(h.elements.get('ai-publish').disabled,false);
 h.elements.get('shared-mode').value='mixed';
 h.run('renderSharing()');
 assert.equal(h.elements.get('ai-publish').disabled,true);
 assert.match(h.elements.get('ai-publish-readiness').textContent,/Waiting for recordings/);
 h.run("sharing.list.audioStatus.recordings[1].status='ready';renderSharing()");
 assert.equal(h.elements.get('ai-publish').disabled,false);
});

test('creating or selecting the first teacher set enables its direct vocabulary action',()=>{
 const h=harness();
 h.run("ai.role='teacher';ai.config={generationEnabled:true};renderPrivateAudio=()=>{};watchPrivateAudio=()=>{};updateTeacherSelection(null,null)");
 assert.equal(h.elements.get('teacher-open-drafting').disabled,true);
 h.run("updateTeacherSelection({id:'first',words:['solid']},null)");
 assert.equal(h.elements.get('teacher-open-drafting').disabled,false);
 h.run("updateTeacherSelection(null,null)");
 assert.equal(h.elements.get('teacher-open-drafting').disabled,true);
 h.run("ai.config.generationEnabled=false;updateTeacherSelection({id:'first',words:['solid']},null)");
 assert.equal(h.elements.get('teacher-open-drafting').disabled,true);
});

function startBuiltPage(entry='teacher',initialState=null,options={}) {
 const file=entry==='student'?'practice/index.html':entry==='offline'?'WordLab v0.2.0.html':'index.html';
 const html=fs.readFileSync(file,'utf8'), elements=new Map();
 const storage=new Map(options.storage || []);
 if(initialState)storage.set('spell.state',JSON.stringify(initialState));
 const node=()=>({value:'',hidden:true,checked:false,dataset:{},style:{},children:[],classList:{toggle(){}},
  addEventListener(){},removeEventListener(){},setAttribute(){},removeAttribute(){},setCustomValidity(){},
  append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;},add(child){this.children.push(child);},
  closest(){return node();},querySelector(){return node();},querySelectorAll(){return [];},
  close(){this.open=false;},showModal(){this.open=true;},focus(){this.focused=true;},reset(){},click(){return this.onclick?.();},
 });
 for(const match of html.matchAll(/\bid="([^"]+)"/g)) elements.set(match[1],node());
 if(entry!=='student'){
 const loginOptions=html.match(/<select id="teacher-login-kind">([\s\S]*?)<\/select>/)[1];
 elements.get('teacher-login-kind').value=(loginOptions.match(/<option value="([^"]+)"[^>]*selected[^>]*>/)||loginOptions.match(/<option value="([^"]+)"/))[1];
 }
 const document={body:{dataset:{entry}},documentElement:{dataset:{}},getElementById:id=>elements.get(id)||null,
  querySelectorAll:()=>[],querySelector:()=>null,addEventListener(){},createElement:()=>node()};
 const context=vm.createContext({document,URL,URLSearchParams,console,structuredClone,AbortSignal,
  location:{hostname:'127.0.0.1',origin:'http://127.0.0.1:8765',href:'http://127.0.0.1:8765/',search:'',hash:'',pathname:'/'},
  localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
  window:{matchMedia:()=>({matches:false,addEventListener(){}}),addEventListener(){}},
  Option:function(text,value){return {text,value};},setTimeout:()=>0,clearTimeout(){},
  fetch:options.fetch || (()=>{throw Error('Startup must not request an external service.');}),
 });
 for(const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) vm.runInContext(match[1],context);
 return {context,elements,storage};
}

test('actual built teacher script starts with real module ordering and a local sign-in form',async()=>{
 const page=startBuiltPage();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(page.elements.get('teacher-signin-screen').hidden,false);
 assert.equal(page.elements.get('teacher-url').value,'http://127.0.0.1:8765');
 assert.equal(page.elements.get('teacher-login-kind').value,'owner');
 assert.equal(page.elements.get('teacher-username-field').hidden,true);
 assert.equal(page.elements.get('teacher-secret').focused,true);
 assert.equal(page.elements.get('teacher-secret').value,'');
});

test('teacher landing has no implicit set selection or vocabulary count',async()=>{
 const h=harness();h.run("ai.role='teacher';ai.token='fixture';ai.config={};state.lists=[{id:'cached',name:'Cached lesson',words:['cat','dog']}];listId='cached';selectedList=()=>state.lists.find(l=>l.id===listId)||null;renderPrivateAudio=()=>{};watchPrivateAudio=()=>{};renderSetup=()=>updateTeacherSelection(selectedList(),null);show=()=>{};$('setup-title').focus=()=>{};showTeacherEntry()");
 assert.equal(h.run('selectedList()'),null);
 assert.equal(h.elements.get('setup-set-summary').textContent,'');
 assert.equal(h.elements.get('teacher-open-publishing').disabled,true);
});

test('teacher settings owns account controls while offline and student Tools keep their roles',async()=>{
 const html=fs.readFileSync('index.html','utf8');
 const sections=[...html.slice(html.indexOf('<dialog id="tools-dialog"'),html.indexOf('<section id="tools-teaching-options"')).matchAll(/<section\b[^>]*>[\s\S]*?<\/section>/g)].map(match=>match[0]);
 assert.equal(sections.length,2);
 assert.match(sections[0],/id="export-json"/);
 assert.match(sections[1],/id="tools-api-keys"/);
 assert.match(sections[1],/id="open-teacher"[^>]*>API keys<\/button>/);
 for(const entry of ['teacher','offline','student']) {
  const page=startBuiltPage(entry);
  await new Promise(resolve=>setImmediate(resolve));
  page.context.document.querySelectorAll=selector=>selector==='dialog[open]'?['tools-dialog','teacher-dialog'].map(id=>page.elements.get(id)).filter(dialog=>dialog.open):[];
  if(entry==='student'){
   for(const id of ['open-tools','tools-api-keys','teacher-login-kind'])assert.equal(page.elements.has(id),false);
   assert.equal(page.elements.get('shared-title').textContent,'Open a practice set');
   continue;
  }
  if(entry==='offline') {
   page.elements.get('open-tools').click();
   assert.equal(page.elements.get('tools-api-keys').hidden,false);
   await page.elements.get('open-teacher').click();
   assert.equal(page.elements.get('tools-dialog').open,false);
   assert.equal(page.elements.get('teacher-dialog').open,true);
   assert.equal(page.elements.get('teacher-connect').hidden,false);
   assert.equal(page.elements.get('teacher-account').hidden,true);
  }
  const profile={teacher:{id:'teacher-a',name:'Teacher',username:'teacher',isAdmin:false},config:{},keys:{groq:false,openrouter:false,openai:false},settings:{allowPaidText:false}};
  page.context.fetch=async url=>({ok:true,headers:{get:()=> 'application/json'},
   json:async()=>url.endsWith('/admin/access')?{...profile,token:'fixture-token'}:url.endsWith('/teacher/profile')?profile:{sets:[]}});
  page.elements.get('teacher-url').value='http://127.0.0.1:8765';
  page.elements.get('teacher-login-kind').value='owner';
  page.elements.get('teacher-secret').value='fixture-password';
  await page.elements.get('teacher-connect').onsubmit({preventDefault(){},submitter:{id:'teacher-login'}});
  assert.equal(!!page.elements.get('teacher-dialog').open,false);
  if(entry==='teacher'){
   assert.equal(page.elements.get('open-tools').hidden,true);
   assert.equal(page.elements.get('teacher-settings-disclosure').hidden,true);
   assert.equal(page.elements.get('workspace-teacher-settings').hidden,true);
   await page.elements.get('teacher-global-settings').click();assert.equal(page.elements.get('teacher-settings-menu').hidden,false);
   page.elements.get('settings-data').click();assert.equal(page.elements.get('teacher-dialog').open,false);assert.equal(page.elements.get('tools-dialog').open,true);
   assert.equal(page.elements.get('tools-title').textContent,'Backups & offline');assert.equal(page.elements.get('tools-api-keys').hidden,true);assert.equal(page.elements.get('tools-grade-defaults').hidden,true);
   await page.elements.get('done-tools').click();assert.equal(page.elements.get('tools-dialog').open,false);assert.equal(page.elements.get('teacher-dialog').open,true);assert.equal(page.elements.get('teacher-settings-menu').hidden,false);
   await page.elements.get('settings-connections').click();
  }else{
   page.elements.get('open-tools').click();assert.equal(page.elements.get('tools-api-keys').hidden,false);await page.elements.get('open-teacher').click();
  }
  assert.equal(page.elements.get('teacher-title').textContent,'API keys');assert.equal(page.elements.get('teacher-account').hidden,false);assert.equal(page.elements.get('tools-dialog').open,false);assert.equal(page.elements.get('teacher-dialog').open,true);
 }
});

test('teacher sign-in remains selectable and invitation links always use the teacher flow',()=>{
 const h=harness({location:{origin:'https://example.test',hash:''}});
 h.run("ai={token:'',config:{}};$('teacher-login-kind').value='teacher';refreshTeacherLogin()");
 assert.equal(h.elements.get('teacher-username-field').hidden,false);
 assert.equal(h.elements.get('teacher-username').required,true);
 assert.equal(h.elements.get('teacher-username').disabled,false);
 h.run("$('teacher-username').value='a!';$('teacher-login-kind').value='owner';refreshTeacherLogin()");
 assert.equal(h.elements.get('teacher-username').disabled,true);
 h.run("location.hash='#invite=fixture';refreshTeacherLogin()");
 assert.equal(h.elements.get('teacher-login-kind').value,'teacher');
 assert.equal(h.elements.get('teacher-login-kind').disabled,true);
 assert.equal(h.elements.get('teacher-name-field').hidden,false);
 assert.equal(h.elements.get('teacher-secret').autocomplete,'new-password');
});

test('deleting a saved teacher set waits for its pending save and the server deletion',async()=>{
 const h=savingHarness();
 h.run("let releaseSave;let waiting=new Promise(resolve=>releaseSave=resolve);teacherSaves.set(list.id,waiting);service=async(path,options)=>calls.push({path,method:options.method});let deletion=deleteTeacherSet(list)");
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.run('calls.length'),0);
 h.run('releaseSave()'); await h.run('deletion');
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(calls)')),[{path:'/teacher/sets/set-a',method:'DELETE'}]);
 h.run("service=async()=>{throw Error('Cannot delete now')}");
 await assert.rejects(h.run('deleteTeacherSet(list)'),/Cannot delete now/);
});

test('completed recovered jobs apply missing drafts and preserve newer edited drafts',async()=>{
 const h=savingHarness();
 h.run(`wordKey=word=>word;Vocabulary={spelling:spellingModel,validateRecord:(word,value)=>value};refreshTeacher=()=>{};applyJob=job=>ai.job=job;
  list.rows=[{word:'solid',vocabulary:{status:'draft',definition:'My newer edit.'}},{word:'liquid',vocabulary:null}];
  service=async()=>({id:'completed',status:'complete',words:[{word:'solid',vocabulary:{status:'draft',definition:'Older AI result.'}},{word:'liquid',vocabulary:{status:'draft',definition:'Recovered result.'}}]});
  saveVocabulary=async(target,rows,metadata)=>{target.rows=rows;Object.assign(target,metadata);savedCount++;};`);
 await h.run("restoreTeacherGeneration({root:ai.root,role:'teacher',id:'completed',listId:list.id})");
 assert.equal(h.run('list.rows[0].vocabulary.definition'),'My newer edit.');
 assert.equal(h.run('list.rows[1].vocabulary.definition'),'Recovered result.');
 assert.equal(h.run('savedCount'),1);
});

test('owner migration recovers the active checkpoint before saving the new namespace',async()=>{
 const h=savingHarness();
 h.run(`KEY='spell.teacher:operator';ai.teacher={id:'operator',isAdmin:true};
  let checkpoint={listId:'legacy',session:{status:'active'}};
  let migrated={lists:[],learningCheckpoint:{key:'session:legacy',backend:'indexedDB'},learningSession:null};
  localStorage.getItem=key=>key==='spell.state'?'{}':null;loadState=()=>({lists:[]});clean=()=>migrated;
  Vocabulary={openStore:async()=>({get:async()=>checkpoint})};Learning={sessionOK:()=>true};
  getStore=async()=>({put:async()=>{}});save=()=>{if(!state.learningSession)throw Error('checkpoint lost');};`);
 await h.run('loadTeacherWorkspace()');
 assert.equal(h.run('state.learningSession.listId'),'legacy');
});

test('actual built owner login opens a signed-in workspace without module ordering errors',async()=>{
 const page=startBuiltPage(), calls=[];
 const profile={teacher:{id:'operator',name:'Owner',username:'owner',isAdmin:true},config:{},keys:{groq:false,openrouter:false,openai:false},settings:{allowPaidText:false,allowAlternateAudio:false}};
 page.context.fetch=async(url,options)=>{
  calls.push(url);
  const result=url.endsWith('/admin/access')?{...profile,token:'fixture-token'}:url.endsWith('/teacher/profile')?profile:{sets:[]};
  return {ok:true,headers:{get:()=> 'application/json'},json:async()=>result};
 };
 page.elements.get('teacher-login-kind').value='owner';
 page.elements.get('teacher-secret').value='fixture-password';
 await page.elements.get('teacher-connect').onsubmit({preventDefault(){},submitter:{id:'teacher-login'}});
 assert.equal(page.elements.get('teacher-workspace-actions').hidden,false);
 assert.equal(page.elements.get('teacher-open-invitations').hidden,false);
 assert.equal(page.elements.get('teacher-operations').hidden,true);
 assert.deepEqual(calls.map(url=>new URL(url).pathname),['/api/admin/access','/api/teacher/profile','/api/teacher/sets','/api/teacher/preferences','/api/teacher/library']);
 assert.ok(calls.every(url=>url.startsWith('http://127.0.0.1:8765/')));
 page.elements.get('teacher-workspace-logout').click();
 assert.equal(page.elements.get('teacher-login').disabled,false);
 assert.equal(page.elements.get('teacher-signin-screen').hidden,false);
 assert.equal(page.elements.get('teacher-login-kind').value,'owner');
});

test('reopening grade defaults keeps its pending save locked and rejects a duplicate PUT',async()=>{
 const page=startBuiltPage(), Settings=require('../src/generation-settings.js');
 const profile={teacher:{id:'operator',name:'Owner',username:'owner',isAdmin:true},config:{},keys:{},settings:{allowPaidText:false}};
 let release, puts=0;
 page.context.fetch=async(url,options)=>{
  let result;
  if(options.method==='PUT') {
   puts++;const body=JSON.parse(options.body);await new Promise(resolve=>release=resolve);
   result={presets:{...Settings.presets(),[body.grade]:body.settings}};
  } else result=url.endsWith('/admin/access')?{...profile,token:'fixture-token'}:url.endsWith('/teacher/profile')?profile:url.endsWith('/teacher/preferences')?{presets:Settings.presets()}:{sets:[]};
  return {ok:true,headers:{get:()=> 'application/json'},json:async()=>result};
 };
 page.elements.get('teacher-login-kind').value='owner';page.elements.get('teacher-secret').value='fixture-password';
 await page.elements.get('teacher-connect').onsubmit({preventDefault(){},submitter:{id:'teacher-login'}});
 await page.elements.get('teacher-open-presets').onclick();
 page.elements.get('preset-grade').value='5';page.elements.get('preset-practiceSentences').value='3';page.elements.get('preset-form').oninput();
 const pending=page.elements.get('preset-form').onsubmit({preventDefault(){}});
 assert.equal(page.elements.get('preset-save').disabled,true);
 page.elements.get('teacher-close').onclick();await page.elements.get('teacher-open-presets').onclick();
 assert.equal(page.elements.get('preset-save').disabled,true);
 page.elements.get('preset-practiceSentences').value='4';page.elements.get('preset-form').oninput();
 await page.elements.get('preset-form').onsubmit({preventDefault(){}});
 assert.equal(puts,1);
 release();await pending;
 assert.equal(page.elements.get('preset-save').disabled,false);
 await page.elements.get('teacher-open-presets').onclick();
 assert.equal(Number(page.elements.get('preset-practiceSentences').value),3);
});

test('a stale audio poll cannot restore recordings from an older edited manifest',async()=>{
 const h=harness();
 h.run(`let list={id:'set',updatedAt:'first',packVersion:1};ai.token='token-a';let poll;let release;selectedList=()=>list;setTimeout=callback=>{poll=callback;return 1;};
  list.audioStatus={pending:true};service=async()=>{await new Promise(resolve=>release=resolve);return {pack:{version:1},audioStatus:{ready:1,total:1}};};
  watchPrivateAudio();let pendingPoll=poll();list.updatedAt='edited';list.packVersion=2;list.audioStatus=null;release();`);
 await h.run('pendingPoll');
 assert.equal(h.run('list.audioStatus'),null);
});

test('an unrevealed reverse study card never plays the answer recording',async()=>{
 const elements=new Map([['study-reverse',{checked:true}],['study-audio-status',{textContent:''}]]);
 const context=vm.createContext({URL,studyState:{list:{id:'x'},revealed:false},sharedReview:{preparedAudio:true},
  $:id=>elements.get(id),speech:false,played:0,spoken:[],
  speak:text=>context.spoken.push(text)});
 vm.runInContext((fs.readFileSync('src/dictation-ui.js','utf8')+'\n'+fs.readFileSync('src/recording-editor.js','utf8')),context);
 vm.runInContext('sharedAudioPath=()=>"answer.wav";playPublishedRecording=async()=>{played++}',context);
 await vm.runInContext('playStudyRecordings({word:"solid",audio:"solid",frontAudio:"A material that holds its shape."})',context);
 assert.equal(context.played,0);
 assert.match(elements.get('study-audio-status').textContent,/unavailable/);
 context.sharedReview={preparedAudio:false};
 await vm.runInContext('playStudyRecordings({word:"solid",audio:"solid",frontAudio:"A material that holds its shape."})',context);
 assert.deepEqual(context.spoken,['A material that holds its shape.']);
});

test('implicit restore preserves conflicted local edits and continues restoring other sets',async()=>{
 const h=savingHarness();
 h.run(`list.packVersion=2;list.remoteVersion=1;list.remoteConflict=true;list.rows=[{word:'my local edit'}];
  let imported=[];Vocabulary={validatePack:pack=>pack};findPackList=id=>state.lists.find(item=>item.id===id);
  service=async()=>({sets:[{pack:{id:list.id,version:3,words:[{word:'server copy'}]}},{pack:{id:'other',version:1,words:[]}}]});
  importPack=async pack=>{imported.push(pack.id);state.lists.push({id:pack.id,packVersion:pack.version});};
  renderSetup=()=>{};selectedList=()=>list;`);
 await h.run('restoreTeacherSets()');
 assert.equal(h.run('list.rows[0].word'),'my local edit');
 assert.equal(h.run('list.remoteConflict'),true);
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(imported)')),['other']);
 assert.equal(h.run("state.lists.find(item=>item.id==='other').remoteVersion"),1);
});

test('same-version divergent restores mark the conflict and continue instead of dropping later sets',async()=>{
 const h=savingHarness();
 h.run(`list.remoteVersion=1;let imported=[];Vocabulary={validatePack:pack=>pack};findPackList=id=>state.lists.find(item=>item.id===id);
  service=async()=>({sets:[{pack:{id:list.id,version:1}},{pack:{id:'other',version:1}}]});
  importPack=async pack=>{if(pack.id===list.id)throw Error('This pack version conflicts');imported.push(pack.id);state.lists.push({id:pack.id,packVersion:pack.version});};
  renderSetup=()=>{};selectedList=()=>list;`);
 await h.run('restoreTeacherSets()');
 assert.equal(h.run('list.remoteConflict'),true);
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(imported)')),['other']);
});


test('standalone teacher and class sign-ins retain a main-page sign-out control',async()=>{
 for(const role of ['teacher','class']) {
  const page=startBuiltPage('offline');
  const profile={teacher:{id:'operator',name:'Owner',username:'owner',isAdmin:true},config:{},keys:{},settings:{}};
  page.context.fetch=async url=>({ok:true,headers:{get:()=> 'application/json'},json:async()=>url.endsWith('/admin/access')?{...profile,token:'fixture-token'}:url.endsWith('/access')?{token:'fixture-class-token',config:{}}:url.endsWith('/teacher/profile')?profile:{sets:[]}});
  page.elements.get('teacher-url').value='https://wordlab.mtomlinson.ca';
  page.elements.get('teacher-login-kind').value='owner';
  page.elements.get('teacher-secret').value='fixture-password';
  await page.elements.get('teacher-connect').onsubmit({preventDefault(){},submitter:{id:role==='class'?'class-login':'teacher-login'}});
  assert.equal(page.elements.get('teacher-workspace-logout').hidden,false,role);
  page.elements.get('teacher-workspace-logout').click();
  assert.equal(page.elements.get('teacher-workspace-logout').hidden,true,role);
  assert.equal(page.elements.get('teacher-login').disabled,false,role);
 }
 const css=fs.readFileSync('src/styles.css','utf8');
 assert.match(css,/#teacher-dialog #teacher-logout\s*\{ display: none;/);
});


test('automatic generation fills only missing rows and preserves newer teacher-written drafts',async()=>{
 const h=savingHarness();
 h.run("wordKey=word=>word;Vocabulary={spelling:spellingModel,validateRecord:(word,value)=>value};refreshTeacher=()=>{};list.rows=[{word:'solid',vocabulary:{status:'draft',definition:'Teacher wrote this.'}},{word:'liquid',vocabulary:null}];ai.listId=list.id;ai.job={words:[{word:'solid',vocabulary:{status:'draft',definition:'Generated overwrite.'}},{word:'liquid',vocabulary:{status:'draft',definition:'New generated word.'}}]};saveVocabulary=async(target,rows,metadata)=>{target.rows=rows;Object.assign(target,metadata);savedCount++}");
 await h.run('applyTeacherDrafts()');
 assert.equal(h.run('list.rows[0].vocabulary.definition'),'Teacher wrote this.');
 assert.equal(h.run('list.rows[1].vocabulary.definition'),'New generated word.');
});

test('the actual built app remembers the vocabulary audio toggle across reload and backup validation',()=>{
 const page=startBuiltPage('offline',{v:2,lists:[],settings:{vocabularyAutoplay:false}});
 page.elements.get('study-autoplay').click();
 assert.equal(page.elements.get('study-autoplay').textContent,'Auto audio: on');
 assert.equal(page.elements.get('learning-autoplay').textContent,'Auto audio: on');
 page.elements.get('learning-autoplay').click();
 const saved=JSON.parse(page.storage.get('spell.state'));
 assert.equal(saved.settings.vocabularyAutoplay,false);
 const reopened=startBuiltPage('offline',saved);reopened.elements.get('study-autoplay').click();
 assert.equal(reopened.elements.get('study-autoplay').textContent,'Auto audio: on');
});


test('one OpenAI key controls sentences, vocabulary, Marin and file or image extraction',()=>{
 const page=require('../scripts/entries.cjs').markup(file=>fs.readFileSync(file,'utf8'),'teacher');
 assert.match(page,/for="teacher-openai-key">OpenAI API key[^<]*sentences, vocabulary, Marin audio, pictures, and word extraction/);
 for(const id of ['teacher-openai-status','teacher-delete-openai'])assert(page.includes('id="'+id+'"'));
 for(const removed of ['teacher-groq-key','teacher-delete-groq','teacher-paid-text','paid text options'])assert(!page.includes(removed));
 assert(page.includes('Each invited teacher needs their own OpenAI API key'));
 assert(page.includes('New direct recordings use Marin; backup uses Alloy.'));assert(page.includes('Word → sentence → word'));
 assert(!/Paul|Gemini/.test(page));assert.match(page,/OpenRouter backup/);
});

test('profile rendering retains legacy key metadata without creating retired controls',()=>{
 const h=harness();h.run('refreshTeacher=()=>{}');
 h.context.profile={teacher:{name:'Teacher',username:'teacher'},config:{dictationEnabled:true},keys:{groq:true,openrouter:true,openai:true}};
 h.run('renderTeacherProfile(profile)');
 assert.equal(h.context.$('teacher-openai-status').textContent,'— key saved');
 assert.equal(h.run('ai.keys.groq && ai.keys.openrouter'),true);
 assert.equal(h.context.$('teacher-openrouter-status').textContent,'— key saved');
 for(const id of ['teacher-groq-key','teacher-paid-text'])assert(!h.elements.has(id));
});

test('saved key testing shows only OpenAI for generation and extraction',async()=>{
 const h=harness();h.run("ai.token='fixture';ai.root='https://example.test';service=async()=>({openai:'connected',openrouter:'invalid',groq:'missing'});initTeacherAccounts()");
 await h.context.$('teacher-test-keys').onclick();
 assert.match(h.context.$('teacher-account-status').textContent,/OpenAI \(sentences, audio, and extraction\): connected/);
 assert.match(h.context.$('teacher-account-status').textContent,/OpenRouter backup/);assert(!h.context.$('teacher-account-status').textContent.includes('Groq'));
});


test('usage credit formatting retains small amounts and distinguishes unavailable estimates',()=>{
 const h=harness();assert.equal(h.run('usageDollars(123456)'), '0.000123 USD');
 assert.equal(h.run('usageDollars(1)'), '< 0.000001 USD');
 assert.equal(h.run('usageDollars(null)'), 'Unknown');
 assert.equal(h.run('usageDollars(0)'), '0.000000 USD');
});

function usageFixture(){return {startedAt:1796515200000,pricingDate:'2026-12-06',periods:{today:{nanoUsd:123456,requests:2,unknownRequests:1,inputTokens:10,outputTokens:20},month:{nanoUsd:123456,requests:2,unknownRequests:1},total:{nanoUsd:123456,requests:2,unknownRequests:1}},byFeature:{extraction:{nanoUsd:123456,requests:2,unknownRequests:1}},byProvider:{openai:{nanoUsd:123456,requests:2,unknownRequests:1}},settings:{fallbackEnabled:true,manualBalanceUsd:5,expiresOn:'2027-01-01'},balance:{remainingNanoUsd:4999876544,unknownRequests:1,upperBound:true,expired:false},routing:{activeProvider:'openrouter',reason:'credits_exhausted',directExhausted:true,backupConfigured:true,audioPaused:true}};}

test('usage rendering keeps usage and routing details without estimating remaining credit',()=>{
 const h=harness();h.context.usage=usageFixture();h.run('renderTeacherUsage(usage)');
 assert.match(h.context.$('teacher-usage-today').textContent,/0\.000123 USD estimated API credit use.*1 unpriced/);
 assert.match(h.context.$('teacher-usage-route').textContent,/OpenRouter.*credits.*exhausted/i);
 assert.match(h.context.$('teacher-usage-route').textContent,/audio.*paused/i);assert.match(h.context.$('teacher-usage-route').textContent,/backup recordings use OpenAI Alloy/);
 h.context.usage.periods.today.nanoUsd=null;h.run('renderTeacherUsage(usage)');
 assert.match(h.context.$('teacher-usage-today').textContent,/Unknown/);
});

test('usage requests use the signed-in teacher route and ignore a response after account switching',async()=>{
 const h=harness();h.context.result=usageFixture();
 h.run("ai.role='teacher';ai.root='https://example.test';ai.token='teacher-a';let calls=[];service=async(path,options)=>{calls.push({path,options});return result};");
 await h.run('loadTeacherUsage()');
 assert.equal(h.run('calls[0].path'),'/teacher/usage');assert.equal(h.run('calls[0].options.token'),'teacher-a');
 h.run("let release;service=()=>new Promise(resolve=>release=resolve);let pending=loadTeacherUsage();ai.token='teacher-b';$('teacher-usage-status').textContent='New account';release(result)");
 await h.run('pending');assert.equal(h.context.$('teacher-usage-status').textContent,'New account');
});

test('usage routing mutations refresh their own profile through authenticated teacher endpoints',async()=>{
 const h=harness();h.context.result=usageFixture();
 h.run("ai.role='teacher';ai.root='https://example.test';ai.token='teacher-a';refreshTeacher=()=>{};renderSetWorkspace=()=>{};let calls=[];service=async(path,options)=>{calls.push({path,options});return path==='/teacher/profile'?{teacher:{id:'teacher-a',name:'Teacher',username:'teacher'},config:{generationEnabled:true},keys:{openai:true,openrouter:true}}:result};initTeacherAccounts();$('teacher-fallback-enabled').checked=false;");
 await h.context.$('teacher-usage-settings').onsubmit({preventDefault(){}});
 assert.equal(h.run('calls[0].path'),'/teacher/usage');assert.equal(h.run('calls[0].options.method'),'PUT');
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(calls[0].options.body)')),{fallbackEnabled:false});
 assert.equal(h.run('calls[1].path'),'/teacher/profile');
 await h.context.$('teacher-usage-direct').onclick();assert.equal(h.run('calls[2].path'),'/teacher/usage/direct');assert.equal(h.run('calls[2].options.method'),'POST');
 assert.equal(h.run('calls[2].options.body'),undefined);assert.equal(h.run('calls[3].path'),'/teacher/profile');
});

test('usage panel keeps billing links and fallback setting without manual checkpoint controls',()=>{
 const page=require('../scripts/entries.cjs').markup(file=>fs.readFileSync(file,'utf8'),'teacher');
 for(const text of ['AI usage &amp; credits','Today (UTC)','This month (UTC)','Since tracking began','not backfilled','Other apps','not your actual account balance','https://platform.openai.com/settings/organization/billing/overview','https://platform.openai.com/usage'])assert(page.includes(text),text);
 for(const id of ['teacher-usage','teacher-usage-settings','teacher-fallback-enabled','teacher-usage-status','teacher-usage-direct'])assert(page.includes('id="'+id+'"'));
 for(const id of ['teacher-usage-checkpoint','teacher-balance-usd','teacher-balance-expiry','teacher-checkpoint-save','teacher-usage-balance'])assert(!page.includes('id="'+id+'"'));
});


test('entirely unknown attempts are not displayed as zero-dollar usage',()=>{
 const h=harness();h.context.row={nanoUsd:0,requests:2,unknownRequests:2,inputTokens:0,outputTokens:0};
 assert.match(h.run('usageAggregate(row)'),/^Unknown/);assert(!h.run('usageAggregate(row)').includes('$0'));
});

test('usage initialization has no checkpoint handler and fallback-only save sends its setting',async()=>{
 const h=harness();h.context.result=usageFixture();
 h.run("ai.role='teacher';ai.root='https://example.test';ai.token='teacher-a';let calls=[];service=async(path,options)=>{calls.push({path,options});return result};initTeacherAccounts();");
 assert.equal(typeof h.context.$('teacher-usage-checkpoint').onsubmit,'undefined');
 h.context.$('teacher-fallback-enabled').checked=false;
 await h.context.$('teacher-usage-settings').onsubmit({preventDefault(){}});
 assert.deepEqual(JSON.parse(h.run('JSON.stringify(calls[0].options.body)')),{fallbackEnabled:false});
 assert(!/teacher-usage-checkpoint|teacher-balance-usd|teacher-balance-expiry|teacher-checkpoint-save|teacher-usage-balance|manualBalance|usage\.balance|estimated credit remaining/i.test(fs.readFileSync('src/teacher.js','utf8')));
});


test('exhausted routing shows a server-scheduled UTC direct retry without new settings or timers',()=>{
 const h=harness();h.context.usage=usageFixture();
 h.context.usage.routing.nextDirectCheckAt=Date.UTC(2026,11,6,15,30,0);h.context.usage.routing.directRecheckDue=false;
 h.run('renderTeacherUsage(usage)');
 assert.match(h.context.$('teacher-usage-direct-check').textContent,/2026-12-06 15:30:00 UTC/);
 assert.match(h.context.$('teacher-usage-direct-check').textContent,/at most once per hour/);
 assert.match(h.context.$('teacher-usage-direct-check').textContent,/OpenRouter stays active until direct OpenAI succeeds/);
 h.context.usage.routing.directRecheckDue=true;h.run('renderTeacherUsage(usage)');
 assert.match(h.context.$('teacher-usage-direct-check').textContent,/due on the next new generation/);
 assert(!h.context.$('teacher-usage-direct-check').textContent.includes('15:30'));
 h.context.usage.routing.directExhausted=false;h.run('renderTeacherUsage(usage)');
 assert.equal(h.context.$('teacher-usage-direct-check').hidden,true);assert.equal(h.context.$('teacher-usage-direct-check').textContent,'');
});

test('automatic return copy explains manual override, cached playback, and new Marin recordings',()=>{
 const page=require('../scripts/entries.cjs').markup(file=>fs.readFileSync(file,'utf8'),'teacher');
 assert(page.includes('an immediate override'));
 assert(fs.readFileSync('src/teacher.js','utf8').includes('Cached playback does not trigger a check'));
 assert(page.includes('restores Marin for new recordings'));
 assert(page.includes('no background API calls'));assert(page.includes('without making a paid probe'));
 assert(!/id="teacher-(?:recheck|retry)-(?:interval|enabled)"/.test(page));
});


test('actual built teacher remembers an expiring session across reload and sign-out clears it without exporting it',async()=>{
 const profile={teacher:{id:'teacher-a',name:'Teacher',username:'teacher',isAdmin:false},config:{},keys:{groq:false,openrouter:false,openai:false},settings:{allowPaidText:false}},calls=[];
 const fetcher=async url=>{calls.push(new URL(url).pathname);const data=url.endsWith('/admin/access')?{...profile,token:'remembered-fixture-token',expiresAt:Date.now()+7200000}:url.endsWith('/teacher/profile')?profile:url.endsWith('/teacher/library')?{revision:0,library:{v:1,folders:[],placements:{}}}:url.endsWith('/teacher/preferences')?{presets:{}}:{sets:[]};return{ok:true,headers:{get:()=> 'application/json'},json:async()=>data};};
 const page=startBuiltPage('teacher',null,{fetch:fetcher});await new Promise(resolve=>setImmediate(resolve));page.elements.get('teacher-remember').checked=true;page.elements.get('teacher-login-kind').value='owner';page.elements.get('teacher-secret').value='fixture-password';await page.elements.get('teacher-connect').onsubmit({preventDefault(){},submitter:{id:'teacher-login'}});
 assert.equal(JSON.parse(page.storage.get('wordlab.teacher-session.v1')).token,'remembered-fixture-token');assert.equal(page.elements.get('teacher-secret').value,'');
 const downloads=[];page.context.Blob=Blob;page.context.URL=class extends URL{static createObjectURL(blob){downloads.push(blob);return 'blob:fixture';}static revokeObjectURL(){}};await page.elements.get('export-json').click();assert.equal(downloads.length,1,page.elements.get('backup-status').textContent);const exported=await downloads[0].text();assert.equal(exported.includes('remembered-fixture-token'),false);assert.equal(exported.includes('fixture-password'),false);
 calls.length=0;const restored=startBuiltPage('teacher',null,{storage:page.storage,fetch:fetcher});await new Promise(resolve=>setImmediate(resolve));assert.equal(restored.elements.get('setup-screen').hidden,false,JSON.stringify({calls,status:restored.elements.get('teacher-signin-status').textContent,teacherStatus:restored.elements.get('teacher-status').textContent,stored:restored.storage.has('wordlab.teacher-session.v1')}));assert.equal(restored.elements.get('teacher-workspace-actions').hidden,false);assert.equal(calls[0],'/api/teacher/profile');assert.equal(calls.includes('/api/admin/access'),false);
 restored.elements.get('teacher-workspace-logout').click();assert.equal(restored.storage.has('wordlab.teacher-session.v1'),false);calls.length=0;const signedOut=startBuiltPage('teacher',null,{storage:restored.storage,fetch:fetcher});await new Promise(resolve=>setImmediate(resolve));assert.equal(signedOut.elements.get('teacher-signin-screen').hidden,false);assert.deepEqual(calls,[]);
});
