const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function audioHarness(){
 const timers=[],paints=[],document={hidden:false};let plays=0;
 const c=vm.createContext({document,state:{},setTimeout:(fn,ms)=>{const timer={fn,ms};timers.push(timer);return timer;},clearTimeout:t=>{if(t)t.canceled=true;},requestAnimationFrame:fn=>paints.push(fn),play:()=>plays++});
 vm.runInContext((fs.readFileSync('src/dictation-ui.js','utf8')+'\n'+fs.readFileSync('src/recording-editor.js','utf8')),c);
 return {c,timers,paints,document,plays:()=>plays,run:code=>vm.runInContext(code,c),fire(){for(const p of paints.splice(0))p();for(const t of timers.splice(0))if(!t.canceled)t.fn();}};
}
test('entry audio waits for paint and a second, while normal playback stays immediate',()=>{
 const h=audioHarness();h.run('schedulePracticeAudio(play,1000,()=>true)');assert.equal(h.plays(),0);assert.equal(h.timers.length,0);
 h.paints.shift()();assert.equal(h.timers[0].ms,1000);assert.equal(h.plays(),0);h.fire();assert.equal(h.plays(),1);
 h.run('schedulePracticeAudio(play,0,()=>true)');assert.equal(h.plays(),2);
});
test('navigation, manual replay, a different question, and backgrounding cancel pending entry audio',()=>{
 for(const cancel of ['stopRecording()','state={}','valid=false','document.hidden=true']){
  const h=audioHarness();h.run('let valid=true;schedulePracticeAudio(play,1000,()=>valid)');h.run(cancel);h.fire();assert.equal(h.plays(),0,cancel);
 }
 const h=audioHarness();h.run('schedulePracticeAudio(play,1000,()=>true)');h.paints.shift()();h.run('stopRecording()');h.fire();assert.equal(h.plays(),0);
});

test('backgrounding cancels device speech as well as a pending first recording',()=>{
 const h=audioHarness();let changed,canceled=0;
 h.c.$=()=>({addEventListener(){}});h.c.speech=true;h.c.speechSynthesis={cancel:()=>canceled++};h.document.addEventListener=(event,fn)=>{if(event==='visibilitychange')changed=fn;};
 h.run('initDictation();schedulePracticeAudio(play,1000,()=>true)');h.document.hidden=true;changed();h.document.hidden=false;h.fire();
 assert.equal(h.plays(),0);assert.equal(canceled,1);
});
test('draft mode metadata survives cleaning only when valid',()=>{
 const c=vm.createContext({GenerationSettings:require('../src/generation-settings.js')});vm.runInContext(fs.readFileSync('src/state.js','utf8'),c);
 for(const mode of ['mixed','spelling','vocabulary'])assert.equal(vm.runInContext(`listMetadata({draftPracticeMode:'${mode}'}).draftPracticeMode`,c),mode);
 assert.equal(vm.runInContext('listMetadata({draftPracticeMode:"invalid"}).draftPracticeMode',c),undefined);
});

test('new signed-in teacher sets start mixed and local student lists keep their original defaults',()=>{
 for(const entryPage of ['teacher','offline','student']){
  const c=vm.createContext({entryPage,ai:{role:'teacher',token:'fixture'},GenerationSettings:require('../src/generation-settings.js'),newListId:()=> 'new',wordsUnique:words=>words,dictionary:()=>({}),now:()=> 'now',state:{lists:[],settings:{selected:{}}},save(){},renderSetup(){}});
  const source=fs.readFileSync('src/app.js','utf8').replace('// BUILD:SETUP',()=>fs.readFileSync('src/setup.js','utf8'));vm.runInContext(source.match(/^function addList\(.*$/m)[0],c);
  const list=vm.runInContext("addList('Words',['apple','Bangkok'],{})",c);assert.equal(list.draftPracticeMode,entryPage==='teacher'?'mixed':undefined);assert.deepEqual(Array.from(list.words),['apple','Bangkok']);
 }
});
test('preparation follows terms, mode, vocabulary, audio and share in the document',()=>{
 const page=require('../scripts/entries.cjs').markup(file=>fs.readFileSync(file,'utf8'),'teacher');const positions=['workspace-terms-section','workspace-mode-slot','workspace-vocabulary','workspace-audio','workspace-share-slot'].map(id=>page.indexOf('id="'+id+'"'));
 assert(positions.every((p,i)=>p>=0&&(!i||p>positions[i-1])),positions.join(','));
 assert(!page.includes('Optional vocabulary'));assert(!page.includes('Vocabulary &amp; pictures'));
 assert.match(page,/id="ai-generate">Generate vocabulary<\/button>/);
});
