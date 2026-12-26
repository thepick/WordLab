const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Vocabulary=require('../src/vocabulary.js');
const MediaModel=require('../src/media-model.js');

function harness(mode='replace'){
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id);};
 Object.assign(get('terms-target'),{value:'list'});Object.assign(get('terms-merge'),{value:mode});Object.assign(get('terms-name'),{value:'Imported'});
 const row={word:'Apple',id:'stable-row',promptType:'definition',vocabulary:{senseId:'stable-sense',partOfSpeech:'noun',definition:'A fruit.',examples:['Apple is a fruit.'],clozeQuestions:[],meaningDistractors:[],acceptedSpellings:[],readingLevel:5,status:'approved',contentType:'definition'}};
 const list={id:'list',name:'Fruit',words:['Apple'],defs:{},vocabKey:'local',packVersion:4,updatedAt:'revision',media:{display:'practice',tests:false}};
 const state={lists:[list],settings:{selected:{}},learning:{list:{apple:{vocabulary:true,spelling:true}}},familiar:{list:['apple']}};
 let saved;
 const context=vm.createContext({
  $,Vocabulary,MediaModel,state,ai:{token:'token',role:'student'},listId:'list',
  vocabularyRevision:()=> 'revision',sameVocabularyRevision:()=>true,loadVocabulary:async()=>[row],
  importRowProblem:()=>'',wordKey:Vocabulary.wordKey,newListId:()=> 'new-id',dictionary:()=>({}),now:()=>1,
  save:()=>{},renderSetup:()=>{},show:()=>{},status:()=>{},
  saveVocabulary:async(_list,records,metadata,commit)=>{saved={records,metadata};commit?.();},
  structuredClone
 });
 function $(id){return get(id);}
 vm.runInContext((fs.readFileSync('src/media.js','utf8')+'\n'+fs.readFileSync('src/media-editor.js','utf8')),context);
 vm.runInContext("termImport={owner:state,token:ai.token,rows:[{include:true,term:'apple',definition:'A fruit.',pos:'',image:null}],targetRevision:'revision'}",context);
 return {context,state,list,get,saved:()=>saved,run:code=>vm.runInContext(code,context)};
}

test('replace imports retain submitted capitalization and merge keeps the existing row',async()=>{
 const replacement=harness('replace');
 await replacement.run('saveLegacyTermImport()');
 const next=replacement.saved().records[0];
 assert.equal(next.word,'apple');
 assert.equal(next.id,'stable-row');
 assert.equal(next.vocabulary.senseId,'stable-sense');
 assert.deepEqual(next.vocabulary.examples,['Apple is a fruit.']);
 assert.deepEqual(Array.from(replacement.saved().metadata.words),['apple']);
 assert.equal(replacement.saved().metadata.packVersion,5);
 assert.deepEqual(replacement.state.learning.list.apple,{vocabulary:true,spelling:true});
 assert.deepEqual(replacement.state.familiar.list,['apple']);

 const merged=harness('merge');
 await merged.run('saveLegacyTermImport()');
 assert.equal(merged.saved().records[0].word,'Apple');
 assert.deepEqual(Array.from(merged.saved().metadata.words),['Apple']);
});
