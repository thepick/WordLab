let wordListUpload={version:0,source:null,url:'',busy:false,review:null,mode:'manual',stage:'source'};
function wordListCanSave() {
 return !wordListUpload.busy && (wordListUpload.mode!=='upload' || wordListUpload.stage==='review');
}
function renderWordListEntry() {
 const teacher=entryPage==='teacher' && ai.role==='teacher' && !!ai.token;
 const upload=teacher && wordListUpload.mode==='upload',review=wordListUpload.stage==='review';
 $('word-entry-methods').hidden=!teacher;
 $('word-entry-manual').setAttribute('aria-pressed',String(!upload));
 $('word-entry-upload').setAttribute('aria-pressed',String(upload));
 $('word-list-upload').hidden=!upload;
 $('word-list-source-controls').hidden=review;
 $('word-list-review').hidden=!review;
 $('create-list-words-field').hidden=upload && !review;
 $('create-list-words').required=!upload || review;
 $('word-list-source-figure').hidden=!upload || !wordListUpload.url;
 $('word-list-preview').classList.toggle('has-image',upload && review && !!wordListUpload.url);
 $('word-list-uncertain').hidden=!upload || !review;
 $('word-list-extract').hidden=!upload || review;
 let sourceReady=!!wordListUpload.source;
 if(!sourceReady)try{WordListImport.validateSourceText($('word-list-source-text').value);sourceReady=true;}catch{}
 $('word-list-extract').setAttribute('data-source-ready',String(sourceReady));
 $('word-list-cost').hidden=!upload || review;
 $('save-list-draft').hidden=upload && !review;
 $('create-list-save-cost').hidden=!teacher || upload && !review;
 $('word-list-return').hidden=!draftWords().length;
 $('create-list-word-tools').hidden=upload;
}
function resetWordListUpload() {
 wordListUpload.version++;
 if(wordListUpload.url)URL.revokeObjectURL(wordListUpload.url);
 wordListUpload.source=null;wordListUpload.url='';wordListUpload.review=null;
 wordListUpload.mode='manual';wordListUpload.stage='source';
 $('word-list-file').value='';$('word-list-source-text').value='';$('word-list-paste').open=false;
 $('word-list-source-image').removeAttribute('src');$('word-list-source-figure').hidden=true;
 $('word-list-text-input').hidden=false;$('word-list-clear').hidden=true;
 $('word-list-status').textContent='';$('word-list-uncertain').textContent='';
 $('word-list-preview').classList.toggle('has-image',false);
 setWordListUploadBusy(false);
 renderWordListEntry();
}
function setWordListUploadBusy(busy) {
 if(busy===wordListUpload.busy)return;
 wordListUpload.busy=busy;
 for(const id of ['word-list-file','word-list-source-text','create-list-words','word-list-extract','word-entry-manual','word-entry-upload','word-list-change','word-list-return','word-list-clear','save-list-draft','import-csv','create-import-terms','split-list'])$(id).disabled=busy;
}
function wordListUploadCurrent(snapshot) {
 return wordListUpload.version===snapshot.version && listDraft===snapshot.draft && state===snapshot.owner
  && ai.token===snapshot.token && ai.root===snapshot.root && $('create-list-dialog').open;
}
function wordListUploadSnapshot() {
 return {version:wordListUpload.version,draft:listDraft,owner:state,token:ai.token,root:ai.root};
}
async function wordListUploadBase64(blob) {
 const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
 for(let offset=0;offset<bytes.length;offset+=32768)binary+=String.fromCharCode(...bytes.subarray(offset,offset+32768));
 return btoa(binary);
}
function initWordListUpload() {
 const available=()=>!wordListUpload.busy && !$('save-list-draft').disabled;
 $('word-entry-manual').onclick=()=>{if(!available())return;wordListUpload.mode='manual';renderWordListEntry();$('create-list-words').focus();};
 $('word-entry-upload').onclick=()=>{if(!available())return;wordListUpload.mode='upload';renderWordListEntry();if(wordListUpload.stage==='source')$('word-list-file').focus();};
 $('word-list-change').onclick=()=>{if(!available())return;wordListUpload.stage='source';renderWordListEntry();$('word-list-file').focus();};
 $('word-list-return').onclick=()=>{if(!available() || !draftWords().length)return;wordListUpload.stage='review';renderWordListEntry();$('create-list-words').focus();};
 $('word-list-clear').onclick=()=>{if(!available())return;resetWordListUpload();wordListUpload.mode='upload';renderWordListEntry();$('word-list-file').focus();};
 $('create-list-dialog').addEventListener('close',resetWordListUpload);
 $('word-list-source-text').oninput=()=>{
  wordListUpload.version++;wordListUpload.review=null;$('word-list-status').textContent='';
  try {WordListImport.validateSourceText($('word-list-source-text').value);}
  catch(error){$('word-list-status').textContent=error.message;}
  renderWordListEntry();
 };
 $('word-list-file').onchange=async event=>{
  const file=event.target.files[0];event.target.value='';
  if(!file || !listDraft || wordListUpload.busy || $('save-list-draft').disabled)return;
  resetWordListUpload();wordListUpload.mode='upload';renderWordListEntry();const snapshot=wordListUploadSnapshot();
  setWordListUploadBusy(true);$('word-list-status').textContent='Reading source...';
  try {
   if(/\.(txt|csv|tsv)$/i.test(file.name)) {
    if(file.size>80000)throw Error('Choose a text file with up to 20000 characters.');
    let text;
    try {text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}
    catch(error){throw Error('This file is not valid UTF-8 text. Save it as UTF-8 and upload it again.');}
    WordListImport.validateSourceText(text);
    if(!wordListUploadCurrent(snapshot))return;
    $('word-list-source-text').value=text;
    $('word-list-paste').open=true;
   } else {
    const {image,blob}=await processTermImage(file),base64=await wordListUploadBase64(blob);
    if(!wordListUploadCurrent(snapshot))return;
    wordListUpload.source={image,base64};wordListUpload.url=URL.createObjectURL(blob);
    $('word-list-source-image').src=wordListUpload.url;$('word-list-source-figure').hidden=false;
    $('word-list-text-input').hidden=true;
    await $('word-list-source-image').decode?.();
    if(!wordListUploadCurrent(snapshot))return;
   }
   $('word-list-clear').hidden=false;renderWordListEntry();$('word-list-status').textContent='Source ready. Choose Extract words, then check the results.';
   setWordListUploadBusy(false);$('word-list-extract').focus({preventScroll:true});$('word-list-status').scrollIntoView?.({block:'nearest'});
  }catch(error){if(wordListUploadCurrent(snapshot))$('word-list-status').textContent=error.message;}
  finally{if(wordListUploadCurrent(snapshot))setWordListUploadBusy(false);}
 };
 $('word-list-extract').onclick=async()=>{
  if(!listDraft || wordListUpload.busy || $('save-list-draft').disabled || ai.role!=='teacher' || !ai.token)return;
  const text=$('word-list-source-text').value;
  if(!wordListUpload.source)try {WordListImport.validateSourceText(text);}
  catch(error){$('word-list-status').textContent=error.message;return;}
  const snapshot=wordListUploadSnapshot(),body={consent:true,...(wordListUpload.source || {text})};
  setWordListUploadBusy(true);
  $('word-list-status').textContent='Extracting words... This can take a moment.';
  try {
   const result=await service('/teacher/wordlist',{root:snapshot.root,token:snapshot.token,method:'POST',body});
   if(!wordListUploadCurrent(snapshot))return;
   if(!Array.isArray(result.words) || !Array.isArray(result.uncertain) || result.uncertain.some(word=>!result.words.includes(word)))throw Error('The word list response was incomplete. Try again.');
   const checked=WordListImport.validateResult({tooMany:false,words:result.words.map(word=>({word,uncertain:result.uncertain.includes(word)}))});
   const before=Vocabulary.normalizeWords(draftWords());
   const words=Vocabulary.normalizeWords([...before,...checked.words]);
   $('create-list-words').value=words.join('\n');$('create-list-words').setCustomValidity('');$('split-list').hidden=true;
   wordListUpload.mode='upload';wordListUpload.stage='review';
   wordListUpload.review=snapshot;
   $('word-list-uncertain').textContent=checked.uncertain.length?'Check these readings carefully: '+checked.uncertain.join(', '):'Check every word against the source before saving.';
   $('word-list-status').textContent=words.length===before.length?'These words are already in your draft. Review and save when ready.':'Words added to your draft. Review and save when ready.';
   setWordListUploadBusy(false);renderWordListEntry();
   const start=words.length>before.length && before.length ? before.join('\n').length+1 : 0;
   $('create-list-words').focus({preventScroll:true});$('create-list-words').setSelectionRange(start,start);
   $('word-list-review').scrollIntoView?.({block:'nearest'});
  }catch(error){if(wordListUploadCurrent(snapshot))$('word-list-status').textContent='Could not extract words: '+error.message;}
  finally{if(wordListUploadCurrent(snapshot)){setWordListUploadBusy(false);renderWordListEntry();}}
 };
}
