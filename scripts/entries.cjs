const {createHash}=require('node:crypto');
const practice=['media-model','spelling','vocabulary','practice-order','learning','generation-settings',
 'library','library-state','state','set-storage','dictation','local-audio','media','coach',
 'dictation-ui','service-client','shared-review'];
const authoring=['imports','set-archive','library-ui','set-workspace','private-storage',
 'editor','recording-editor','sharing','generation','teacher','set-transfer','media-editor',
 'word-list-import','word-list-upload','pictures','author-entry'];
const pages={
 'index.html':'teacher',
 'practice/index.html':'student',
 'WordLab v0.2.0.html':'offline'
};
function markup(read,kind){
 return read('src/page.html').replace(/<!-- EDITOR:([\w-]+) -->/g,(_,part)=>
  kind==='student'?'':read('src/'+part+'.html').trim());
}
function templates(read,icon){
 const js=name=>read('src/'+name+'.js');
 const worker=js('vendor/fflate')+'\n'+js('imports')+'\nonmessage = function(e){try{postMessage({files:TermImports.inflate(e.data,fflate)});}catch(error){postMessage({error:error.message});}}';
 const tools='const ZIP_WORKER_SOURCE = '+JSON.stringify(worker)+';\n'+
  'const fflate = (()=>{const self={};'+js('vendor/fflate')+';return self.fflate;})();\n'+js('vendor/qrcode');
 const shared=practice.map(js).join('\n');
 const full=[tools,shared,...authoring.map(js)].join('\n');
 const outputs={};
 for(const [file,kind] of Object.entries(pages)){
  const student=kind==='student';
  const code=js('app').replace('// BUILD:MODULES',()=>student?shared:full)
    .replace('// BUILD:SETUP',()=>student?'':js('setup'))
    .replace('// BUILD:STARTUP',()=>js(kind+'-entry'));
  let html=markup(read,kind).replace('<!-- BUILD:STYLE -->',()=>read('src/styles.css'))
    .replace('<!-- BUILD:SCRIPT -->',()=>code)
    .replace('@@BRAND_ICON@@',()=>icon)
    .replace('<body>','<body data-entry="'+kind+'">');
  if(student)html=html.replace(/(<link rel="(?:icon|apple-touch-icon|manifest)"[^\n]*?href=")/g,'$1../');
  if(kind==='offline')html=html.replace(/^<link rel="(?:icon|apple-touch-icon|manifest)"[^\n]*\n/gm,'');
  outputs[file]=html;
 }
 return outputs;
}
function identify(outputs){
 const hash=createHash('sha256');
 for(const file of Object.keys(outputs).sort())hash.update(file+'\0').update(outputs[file]).update('\0');
 return hash.digest('hex').slice(0,12);
}
module.exports={templates,identify,markup,practice,authoring};
