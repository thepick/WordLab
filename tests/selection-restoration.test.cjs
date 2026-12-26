const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function harness(restoring=true){
 const context=vm.createContext({entryPage:'teacher',Vocabulary:require('../src/vocabulary.js'),structuredClone,restoringTeacherSets:restoring,
  state:{lists:[],settings:{selected:{}},progress:{},learning:{},familiar:{}},ai:{role:'teacher',token:'fixture'},listId:'chosen',
  dictionary:()=>({}),newListId:()=> 'imported',now:()=>1,renderSetup(){},save(){}});
 vm.runInContext(fs.readFileSync('src/set-storage.js','utf8'),context);
 vm.runInContext((fs.readFileSync('src/coach.js','utf8')+'\n'+fs.readFileSync('src/editor.js','utf8')),context);
 vm.runInContext("findPackList=()=>null;saveVocabulary=async(list,rows,metadata)=>Object.assign(list,metadata);pack={kind:'spellingcoach-pack',v:1,id:'remote',name:'Remote',version:1,words:[{word:'cat',vocabulary:null}]}",context);
 return{context,run:code=>vm.runInContext(code,context)};
}
test('background restore imports content without selecting it; explicit imports still select',async()=>{
 for(const restoring of [true,false]){const h=harness(restoring);await h.run('importPack(pack)');assert.equal(h.run('state.lists.length'),1);assert.equal(h.run('listId'),restoring?'chosen':'imported');}
});
test('an unchanged background import preserves the current selection',async()=>{
 const h=harness();h.run("existing={id:'old',packVersion:1,words:['cat']};findPackList=()=>existing;loadVocabulary=async()=>pack.words;outputPack=()=>pack");
 await h.run('importPack(pack)');assert.equal(h.run('listId'),'chosen');
});
test('a failed background restore cannot undo a choice made while its save was pending',async()=>{
 const h=harness();h.run("saveVocabulary=async()=>{listId='new-choice';throw Error('Storage unavailable')}");
 await assert.rejects(h.run('importPack(pack)'),/Storage unavailable/);assert.equal(h.run('listId'),'new-choice');assert.equal(h.run('state.lists.length'),0);
});
