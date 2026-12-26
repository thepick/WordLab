const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const ctx=vm.createContext({Learning:require('../src/learning.js'),SharedReview:require('../src/shared-review.js')});
const run=source=>vm.runInContext(source,ctx);
for(const name of ['private-storage','sharing'])run(fs.readFileSync('src/'+name+'.js','utf8'));
test('a dropped reply can only confirm the matching public pack and assignment',async()=>{
 const pack={id:'old',version:4,words:[{word:'solid'}]},practice={mode:'spelling',allowHints:true,retypeOnMiss:true,allowVariants:false};
 ctx.request={body:{pack,...practice,visibility:'public'}};
 for(const change of [{},{practice:{...practice,retypeOnMiss:false}},{pack:{...pack,version:3}},{visibility:'class'},{audioStatus:{ready:0,total:1}}]){
  const calls=[];
  ctx.service=async path=>{calls.push(path);if(path==='/admin/publish')throw Error('lost');return {pack,practice,visibility:'public',audioStatus:{ready:1,total:1},...change}};
  const result=run('publishSnapshot(request,()=>true)');
  if(Object.keys(change).length)await assert.rejects(result);else assert.equal((await result).pack,pack);
  assert.deepEqual(calls,['/admin/publish','/packs/old']);
 }
});
