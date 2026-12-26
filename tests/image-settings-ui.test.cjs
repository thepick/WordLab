const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture(){
 const node=tag=>({tagName:tag.toUpperCase(),dataset:{},children:[],value:'',textContent:'',hidden:false,disabled:false,append(...nodes){this.children.push(...nodes);},addEventListener(){},setAttribute(){},classList:{toggle(){}}});
 const image={id:'a'.repeat(64),hash:'a'.repeat(64),type:'image/png',width:100,height:100,size:200,alt:'A leaf on a slide.',source:'Original source',credit:'Original credit',license:'Original license'};
 const row={word:'microscope',image,promptType:'sentence',vocabulary:{definition:'An instrument for seeing small things.'}},list={id:'set',packVersion:1,media:{display:'study',tests:false}};let saved;
 const context=vm.createContext({KEY:'scope',document:{createElement:node},ai:{role:'teacher',token:'token'},state:{},vocabularyRevision:()=>1,sameVocabularyRevision:()=>true,teacherStorageKey:()=> 'scope',editorInline:false,loadVocabulary:async()=>[row],saveVocabulary:async(list,rows)=>{saved=rows;},refreshSetWorkspace:async()=>{},generatePictures:async()=>{},$:()=>({scrollIntoView(){}}),URL,Map,Set,WeakMap});
 vm.runInContext((fs.readFileSync('src/media.js','utf8')+'\n'+fs.readFileSync('src/media-editor.js','utf8')),context);const controls=context.imageEditControls(row,list);
 const nodes=[];function walk(n){nodes.push(n);for(const child of n.children || [])walk(child);}walk(controls);
 return{nodes,image,context,get saved(){return saved;}};
}
test('word picture settings omit metadata inputs and save button, while prompt changes preserve saved attribution',async()=>{
 const f=fixture(),labels=f.nodes.filter(n=>n.tagName==='LABEL').map(n=>n.textContent);
 for(const label of ['Image description','Image source','Image credit','Image license'])assert(!labels.includes(label));
 assert(!f.nodes.some(n=>n.textContent==='Save image settings'));
 const selector=f.nodes.find(n=>n.tagName==='SELECT');assert.equal(typeof selector.onchange,'function');selector.value='definition';await selector.onchange();
 assert.equal(f.saved[0].promptType,'definition');assert.deepEqual(f.saved[0].image,f.image);
});
test('replacement uploads do not inherit attribution from the previous picture',async()=>{
 const f=fixture(),next={...f.image,id:'b'.repeat(64),hash:'b'.repeat(64),alt:'',source:'',credit:'',license:''};let options;
 f.context.processTermImage=async(file,metadata)=>{options=metadata;return{image:next,blob:{}};};f.context.mediaRecord=async()=>{};
 const upload=f.nodes.find(n=>n.type==='file');upload.files=[{type:'image/png'}];await upload.onchange();assert.equal(options,undefined);assert.deepEqual(f.saved[0].image,next);
});

test('an approval refreshes settings revisions without discarding controls or restoring old artwork',async()=>{
 for(const replaced of [false,true]){
  const f=fixture(),settings=f.nodes[0],file=f.nodes.find(n=>n.type==='file'),prompt=f.nodes.find(n=>n.tagName==='SELECT');
  const image=replaced?{...f.image,id:'b'.repeat(64),hash:'b'.repeat(64)}:f.image;file.files=[{name:'unsent.png'}];
  f.context.vocabularyRevision=()=>2;f.context.sameVocabularyRevision=(_list,revision)=>revision===2;
  settings.refreshPictureRow({word:'microscope',image,promptType:'sentence',vocabulary:{definition:'An instrument for seeing small things.'}});
  assert.equal(file.files[0].name,'unsent.png');prompt.value='definition';await prompt.onchange();
  assert.equal(f.saved[0].image.id,image.id);assert.equal(f.saved[0].promptType,'definition');
 }
});
