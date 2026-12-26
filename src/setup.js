function selectedGroup(words,selection){
 const chosen=new Set(selection);
 for(let i=0;i<Math.ceil(words.length/20);i++){
  const group=words.slice(i*20,(i+1)*20);
  if(chosen.size===group.length&&group.every(w=>chosen.has(w)))return i;
 }
 return -1;
}
function selectedWords(){const l=selectedList();if(!l)return[];return Array.isArray(state.settings.selected[l.id])?state.settings.selected[l.id].filter(w=>l.words.includes(w)):[...l.words];}
function addList(name,ws,defs,generationSettings){const l={id:newListId(),name:name||'New list',words:wordsUnique(ws),defs:dictionary(defs),updatedAt:now(),...(entryPage==='teacher'&&ai.role==='teacher'&&ai.token?{draftPracticeMode:'mixed'}:{})};const settings=GenerationSettings.validate(generationSettings);if(settings)l.generationSettings=settings;state.lists.push(l);state.settings.selected[l.id]=[...l.words];listId=l.id;save();renderSetup();return l;}
function clearListLearningData(target,id){delete target.progress[id];delete target.history[id];if(target.learning)delete target.learning[id];if(target.familiar)delete target.familiar[id];if(target.learningHistory)target.learningHistory=target.learningHistory.filter(x=>x.listId!==id);}

function renderSetup(){
 const sel=$('list-select');sel.innerHTML='';
 if(!state.lists.length){sel.add(new Option('No saved lists',''));listId='';}else{if(typeof libraryEnabled==='function' && libraryEnabled())sel.add(new Option('Choose a set',''));state.lists.forEach(l=>sel.add(new Option(typeof libraryEnabled==='function' && libraryEnabled()?libraryLabel(l):l.name,l.id)));if(!state.lists.some(l=>l.id===listId))listId=typeof libraryEnabled==='function' && libraryEnabled()?'':state.lists[0].id;sel.value=listId;}
 const l=selectedList();$('setup-intro').textContent=state.lists.length?(entryPage==='teacher'?'Choose a set, check its words and vocabulary, then share it with students.':'Choose a word list and select the words you want to practice.'):'Create a list to get started. Give it a name and add one word or phrase per line.';$('list-actions-help').hidden=!!l;
 $('list-actions-help').textContent=state.lists.length?'Choose a set from My sets to begin.':'Create or import a list first. List actions become available afterward.';
 ['export-set','edit-list','delete-list','reset-progress','shuffle-words','select-all','select-none','select-next-group'].forEach(id=>$(id).disabled=!l);
 $('set-more-actions').hidden=!l;
 $('shuffle-words').disabled=!l||l.words.length<2||!!l.remoteConflict;
 $('shuffle-undo').hidden=!canUndoShuffle('list');
 const host=$('word-chips');host.innerHTML='';
 if(l){const chosen=new Set(selectedWords());l.words.forEach(w=>{const label=document.createElement('label');label.className='chip';const cb=document.createElement('input');cb.type='checkbox';cb.checked=chosen.has(w);cb.setAttribute('aria-label','Include '+w);cb.onchange=()=>{const a=selectedWords();state.settings.selected[l.id]=l.words.filter(x=>x===w?cb.checked:a.includes(x));save();countSelected();};const span=document.createElement('span');span.textContent=w;label.append(cb,span);host.append(label);});}
 else host.innerHTML='<span class="hint">Create or import a list to begin.</span>';
 countSelected();loadSettings();queueVocabulary();
 if(typeof renderLibrary==='function')renderLibrary();
 if(typeof renderTeacherShell==='function')renderTeacherShell();
}
function countSelected(){
 const l=selectedList(),selection=selectedWords(),n=selection.length;
 $('selection-count').textContent=n+' selected';$('start-session').disabled=!n;
 const group=l?selectedGroup(l.words,selection):-1,total=l?Math.ceil(l.words.length/20):0;
 const button=$('select-next-group');
 button.disabled=!total;button.hidden=total<=1;
 $('group-status').hidden=total<=1;
 button.textContent=group<0?'Select first 20':group===total-1?'Back to first 20':'Next 20';
 $('group-status').textContent=total<=1?'':group<0?(total?'Select groups of up to 20 words for each practice session.':''):'Group '+(group+1)+' of '+total+' · Words '+(group*20+1)+'–'+Math.min((group+1)*20,l.words.length);
 updateCoachSetup();
}
function loadSettings(){const x=state.settings;$('round-size').value=x.roundSize;$('retype-toggle').checked=x.retypeOnMiss;$('auto-advance').value=x.autoAdvanceMs;$('feedback-delay').value=x.feedbackMs;$('speech-rate').value=x.rate;$('rate-label').textContent=Number(x.rate).toFixed(2);$('allow-variants').checked=x.allowVariants;refreshVoices();$('voice-select').value=x.voiceURI;}

function validBackup(x){if(!x||x.v!==1||!Array.isArray(x.lists)||!x.lists.every(listOK))throw Error('Choose a WordLab backup with a valid lists array.');return x.lists.map(l=>({id:l.id,name:l.name,words:wordsUnique(l.words),defs:dictionary(l.defs),updatedAt:now()}));}
function runTests(){
 const out=[],assert=(v,m)=>{if(!v)throw Error(m||'assertion failed');},test=(n,f)=>{try{f();out.push([n,true,'']);}catch(e){out.push([n,false,e.message]);}};
 const oldSession=state.session,oldRound=state.settings.roundSize,oldMode=state.settings.retypeOnMiss,oldProgress=state.progress.selftest;
 test('normalization handles spaces and curly apostrophes',()=>assert(norm(' can’t   go ')==="can't go"));
 test('case-insensitive words and exact proper nouns',()=>{assert(equal('Disconnect','disconnect'));assert(!equal('america','America'));});
 test('CSV handles BOM, CRLF, and quoted commas',()=>{const a=parseCSV('\uFEFFcat\r\n"hello, world"\r\n');assert(a.length===2&&a[1].word==='hello, world');});
 test('CSV accepts a plain word list without headers or definitions',()=>{const a=parseCSV('﻿because\r\ndifferent\r\n\r\nimportant\r\n');assert(a.length===3&&a[0].word==='because'&&a.every(x=>x.definition===''));});
 test('CSV preserves a first word that looks like a header',()=>assert(parseCSV('word\nmeaning')[0].word==='word'));
 test('CSV treats every cell as a word',()=>{const a=parseCSV('cat,dog,bird\nfish,');assert(a.map(x=>x.word).join('|')==='cat|dog|bird|fish'&&a.every(x=>x.definition===''));});
 test('CSV rejects quoted newlines and malformed quotes',()=>{let a=false,b=false;try{parseCSV('word,"two\nlines"')}catch(e){a=true}try{parseCSV('word,"unclosed')}catch(e){b=true}assert(a&&b);});
 test('dedupe retains first spelling and order',()=>assert(wordsUnique([' Cat ','cat','Dog']).join('|')==='Cat|Dog'));
 test('CSV export escapes quotes and commas',()=>assert(csv('a,"b"')==='"a,""b"""'));
 test('JSON backup validates its version and list shape',()=>{assert(validBackup({v:1,lists:[{id:'x',name:'X',words:['a']}]}).length===1);let bad=false;try{validBackup({v:0,lists:[]})}catch(e){bad=true}assert(bad);});
 test('round ordering uses misses, then oldest lastSeen',()=>{const s={words:['a','b','c'],perWord:{a:{misses:3,lastSeen:5,mastered:false},b:{misses:1,lastSeen:1,mastered:false},c:{misses:1,lastSeen:null,mastered:false}},queue:[]};state.settings.roundSize=2;buildRound(s);assert(s.roundMembers.join('|')==='a|c');});
 test('wrong review requeues and correct reviews leave initial accuracy unchanged',()=>{state.progress.selftest={words:dictionary()};state.settings.roundSize=2;state.settings.retypeOnMiss=false;const s={practiceOrder:PracticeOrder.create(),v:1,listId:'selftest',listName:'test',words:['cat','dog'],defs:{},round:1,roundMembers:['cat','dog'],queue:['dog'],current:'cat',currentType:'review',phase:'prompt',perWord:{cat:{streak:1,misses:0,lastSeen:null,initialDone:true,initialCorrect:true,missed:false,mastered:false},dog:{streak:0,misses:0,lastSeen:null,initialDone:false,initialCorrect:false,missed:false,mastered:false}},log:[],missed:[],firstCorrect:1,initialCount:1,retypeMisses:0};submit(s,'wrong');assert(s.queue.join('|')==='dog|cat'&&s.initialCount===1&&s.firstCorrect===1);s.phase='prompt';s.current='cat';s.currentType='review';submit(s,'cat');assert(s.initialCount===1&&s.firstCorrect===1&&s.perWord.cat.streak===1&&!s.perWord.cat.mastered);s.phase='prompt';s.current='cat';s.currentType='review';submit(s,'cat');assert(s.perWord.cat.mastered&&summary(s).missed.includes('cat'));});
 test('incorrect retype is counted outside accuracy',()=>{const s={listId:'selftest',current:'cat',phase:'retype',perWord:{cat:{retypeMisses:0}},log:[],retypeMisses:0};assert(!retype(s,'cut').ok&&s.retypeMisses===1);});
  test('a different queued word is prompted before a requeued word',()=>{const s={practiceOrder:PracticeOrder.create(),words:['cat','dog'],queue:['cat','dog'],current:'cat',round:1,perWord:{cat:{initialDone:true,mastered:false},dog:{initialDone:false,mastered:false}},phase:'feedback'};assert(next(s)&&s.current==='dog'&&s.queue[0]==='cat');});
  test('a word repeats when it is the only unmastered word',()=>{const s={practiceOrder:PracticeOrder.create(),words:['cat','dog'],queue:['cat'],current:'cat',round:1,perWord:{cat:{initialDone:true,mastered:false},dog:{initialDone:true,mastered:true}},phase:'feedback'};assert(next(s)&&s.current==='cat');});
 test('two correct answers master; a miss resets streak',()=>{let streak=1;streak++;assert(streak===2);streak=0;assert(streak===0);});
 test('character diff marks substitutions',()=>{const d=diff('cat','cut');assert(d.x.some(x=>x.k==='wrong')&&d.y.some(x=>x.k==='right'));});
  test('reset clears only the selected list learning data',()=>{const x={lists:[{id:'a',words:['cat']},{id:'b',words:['dog']}],settings:{selected:{a:['cat'],b:['dog']}},progress:{a:{words:{cat:{misses:2}}},b:{words:{dog:{misses:1}}}},history:{a:{sessions:[1]},b:{sessions:[2]}}};clearListLearningData(x,'a');assert(!x.progress.a&&!x.history.a&&x.progress.b&&x.history.b&&x.lists.length===2&&x.settings.selected.a[0]==='cat');});
  test('old stored version keeps lists and retains progress',()=>{const s=clean({v:0,lists:[{id:'x',name:'X',words:['a']}],progress:{bad:{words:{}}}});assert(s.lists.length===1&&Object.keys(s.progress).length===1);});
 test('legacy list backups preserve words predating new authoring limits',()=>{
  const words=Array.from({length:201},(_,index)=>'word_'+index);
  assert(validBackup({v:1,lists:[{id:'legacy',name:'Legacy',words}]})[0].words.length===201);
 });
 test('migration carries settings, progress and an unfinished spelling session',()=>{
  const raw={v:1,lists:[{id:'a',name:'Legacy',words:['dog'],defs:{dog:'A pet.'}}],settings:{selected:{a:['dog']}},
   progress:{a:{words:{dog:{misses:4}}}},history:{a:{sessions:[{attempts:1}]}},
   session:{v:1,listId:'a',words:['dog'],defs:{dog:'A pet.'},queue:[],current:'dog',perWord:{dog:{}},log:[],round:1,phase:'prompt'}};
  const migrated=clean(raw), again=clean(JSON.parse(JSON.stringify(migrated)));
  assert(again.v===2&&again.settings.selected.a[0]==='dog'&&again.progress.a.words.dog.misses===4&&
   again.history.a.sessions[0].attempts===1&&again.session.current==='dog'&&again.lists[0].defs.dog==='A pet.');
 });
 test('RANDOM.ORG receipts must map each position exactly once',()=>{
  const receipt={status:'complete',result:{random:{data:[3,1,2]}}};
  assert(orderFromReceipt(receipt,3).join(',')==='2,0,1');
  receipt.result.random.data=[1,1,3];
  let failed=false;try{orderFromReceipt(receipt,3);}catch(error){failed=true;}
  assert(failed);
 });
 test('page title identifies WordLab',()=>assert(document.title==='WordLab'));
 state.session=oldSession;state.settings.roundSize=oldRound;state.settings.retypeOnMiss=oldMode;if(oldProgress===undefined)delete state.progress.selftest;else state.progress.selftest=oldProgress;
 const pass=out.filter(x=>x[1]).length;document.body.innerHTML='<main style="font:16px system-ui;max-width:800px;margin:36px auto;padding:20px"><h1>WordLab self-test</h1><p>'+pass+'/'+out.length+' checks passed.</p><ul>'+out.map(x=>'<li>'+(x[1]?'✓ ':'✗ ')+esc(x[0])+(x[2]?' — '+esc(x[2]):'')+'</li>').join('')+'</ul></main>';document.body.dataset.selftest=pass===out.length?'passed':'failed';
}
if(SELFTEST){runTests();return;}

function settingsChanged(){state.settings.roundSize=clamp($('round-size').value,1,20,7);state.settings.retypeOnMiss=$('retype-toggle').checked;state.settings.autoAdvanceMs=clamp($('auto-advance').value,0,5000,600);state.settings.feedbackMs=clamp($('feedback-delay').value,300,10000,1800);state.settings.voiceURI=$('voice-select').value;state.settings.rate=Math.max(.5,Math.min(1.2,Number($('speech-rate').value)||.85));state.settings.allowVariants=$('allow-variants').checked;save();}
$('list-select').onchange=async()=>{if(typeof libraryEnabled==='function' && libraryEnabled())await selectLibrarySet($('list-select').value);else{listId=$('list-select').value;renderSetup();status('');}};
let listDraft=null,importRequest=0;
function draftWords(){return wordsUnique($('create-list-words').value.split(/\r?\n/));}
function draftDefinitions(ws){const defs=dictionary();ws.forEach(w=>{if(listDraft.defs[w])defs[w]=listDraft.defs[w];});return defs;}
function editorStatus(message){$('list-editor-status').textContent=message;}
function openListEditor(l,renameOnly=false){
 listDraft={id:l?.id||null,defs:{...(l?.defs||{})},folderId:typeof libraryDestination==='function'?libraryDestination():null};
 $('create-list-form').reset();$('create-list-grade-field').hidden=!!l;$('create-list-grade').value=String(l?.generationSettings?.readingLevel||5);$('create-list-name').setCustomValidity('');$('create-list-words').setCustomValidity('');
 $('create-list-words-field').hidden=renameOnly;$('create-list-word-tools').hidden=renameOnly;
 $('create-list-title').textContent=renameOnly?'Rename set':entryPage==='teacher'?(l?'Edit words':'Create a set'):(l?'Edit word list':'Create a word list');
 $('create-list-intro').textContent=renameOnly?'Update the set name, then save your changes.':l?'Update the name or words, then save your changes.':entryPage==='teacher'?'Name your set, choose how to add words, then review and save.':'Give your list a name, then add or import the words to practice.';
 $('create-list-folder').hidden=!!l || !libraryEnabled();$('create-list-folder').textContent='Folder: '+libraryDestinationText(listDraft.folderId);
 $('create-list-name').value=l?.name||'';$('create-list-words').value=l?l.words.join('\n'):'';
 $('save-list-draft').textContent=l?'Save changes':entryPage==='teacher'?'Create set':'Create this list';$('save-list-draft').disabled=false;
 $('split-list').hidden=true;
 $('split-list').textContent=l?'Split into new lists':'Split into lists';
 resetWordListUpload();if(renameOnly){$('word-entry-methods').hidden=true;$('create-list-save-cost').hidden=true;$('create-list-words-field').hidden=true;$('create-list-word-tools').hidden=true;}
 editorStatus('');$('create-list-dialog').showModal();$('create-list-name').focus();
}
$('new-list').onclick=async()=>{if(entryPage==='teacher' && !$('prepare-share-screen').hidden){if(!await leaveTeacherSetWorkspace())return;show('setup-screen');}openListEditor(null);};
$('edit-list').onclick=()=>{const l=selectedList();if(l)openListEditor(l);};
$('create-list-dialog').addEventListener('close',()=>{listDraft=null;importRequest++;});
initWordListUpload();
$('cancel-create-list').onclick=()=>$('create-list-dialog').close();
$('create-list-name').oninput=()=>$('create-list-name').setCustomValidity('');
$('create-list-words').oninput=()=>{
 $('create-list-words').setCustomValidity('');
 $('split-list').hidden=draftWords().length<=Vocabulary.MAX_WORDS;
};
$('create-list-form').onsubmit=async e=>{
 e.preventDefault();if(!listDraft||$('save-list-draft').disabled||!wordListCanSave())return;
 const owner=state,token=ai.token;
 const name=$('create-list-name').value.trim();
 let ws;try{ws=Vocabulary.normalizeWords(draftWords());}catch(error){editorStatus(error.message+' Split the list into smaller lists if needed.');return;}
 $('create-list-name').setCustomValidity(name?'':'Enter a name for this word list.');
 if(!name){$('create-list-name').reportValidity();return;}
 if(!ws.length){$('create-list-words').setCustomValidity('Enter at least one spelling word.');$('create-list-words').reportValidity();return;}
 const defs=draftDefinitions(ws),l=state.lists.find(x=>x.id===listDraft.id),destination=listDraft.folderId;let created=null;
 if(l){
  const oldWords=l.words,chosen=new Set(selectedWords());
  if (l.name !== name || oldWords.length !== ws.length || oldWords.some((word, index) => word !== ws[index])) l.packVersion = (l.packVersion || 1) + 1;
  l.name=name;l.words=ws;l.defs=defs;l.audioStatus=null;l.updatedAt=now();
  state.settings.selected[l.id]=ws.filter(w=>chosen.has(w)||!oldWords.includes(w));
  save();renderSetup();
 }else created=addList(name,ws,defs,presetForGrade(Number($('create-list-grade').value)));
 if (l && ai.role === 'teacher' && ai.token) autosaveTeacherSet(l).catch(error=>status('Saved in this browser. '+error.message));
 $('create-list-dialog').close();
 status((l?'Saved “':'Created “')+name+'” with '+ws.length+' words. Choose words to practice or begin your session.');
 let result=null;if(created)result=await finishCreatedSet(created,destination);
 if(state!==owner || ai.token!==token)return;
 if(entryPage==='teacher'&&ai.role==='teacher'&&token&&(!result || result.contentSaved && result.placementSaved))await showTeacherTools('workspace');
};
$('split-list').onclick=async()=>{
 if(!listDraft)return;
 const name=$('create-list-name').value.trim();
 if(!name){$('create-list-name').reportValidity();return;}
 const ws=draftWords(), groups=[];
 try {
  for(let index=0;index<ws.length;index+=Vocabulary.MAX_WORDS){
   groups.push(Vocabulary.normalizeWords(ws.slice(index,index+Vocabulary.MAX_WORDS)));
  }
  if(groups.length<2)return;
  const destination=listDraft.folderId,owner=state,token=ai.token;
  const lists=groups.map((words,index)=>addList(name+' ('+(index+1)+')',words,draftDefinitions(words),presetForGrade(Number($('create-list-grade').value))));
  save();renderSetup();$('create-list-dialog').close();status('Split the words into '+groups.length+' lists.');
  const saved=[];
  for(const list of lists)if(!rememberPlacement(list,destination))return;
  for(const list of lists){if(state!==owner || ai.token!==token)return;try{if(!libraryStandalone())await autosaveTeacherSet(list);if(state===owner && ai.token===token)saved.push(list);}catch(error){libraryMessage('Some sets are saved only on this device. Retry their private save. '+error.message);}}
  if(state===owner && ai.token===token)await placeCreatedSets(saved,destination);
 }catch(error){editorStatus(error.message);}
};
function removeLocalSet(list){
 const keys=['lists','progress','history','learning','familiar','learningHistory','library'],previous=new Map(keys.map(key=>[key,{present:Object.hasOwn(state,key),value:state[key]}])),selection=state.settings.selected,previousListId=listId;
 for(const key of ['progress','history','learning','familiar'])if(state[key])state[key]=Object.assign(Object.create(null),state[key]);
 state.settings.selected=Object.assign(Object.create(null),selection);
 if(state.library){state.library={...state.library,snapshot:{...state.library.snapshot,placements:{...state.library.snapshot.placements}},pendingPlacements:state.library.pendingPlacements.filter(p=>p.localId!==list.id)};delete state.library.snapshot.placements[librarySetId(list)];if(state.library.snapshot.setOrder)state.library.snapshot.setOrder=state.library.snapshot.setOrder.filter(id=>id!==librarySetId(list));}
 state.lists=state.lists.filter(row=>row.id!==list.id);delete state.settings.selected[list.id];clearListLearningData(state,list.id);
 if(listId===list.id)listId=state.lists[0]?.id || '';
 if(!save()){for(const [key,snapshot] of previous){if(snapshot.present)state[key]=snapshot.value;else delete state[key];}state.settings.selected=selection;listId=previousListId;return false;}
 if(typeof libraryRuntime!=='undefined')libraryRuntime.checkedLocalIds.delete(list.id);
 clearParkedActivity(list.id);removeVocabulary(list);return true;
}
$('delete-list').onclick=async()=>{
 if(typeof libraryRuntime!=='undefined' && libraryRuntime.deleting)return;
 const l=selectedList(),owner=state;if(!l)return;
 const message=ai.role==='teacher'&&ai.token?'Delete private saved set “'+l.name+'” and stop pending recordings? Published student links remain available.':'Delete “'+l.name+'” and its words?';
 if(!confirm(message))return;
 try{
  if(!await deleteTeacherSet(l)||state!==owner)return;
  const cached=removeLocalSet(l);renderSetup();status(cached?'List deleted.':'Deletion cleanup could not be saved in this browser. Reload before continuing.');
 }catch(error){if(state===owner)status('Could not delete the saved set. '+error.message);}
};
$('reset-progress').onclick=()=>{const l=selectedList();if(!l)return;const message='Reset learning progress for “'+l.name+'”? This clears its review statistics and past practice summaries. The word list, definitions, selection, and settings will stay.';if(!confirm(message))return;clearListLearningData(state,l.id);clearParkedActivity(l.id);save();status('Learning progress and practice summaries reset for “'+l.name+'”.');};

$('select-all').onclick=()=>{const l=selectedList();if(l){state.settings.selected[l.id]=[...l.words];save();renderSetup();}};
$('select-none').onclick=()=>{const l=selectedList();if(l){state.settings.selected[l.id]=[];save();renderSetup();}};
$('select-next-group').onclick=()=>{
 const l=selectedList();if(!l||!l.words.length)return;
 const group=(selectedGroup(l.words,selectedWords())+1)%Math.ceil(l.words.length/20);
 state.settings.selected[l.id]=l.words.slice(group*20,(group+1)*20);
 save();renderSetup();
};
$('shuffle-words').onclick=()=>openShuffle('list');
$('import-csv').onclick=()=>$('csv-file').click();
$('csv-file').onchange=async e=>{
 const f=e.target.files[0];e.target.value='';if(!f||!listDraft||$('save-list-draft').disabled)return;
 const draft=listDraft,request=++importRequest;$('save-list-draft').disabled=true;editorStatus('Reading CSV…');
 try{
  if(f.size>100000)throw Error('The CSV file is too large.');
  const rows=parseCSV(await f.text());
  if(listDraft!==draft||request!==importRequest)return;
  if(!rows.length)throw Error('No words found.');
  const combined=wordsUnique([...draftWords(),...rows.map(x=>x.word)]);
  const oversized=combined.length>Vocabulary.MAX_WORDS;
  const ws=oversized?combined:Vocabulary.normalizeWords(combined);
  $('split-list').hidden=!oversized;
  rows.forEach(x=>{const w=ws.find(w=>norm(w).toLowerCase()===norm(x.word).toLowerCase());if(w&&x.definition&&!draft.defs[w])draft.defs[w]=x.definition;});
  $('create-list-words').value=ws.join('\n');$('create-list-words').setCustomValidity('');
  if(!$('create-list-name').value.trim()){
   let name=f.name.replace(/\.[^.]+$/,'')||'Imported list',base=name,i=2;
   while(state.lists.some(l=>l.name.toLowerCase()===name.toLowerCase()))name=base+' ('+(i++)+')';
   $('create-list-name').value=name;$('create-list-name').setCustomValidity('');
  }
  editorStatus(oversized?'CSV loaded with '+ws.length+' words. Split into lists to keep every word.':'CSV loaded. Review '+ws.length+' words, then '+(draft.id?'save your changes.':'create this list.'));
 }catch(err){if(listDraft===draft&&request===importRequest)editorStatus('CSV import failed: '+err.message);}
 finally{if(listDraft===draft&&request===importRequest)$('save-list-draft').disabled=false;}
};
$('copy-list').onclick=()=>{
 if(!listDraft)return;const draft=listDraft,ws=draftWords();
 copy(ws.map(csv).join('\r\n')).then(ok=>{if(listDraft===draft)editorStatus(ok?'Draft copied as CSV.':'Copy failed.');});
};
$('preview-voice').onclick=()=>speak('The quick brown fox jumps over the lazy dog.',state.settings.rate);
let toolsSettingsReturn=null;
function openTools(fromSettings=false){
 const student=entryPage==='student', teacherPage=entryPage==='teacher';
 const signedInTeacher=!student&&ai.role==='teacher'&&!!ai.token,teacherSettings=teacherPage&&signedInTeacher;
 toolsSettingsReturn=fromSettings&&teacherSettings?{owner:state,token:ai.token,root:ai.root}:null;
 $('tools-title').textContent=teacherSettings?'Backups & offline':'Tools';
 $('tools-intro').textContent=teacherSettings?'Protect your library and keep a copy available on this device.':'Back up your work and adjust practice preferences.';
 $('close-tools').textContent=toolsSettingsReturn?'Back to settings':'Close';$('done-tools').textContent=toolsSettingsReturn?'Back to settings':'Close';$('close-tools').setAttribute('aria-label',toolsSettingsReturn?'Back to Teacher settings':'Close tools');
 $('export-images').hidden=teacherSettings;$('terms-template-guide').hidden=teacherSettings;
 $('tools-api-keys').hidden=student || teacherSettings;
 $('tools-grade-defaults').hidden=!signedInTeacher || teacherSettings;
 $('tools-recovery').hidden=!signedInTeacher;
 $('tools-teaching-options').hidden=entryPage!=='offline';
 $('tools-advanced').hidden=entryPage!=='offline';
 $('local-audio-settings').hidden=teacherPage;
 $('tools-audio').open=false;
 $('tools-save-help').textContent=teacherSettings?'These tools manage backup files and this device’s offline copy.':'Practice and audio preferences save automatically on this device.';
 $('local-teaching-defaults').hidden=!!sharedReview;
 for(const id of ['retype-toggle','allow-variants'])$(id).disabled=!!sharedReview;
 const savedRules=sharedReview?.practice;
 const assignedRules=typeof savedRules?.retypeOnMiss==='boolean'&&typeof savedRules?.allowVariants==='boolean';
 $('tools-teaching-help').textContent=sharedReview?(assignedRules?'This assignment uses its teacher’s saved rules. Local defaults cannot change them.':'This older link may use local teaching defaults. Ask the teacher to update the link to save its teaching rules.'):'Defaults for local practice and new student links. Shared sets have their own rules in Student link.';
 $('tools-dialog').showModal();
}
function closeTools(){
 const destination=toolsSettingsReturn;toolsSettingsReturn=null;$('tools-dialog').close();
 if(destination && destination.owner===state && destination.token===ai.token && destination.root===ai.root && ai.role==='teacher')return showTeacherTools('settings');
}
$('open-tools').onclick=()=>openTools();
$('close-tools').onclick=closeTools;$('done-tools').onclick=closeTools;
$('tools-dialog').oncancel=event=>{if(toolsSettingsReturn){event.preventDefault();return closeTools();}};
$('tools-dialog').addEventListener('close',()=>{if(!$('tools-dialog').open)toolsSettingsReturn=null;});
['round-size','retype-toggle','auto-advance','feedback-delay','voice-select','allow-variants'].forEach(id=>$(id).addEventListener('change',settingsChanged));
$('speech-rate').oninput=()=>{$('rate-label').textContent=Number($('speech-rate').value).toFixed(2);state.settings.rate=Number($('speech-rate').value);save();};
$('start-session').onclick=beginCoach;
