const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Vocabulary=require('../src/vocabulary.js'),WordListImport=require('../src/word-list-import.js');
function harness() {
 assert(fs.existsSync('src/word-list-upload.js'),'Upload word list controller is missing');
 const elements=new Map(),revoked=[];
 const get=id=>{if(!elements.has(id))elements.set(id,{value:'',hidden:false,disabled:false,open:id==='create-list-dialog',textContent:'',files:[],dataset:{},classList:{toggle(){}},listeners:{},
  addEventListener(type,fn){this.listeners[type]=fn;},setCustomValidity(){},removeAttribute(name){delete this[name];},setAttribute(name,value){this[name]=value;},setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;},focus(){this.focused=true;}});return elements.get(id);};
 const context=vm.createContext({Vocabulary,WordListImport,Blob,Uint8Array,btoa,TextDecoder,
  URL:{createObjectURL:()=> 'blob:screenshot',revokeObjectURL:url=>revoked.push(url)},
  $:get,entryPage:'teacher',ai:{role:'teacher',token:'a',root:'https://example.test'},state:{id:'a'},listDraft:{id:null},
  draftWords:()=>get('create-list-words').value.split('\n').filter(Boolean),
  editorStatus:message=>get('list-editor-status').textContent=message,
  service:async()=>({words:['cat','dog'],uncertain:['dog']}),
  processTermImage:async()=>({image:{type:'image/png'},blob:new Blob(['image'],{type:'image/png'})})});
 vm.runInContext(fs.readFileSync('src/word-list-upload.js','utf8'),context);
 vm.runInContext('initWordListUpload();resetWordListUpload()',context);
 return {get,context,revoked,run:code=>vm.runInContext(code,context)};
}
test('extraction merges into the single editable draft without another Add step',async()=>{
 const h=harness();h.get('create-list-words').value='old\ncat';h.get('word-list-source-text').value='1. cat\n2. dog';
 await h.get('word-list-extract').onclick();
 assert.equal(h.get('create-list-words').value,'old\ncat\ndog');assert.equal(h.get('create-list-words').focused,true);assert.equal(h.get('create-list-words').selectionStart,'old\ncat\n'.length);
 assert.match(h.get('word-list-uncertain').textContent,/dog/);
 assert.equal(h.get('word-list-extract').hidden,true);assert.equal(h.get('save-list-draft').hidden,false);
});
test('provider failures preserve manually entered words and show recovery',async()=>{
 const h=harness();h.get('create-list-words').value='existing';h.get('word-list-source-text').value='cat';
 h.context.service=async()=>{throw Error('Connection interrupted.');};await h.get('word-list-extract').onclick();
 assert.equal(h.get('create-list-words').value,'existing');assert.match(h.get('word-list-status').textContent,/Connection interrupted/);
 assert.equal(h.get('save-list-draft').disabled,false);
});

test('Extract words is emphasized only when a valid image or text source is ready',async()=>{
 const h=harness();h.get('word-entry-upload').onclick();
 assert.equal(h.get('word-list-extract')['data-source-ready'],'false');
 h.get('word-list-source-text').value='apple';h.get('word-list-source-text').oninput();
 assert.equal(h.get('word-list-extract')['data-source-ready'],'true');
 h.get('word-list-source-text').value='';h.get('word-list-source-text').oninput();
 assert.equal(h.get('word-list-extract')['data-source-ready'],'false');
 await h.get('word-list-file').onchange({target:{files:[{name:'photo.png'}],value:''}});
 assert.equal(h.get('word-list-extract')['data-source-ready'],'true');
 h.get('word-list-clear').onclick();assert.equal(h.get('word-list-extract')['data-source-ready'],'false');
 h.get('word-list-source-text').value='x'.repeat(20001);h.get('word-list-source-text').oninput();
 assert.equal(h.get('word-list-extract')['data-source-ready'],'false');
});

test('image readiness waits for the preview layout before focusing the next action',async()=>{
 const h=harness();let decoded;
 h.get('word-list-source-image').decode=()=>new Promise(resolve=>decoded=resolve);
 const pending=h.get('word-list-file').onchange({target:{files:[{name:'photo.png'}],value:''}});
 for(let i=0;i<8 && !decoded;i++)await Promise.resolve();
 assert.equal(typeof decoded,'function');assert.notEqual(h.get('word-list-extract').focused,true);
 decoded();await pending;assert.equal(h.get('word-list-extract').focused,true);assert.equal(h.get('word-list-extract').disabled,false);
});
test('a closed/reopened editor ignores an older extraction without unlocking a newer one',async()=>{
 const h=harness();let release;h.context.service=async()=>{await new Promise(resolve=>release=resolve);return {words:['old'],uncertain:[]};};
 h.get('word-list-source-text').value='old';const first=h.get('word-list-extract').onclick();await Promise.resolve();
 h.run('resetWordListUpload();listDraft={id:null}');h.get('word-list-source-text').value='new';
 h.context.service=async()=>({words:['new'],uncertain:[]});await h.get('word-list-extract').onclick();release();await first;
 assert.equal(h.get('create-list-words').value,'new');
});
test('account switches and duplicate clicks cannot apply a stale paid extraction',async()=>{
 const h=harness();let release,calls=0;h.context.service=async()=>{calls++;await new Promise(resolve=>release=resolve);return {words:['private'],uncertain:[]};};
 h.get('word-list-source-text').value='private';const pending=h.get('word-list-extract').onclick();await Promise.resolve();
 await h.get('word-list-extract').onclick();h.context.ai.token='b';release();await pending;
 assert.equal(calls,1);assert.equal(h.get('create-list-words').value,'');
});
test('image upload uses bounded processing and releases its transient preview on reset',async()=>{
 const h=harness();let body;h.context.service=async(path,options)=>{body=options.body;return {words:['photo'],uncertain:[]};};
 const input=h.get('word-list-file');input.files=[{name:'workbook.png',size:5}];await input.onchange({target:input});
 assert.equal(h.get('word-list-source-image').src,'blob:screenshot');await h.get('word-list-extract').onclick();
 assert.equal(body.consent,true);assert.equal(body.base64,btoa('image'));assert.equal(body.text,undefined);
 h.run('resetWordListUpload()');assert.deepEqual(h.revoked,['blob:screenshot']);assert.equal(h.get('create-list-words').value,'photo');
});
test('text files load as source and failed overflow does not replace the word draft',async()=>{
 const h=harness(),input=h.get('word-list-file');input.files=[{name:'words.txt',size:12,arrayBuffer:async()=>new TextEncoder().encode('1. cat\n2. dog').buffer}];
 await input.onchange({target:input});assert.equal(h.get('word-list-source-text').value,'1. cat\n2. dog');
 h.get('create-list-words').value=Array.from({length:200},(_,i)=>'term'+i).join('\n');const before=h.get('create-list-words').value;
 await h.get('word-list-extract').onclick();assert.equal(h.get('create-list-words').value,before);
 assert.match(h.get('word-list-status').textContent,/200/);
});
test('failed retries preserve edits in the canonical draft',async()=>{
 const h=harness();h.get('word-list-source-text').value='cat';await h.get('word-list-extract').onclick();
 h.get('create-list-words').value='corrected cat';let reject;
 h.context.service=()=>new Promise((resolve,no)=>reject=no);
 const retry=h.get('word-list-extract').onclick();
 assert.equal(h.get('create-list-words-field').hidden,false);assert.equal(h.get('create-list-words').value,'corrected cat');
 assert.equal(h.get('create-list-words').disabled,true);
 reject(Error('offline'));await retry;
 assert.equal(h.get('create-list-words').value,'corrected cat');
 assert.equal(h.get('create-list-words').disabled,false);
 assert.equal(h.get('create-list-words').value,'corrected cat');
});
test('a successful retry adds to the preserved draft and unlocks review',async()=>{
 const h=harness();h.get('word-list-source-text').value='cat';await h.get('word-list-extract').onclick();
 let release;h.context.service=()=>new Promise(resolve=>release=resolve);
 const retry=h.get('word-list-extract').onclick();assert.equal(h.get('create-list-words').disabled,true);
 release({words:['replacement'],uncertain:[]});await retry;
 assert.equal(h.get('create-list-words').value,'cat\ndog\nreplacement');assert.equal(h.get('create-list-words').disabled,false);
});
test('binary pasted text and corrupt UTF-8 files never dispatch extraction or change the main draft',async()=>{
 const h=harness();let calls=0;h.context.service=async()=>{calls++;return {words:['bad'],uncertain:[]};};
 h.get('create-list-words').value='keep';
 for(const text of ['cat\u0000dog','cat\u007fdog','cat\u0085dog','cat\ufffddog','cat\ud800dog']) {
  h.get('word-list-source-text').value=text;await h.get('word-list-extract').onclick();
  assert.equal(calls,0);assert.match(h.get('word-list-status').textContent,/text|UTF-8/i);
 }
 for(const bytes of [[0xc3,0x28],[0xff,0xfe,0x61,0],[0x63,0,0x61,0x74]]) {
  const input=h.get('word-list-file');input.files=[{name:'words.txt',size:bytes.length,arrayBuffer:async()=>new Uint8Array(bytes).buffer}];
  await input.onchange({target:input});await h.get('word-list-extract').onclick();assert.equal(calls,0);
 }
 assert.equal(h.get('create-list-words').value,'keep');
});
test('UTF-8 BOM, tabs and newlines remain valid source text',async()=>{
 const h=harness(),input=h.get('word-list-file');
 input.files=[{name:'words.tsv',size:16,arrayBuffer:async()=>new TextEncoder().encode('\ufeff1.\tcat\r\n2.\tdog').buffer}];
 await input.onchange({target:input});assert.equal(h.get('word-list-source-text').value,'1.\tcat\r\n2.\tdog');
 await h.get('word-list-extract').onclick();assert.equal(h.get('create-list-words').value,'cat\ndog');
});
test('upload reset and selection do not unlock a save lock owned by CSV',async()=>{
 const h=harness();h.get('save-list-draft').disabled=true;
 h.get('word-list-clear').onclick();assert.equal(h.get('save-list-draft').disabled,true);
 const input=h.get('word-list-file');input.files=[{name:'words.png',size:5}];await input.onchange({target:input});
 assert.equal(h.get('save-list-draft').disabled,true);assert.equal(h.get('word-list-source-image').src,undefined);
});
test('switching input methods and sources retains the edited canonical draft without a paid request',async()=>{
 const h=harness();let calls=0;h.context.service=async()=>{calls++;return {words:['cat'],uncertain:[]};};
 h.get('create-list-words').value='keep';
 h.get('word-entry-upload').onclick();assert.equal(h.get('create-list-words-field').hidden,true);
 assert.equal(h.get('save-list-draft').hidden,true);assert.equal(h.run('wordListCanSave()'),false);
 h.get('word-list-source-text').value='cat';await h.get('word-list-extract').onclick();
 h.get('create-list-words').value='keep\ncorrected cat';
 h.get('word-list-change').onclick();assert.equal(h.run('wordListCanSave()'),false);
 h.get('word-entry-manual').onclick();assert.equal(h.get('create-list-words').value,'keep\ncorrected cat');assert.equal(h.get('create-list-words-field').hidden,false);
 assert.equal(h.run('wordListCanSave()'),true);assert.equal(calls,1);
 h.get('word-entry-upload').onclick();h.get('word-list-return').onclick();
 assert.equal(h.get('create-list-words').value,'keep\ncorrected cat');assert.equal(calls,1);
});

test('duplicate-only extraction preserves spelling and reports no new words',async()=>{
 const h=harness();h.get('create-list-words').value='Cat\nDog';h.get('word-list-source-text').value='cat dog';
 await h.get('word-list-extract').onclick();
 assert.equal(h.get('create-list-words').value,'Cat\nDog');assert.match(h.get('word-list-status').textContent,/already/);
});

test('the combined limit applies after normalization and never truncates the draft',async()=>{
 const h=harness();h.get('create-list-words').value=Array.from({length:199},(_,i)=>'term'+i).join('\n');
 h.get('word-list-source-text').value='new';h.context.service=async()=>({words:['New','new',' NEW '],uncertain:[]});
 await h.get('word-list-extract').onclick();
 assert.equal(h.get('create-list-words').value.split('\n').length,200);
 assert.equal(h.get('create-list-words').value.split('\n').at(-1),'New');
});

test('pending extraction locks modes and returning to an older source cannot apply a result',async()=>{
 const h=harness();let release;h.context.service=()=>new Promise(resolve=>release=resolve);
 h.get('word-entry-upload').onclick();h.get('word-list-source-text').value='cat';
 const pending=h.get('word-list-extract').onclick();
 assert.equal(h.get('word-entry-manual').disabled,true);h.get('word-entry-manual').onclick();
 assert.equal(h.run('wordListCanSave()'),false);
 h.run('resetWordListUpload()');h.get('create-list-words').value='new draft';
 release({words:['stale'],uncertain:[]});await pending;
 assert.equal(h.get('create-list-words').value,'new draft');
});

test('extraction disclosure names OpenAI credits and retains source and retry warnings',()=>{
 const page=require('../scripts/entries.cjs').markup(file=>fs.readFileSync(file,'utf8'),'teacher');
 const notice=page.match(/<p id="word-list-cost"[^>]*>([^<]+)<\/p>/)[1];
 assert.match(notice,/OpenAI.*your.*OpenAI key.*API credits/);
 assert.match(notice,/source is sent to OpenAI for analysis/);
 assert.match(notice,/not saved with the set/);
 assert.match(notice,/Each retry may use additional credits/);
 assert(!/Gemini|OpenRouter/.test(notice));
});
