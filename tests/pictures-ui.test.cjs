const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function harness(){
 const elements=new Map();const element=()=>({dataset:{},value:'',textContent:'',hidden:false,disabled:false,checked:false,children:[],append(...v){this.children.push(...v);},replaceChildren(...v){this.children=v;},setAttribute(name,value){this[name]=value;},removeAttribute(name){delete this[name];},addEventListener(){},classList:{toggle(){}}});
 const get=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
 const list={id:'set',packId:'set',remoteVersion:2,packVersion:2,updatedAt:1,media:{display:'hidden',tests:false}},calls=[];
 const context=vm.createContext({$:get,document:{createElement:element,activeElement:null},state:{lists:[list]},ai:{role:'teacher',token:'token',root:'https://test'},selectedList:()=>list,loadVocabulary:async()=>[{word:'kind',vocabulary:{definition:'Helpful to others.'}},{word:'rock',image:{id:'old'},vocabulary:{definition:'A solid mineral.'}}],vocabularyRevision:()=>({version:list.packVersion}),sameVocabularyRevision:()=>true,workspaceSavePending:()=>false,editorInline:false,hasSpellingDrafts:()=>false,autosaveTeacherSet:async()=>{},newListId:()=> 'request',setTimeout:()=>1,clearTimeout(){},pictureButton:()=>element(),service:async(path,options)=>{calls.push({path,options});if(path.endsWith('/config'))return {enabled:true,keyConfigured:true,estimatePerPictureUsd:.1};if(options?.method==='POST')return {id:'job',status:'complete',entries:[]};return {jobs:[]};}});
 vm.runInContext(fs.readFileSync('src/pictures.js','utf8'),context);return {context,get,list,calls,run:code=>vm.runInContext(code,context)};
}
test('picture generation defaults to missing only and preserves disabled inclusion',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');h.get('pictures-max').value='1';h.get('pictures-budget').value='0.10';await h.run('generatePictures()');const call=h.calls.find(c=>c.path==='/teacher/pictures/jobs' && c.options?.method==='POST');assert.equal(call.options.body.maxPictures,undefined);assert.equal(call.options.body.maxCostUsd,undefined);assert.equal(call.options.body.replaceWords,undefined);assert.equal(call.options.requestId,'request');assert.equal(h.list.media.display,'hidden');});
test('paid request is blocked while wording is unfinished',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');h.context.editorInline=true;await h.run('generatePictures()');assert.equal(h.calls.some(c=>c.options?.method==='POST'),false);assert.match(h.get('pictures-status').textContent,/unfinished edits/i);});
test('account switch ignores stale configuration and jobs',async()=>{const h=harness();let release;h.context.service=async()=>{await new Promise(r=>release=r);return {enabled:true,keyConfigured:true,estimatePerPictureUsd:3};};const pending=h.run('refreshPictures(selectedList())');await Promise.resolve();h.context.ai.token='other';release();await pending;assert.notEqual(h.get('pictures-config').textContent.includes('3.00 USD'),true);});
test('picture requests need no count or credit allowance',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');await h.run('generatePictures()');const call=h.calls.find(c=>c.options?.method==='POST');assert(call);assert.equal(call.options.body.maxPictures,undefined);assert.equal(call.options.body.maxCostUsd,undefined);});

test('duplicate clicks cannot schedule two paid jobs while private save is pending',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');let release;h.context.autosaveTeacherSet=()=>new Promise(r=>release=r);h.get('pictures-max').value='1';h.get('pictures-budget').value='0.25';const first=h.run('generatePictures()');while(!release)await Promise.resolve();await h.run('generatePictures()');release();await first;assert.equal(h.calls.filter(c=>c.path==='/teacher/pictures/jobs' && c.options?.method==='POST').length,1);});
test('a local edit during private save blocks generation from stale definitions',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');h.context.autosaveTeacherSet=async()=>{h.list.updatedAt++;};h.get('pictures-max').value='1';h.get('pictures-budget').value='0.25';await h.run('generatePictures()');assert.equal(h.calls.some(c=>c.options?.method==='POST'),false);assert.match(h.get('pictures-status').textContent,/changed while saving/);});
test('candidate actions use expected saved version and apply approval through guarded helper',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');let applied=0;h.context.applyPictureApproval=async(list,response,revision,active)=>{assert.equal(active(),true);applied++;};await h.run("pictureJobAction(picturesContext,{id:'job'},'approve','kind')");assert.equal(applied,1);const call=h.calls.find(c=>c.path.endsWith('/approve'));assert.equal(call.options.body.expectedVersion,2);assert.equal(call.options.body.word,'kind');assert.match(h.get('pictures-status').textContent,/update the student link/);});
test('regeneration sends exact selected word and feedback without replacing unrelated images',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');h.get('pictures-max').value='1';h.get('pictures-budget').value='0.25';await h.run("generatePictures(['rock'],'Show the texture clearly.')");const call=h.calls.find(c=>c.path==='/teacher/pictures/jobs' && c.options?.method==='POST');assert.deepEqual(Array.from(call.options.body.replaceWords),['rock']);assert.equal(call.options.body.feedback,'Show the texture clearly.');assert.equal(h.list.media.display,'hidden');});

test('approved gallery pictures retain feedback and regeneration without approve/remove actions',async()=>{const h=harness();await h.run('refreshPictures(selectedList())');h.run("picturesContext.jobs=[{id:'job',status:'complete',entries:[{word:'kind',status:'approved',image:{id:'fixture'}}]}];renderPictureJobs(picturesContext)");const texts=[];function visit(node){texts.push(node.textContent);for(const child of node.children || [])visit(child);}visit(h.get('pictures-gallery'));assert(texts.includes('Regenerate'));assert(!texts.includes('Approve'));assert(!texts.includes('Remove'));});
test('refresh status reloads missing-key readiness',async()=>{const h=harness();h.run('initPicturesUI()');await h.run('refreshPictures(selectedList())');h.context.service=async path=>path.endsWith('/config')?{enabled:true,keyConfigured:false}:{jobs:[]};await h.get('pictures-refresh').onclick();assert.equal(h.get('pictures-generate').disabled,true);assert.match(h.get('pictures-config').textContent,/OpenAI key/);});

test('top image button uses the existing paid action without a credit estimate',async()=>{
 const h=harness();h.run('initPicturesUI()');await h.run('refreshPictures(selectedList())');
 assert.equal(h.get('pictures-generate-main').hidden,false);assert.equal(h.get('pictures-generate-main').disabled,false);
 await h.get('pictures-generate-main').onclick();const sent=h.calls.filter(c=>c.path==='/teacher/pictures/jobs'&&c.options?.method==='POST');assert.equal(sent.length,1);assert.equal(sent[0].options.body.replaceWords,undefined);
});
test('top image action disables for unsaved edits and fully pictured sets without paid requests',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');h.context.workspaceSavePending=()=>true;await h.run('refreshPictures(selectedList())');assert.equal(h.get('pictures-generate-main').disabled,true);
 h.context.workspaceSavePending=()=>false;h.context.loadVocabulary=async()=>[{word:'rock',image:{id:'existing'},vocabulary:{definition:'A solid mineral.'}}];await h.run('refreshPictures(selectedList())');assert.equal(h.get('pictures-generate-main').disabled,true);assert.equal(h.calls.some(c=>c.options?.method==='POST'),false);
});

test('picture controls omit speculative balances and per-job reservations',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');
 for(const balance of [{remainingNanoUsd:1000000000},{remainingNanoUsd:0},{remainingNanoUsd:null},{expired:true},{unknownRequests:2}]){
  h.context.balance=balance;h.run('picturesContext.config.balance=balance;renderPictureActions(picturesContext)');assert.equal(h.get('pictures-cost').textContent,'');assert.equal(h.get('pictures-config').textContent,'');assert.equal(h.get('pictures-config').hidden,true);
 }
 h.run("picturesContext.jobs=[{id:'job',status:'complete',reservedCostUsd:.25,maxCostUsd:1,entries:[]}];renderPictureJobs(picturesContext)");
 const texts=[];function visit(node){texts.push(node.textContent);for(const child of node.children||[])visit(child);}visit(h.get('pictures-gallery'));assert.doesNotMatch(texts.join(' '),/credit reservation|allowance|unpriced|estimated/i);
 const page=fs.readFileSync('src/page.html','utf8');assert.doesNotMatch(page,/id="pictures-cost"|aria-describedby="pictures-cost"/);
});
test('job polling refreshes generation readiness without balance commentary',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');h.context.service=async path=>path.endsWith('/config')?{enabled:true,keyConfigured:false,estimatePerPictureUsd:.1,balance:{unknownRequests:1}}:{jobs:[]};await h.run('pollPictures(picturesContext)');assert.equal(h.get('pictures-generate-main').disabled,true);assert.equal(h.get('pictures-cost').textContent,'');
});

test('balance check is offered with the teacher image estimate and hidden on reset',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');assert.equal(h.get('pictures-balance').hidden,false);assert.equal(h.calls.some(c=>c.options?.method==='POST'),false);h.run('resetPicturesUI()');assert.equal(h.get('pictures-balance').hidden,true);
});

test('regeneration shows immediate progress before save completes and real job stages afterward',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');let release;h.context.autosaveTeacherSet=()=>new Promise(r=>release=r);
 const pending=h.run("generatePictures(['rock'],'Show the texture.')");while(!release)await Promise.resolve();
 assert.equal(h.get('pictures-progress').hidden,false);assert.match(h.get('pictures-progress-label').textContent,/rock|Saving|Preparing/i);assert.equal(h.get('pictures-progress-bar').value,undefined);
 release();await pending;
 for(const [status,label]of [['queued',/queued/i],['planning',/planning/i],['rendering',/creating/i],['reviewing',/checking/i],['candidate',/ready for review/i],['failed',/attention|failed|could not/i],['uncertain',/uncertain|not confirmed/i]]){
  h.context.stage=status;h.run("picturesContext.jobs=[{id:'new',status:['queued','planning','rendering','reviewing'].includes(stage)?'running':'complete',entries:[{word:'rock',status:stage}]}];renderPictureActions(picturesContext)");assert.match(h.get('pictures-progress-label').textContent,label);assert.equal(h.get('pictures-progress-bar').value===undefined,['queued','planning','rendering','reviewing'].includes(status));
 }
 h.run('resetPicturesUI()');assert.equal(h.get('pictures-progress').hidden,true);
});
test('image limits are absent and polling errors preserve a visible waiting indicator',async()=>{
 const page=fs.readFileSync('src/page.html','utf8');assert.doesNotMatch(page,/id="pictures-max"|id="pictures-budget"/);
 const h=harness();await h.run('refreshPictures(selectedList())');h.run("picturesContext.jobs=[{id:'new',status:'running',entries:[{word:'kind',status:'rendering'}]}]");h.context.service=async()=>{throw Error('Network unavailable');};await h.run('pollPictures(picturesContext)');assert.match(h.get('pictures-progress-label').textContent,/waiting|refresh/i);assert.equal(h.get('pictures-progress-bar').value,undefined);
});

test('failed regeneration is shown at the requested word instead of an older approval',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');h.run("picturesContext.jobs=[{id:'old',status:'complete',entries:[{word:'rock',status:'approved'}]}]");h.context.service=async()=>{const error=Error('POST failed');error.status=400;throw error;};await h.run("generatePictures(['rock'],'Retry.')");assert.match(h.run("pictureWordProgress(picturesContext,'rock').text"),/POST failed/);assert.equal(h.run("pictureWordProgress(picturesContext,'rock').active"),false);
});
test('removed and approved entries retain their actual status when remaining work is canceled',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');
 h.run("picturesContext.jobs=[{id:'job',status:'complete',entries:[{word:'rock',status:'removed'}]}];renderPictureActions(picturesContext)");assert.match(h.get('pictures-progress-label').textContent,/removed/i);assert.doesNotMatch(h.get('pictures-progress-label').textContent,/ready for review/i);
 h.run("picturesContext.jobs=[{id:'job',status:'cancelled',entries:[{word:'rock',status:'approved'},{word:'kind',status:'queued'}]}];renderPictureActions(picturesContext)");assert.match(h.run("pictureWordProgress(picturesContext,'rock').text"),/Approved/);assert.match(h.run("pictureWordProgress(picturesContext,'kind').text"),/Canceled/);
});
test('older polls cannot overwrite newer running progress',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');let release,old=true;h.context.service=async path=>path.endsWith('/config')?{enabled:true,keyConfigured:true}:old?new Promise(r=>release=r):{jobs:[{id:'new',status:'running',entries:[{word:'kind',status:'rendering'}]}]};const pending=h.run('pollPictures(picturesContext)');while(!release)await Promise.resolve();old=false;await h.run('pollPictures(picturesContext)');release({jobs:[]});await pending;assert.match(h.get('pictures-progress-label').textContent,/Creating/);assert.equal(h.get('pictures-generate-main').disabled,true);
});
test('bulk preparation marks only missing words as processing',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');let release;h.context.autosaveTeacherSet=()=>new Promise(r=>release=r);const pending=h.run('generatePictures()');while(!release)await Promise.resolve();assert.equal(h.run("pictureWordProgress(picturesContext,'kind').active"),true);assert.equal(h.run("pictureWordProgress(picturesContext,'rock').active"),false);release();await pending;
});

test('canceled entries from the actual API are distinct from removed candidates',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');h.run("picturesContext.jobs=[{id:'job',status:'cancelled',entries:[{word:'rock',status:'removed',cancelled:true,message:'Canceled. Requests already sent may still be charged.'}]}];renderPictureActions(picturesContext)");assert.match(h.run("pictureWordProgress(picturesContext,'rock').text"),/Canceled/);assert.doesNotMatch(h.get('pictures-progress-label').textContent,/candidate.*removed/i);
});
test('lost POST responses recover the matching saved job without paid resubmission',async()=>{
 const h=harness();await h.run('refreshPictures(selectedList())');let posts=0,job;
 h.context.service=async(path,options)=>{if(options?.method==='POST'){posts++;job={id:'accepted',requestId:options.requestId,status:'running',entries:[{word:'rock',status:'rendering'}]};throw Error('Connection lost');}return path.endsWith('/config')?{enabled:true,keyConfigured:true}:{jobs:job?[job]:[]};};
 await h.run("generatePictures(['rock'],'Retry.')");assert.equal(posts,1);assert.match(h.get('pictures-progress-label').textContent,/Creating/);assert.equal(h.run('picturesContext.unconfirmed'),null);assert.doesNotMatch(h.get('pictures-status').textContent,/Connection lost/);
});
test('a request that never reached the server can be explicitly retried with the exact id and payload',async()=>{
 const h=harness();h.run('initPicturesUI()');await h.run('refreshPictures(selectedList())');const requests=[];
 h.context.service=async(path,options)=>{if(options?.method==='POST'){requests.push(options);if(requests.length===1)throw Error('Connection lost');return{id:'recovered',requestId:options.requestId,status:'running',entries:[{word:'rock',status:'rendering'}]};}return path.endsWith('/config')?{enabled:true,keyConfigured:true}:{jobs:[]};};
 await h.run("generatePictures(['rock'],'Improve clarity.')");assert.equal(requests.length,1);assert.equal(h.get('pictures-refresh').textContent,'Retry picture request');assert.equal(h.get('pictures-generate-main').disabled,true);
 await h.get('pictures-refresh').onclick();assert.equal(requests.length,2);assert.equal(requests[0].requestId,requests[1].requestId);assert.deepEqual(requests[0].body,requests[1].body);assert.equal(h.run('picturesContext.unconfirmed'),null);
});
