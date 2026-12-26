const {test}=require('node:test'),assert=require('node:assert/strict');
const Learning=require('../src/learning.js');
const words=require('./fixtures/vocabulary-pack.json').words;
const ref=words.flatMap(Learning.practiceAudioPrompts);
for(const mode of ['spelling','vocabulary','mixed']){
 test(mode+' preserves Worker prompt order, IDs, skills and text',()=>{
  const expected=ref.filter(p=>mode!=='spelling'||p.skill==='spelling');
  assert.ok(expected.length>0);
  assert.deepEqual(Learning.requiredAudio(words,mode),expected);
 });
}
test('same key with stale text and duplicate clips cannot fill missing prompts',()=>{
 const words=[{word:'solid'},{word:'liquid'}];
 const clips=[{key:'0-s',text:'solid',status:'ready'},{key:'1-s',text:'vapor',status:'ready'}];
 const ready=()=>Learning.audioReady(words,'spelling',clips);
 assert.equal(ready(),false);
 clips[1]=clips[0];assert.equal(ready(),false);
 clips[1]={key:'1-s',text:'liquid',status:'ready'};assert.equal(ready(),true);
 clips[1].status='failed';assert.equal(ready(),false);
});
