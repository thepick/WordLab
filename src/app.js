(function(){
'use strict';
// BUILD:MODULES
const SELFTEST = new URLSearchParams(location.search).has('selftest');
const entryPage = document.body.dataset.entry || 'offline';
const studentPreview = entryPage === 'student' && new URLSearchParams(location.search).get('preview') === '1';
let KEY = entryPage === 'teacher' ? 'spell.teacher.signed-out' : 'spell.state';
const VERSION='0.2.0',D={roundSize:7,retypeOnMiss:true,autoAdvanceMs:600,feedbackMs:1800,voiceURI:'',rate:.85,allowVariants:false,vocabularyAutoplay:true};
const $=id=>document.getElementById(id),esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),now=()=>new Date().toISOString();
const norm=s=>String(s??'').trim().replace(/\s+/g,' ').replace(/[’‘]/g,"'");
function equal(a,b){a=norm(a);b=norm(b);return /[A-Z]/.test(b)?a===b:a.toLowerCase()===b.toLowerCase();}
function wordsUnique(a){const seen=new Set(),out=[];for(const x of a){const w=String(x??'').trim(),k=norm(w).toLowerCase();if(w&&!seen.has(k)){seen.add(k);out.push(w);}}return out;}
function parseCSV(text){
 text=String(text??'').replace(/^\uFEFF/,'');const rows=[];let row=[],field='',quoted=false,closed=false;
 for(let i=0;i<text.length;i++){const c=text[i],n=text[i+1];
  if(quoted){if(c==='"'&&n==='"'){field+='"';i++;}else if(c==='"'){quoted=false;closed=true;}else if(c==='\n'||c==='\r')throw Error('Quoted line breaks are not supported.');else field+=c;}
  else if(c==='"'){if(field||closed)throw Error('Unexpected quote in CSV.');quoted=true;}
  else if(c===','){row.push(field);field='';closed=false;}
  else if(c==='\r'||c==='\n'){if(c==='\r'&&n==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field='';closed=false;}
  else{if(closed&&c.trim())throw Error('Unexpected text after a quoted field.');field+=c;}
 }
 if(quoted)throw Error('Unclosed quoted field.');row.push(field);if(row.some(x=>x.trim()))rows.push(row);
 return rows.flat().map(word=>({word:word.trim(),definition:''})).filter(r=>r.word);
}
function csv(v){v=String(v??'');return /[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;}
function diff(a,b){
 a=Array.from(String(a));b=Array.from(String(b));const n=a.length,m=b.length,d=Array.from({length:n+1},()=>Array(m+1).fill(0));
 for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)d[i][j]=a[i]===b[j]?d[i+1][j+1]+1:Math.max(d[i+1][j],d[i][j+1]);
 const x=[],y=[];let i=0,j=0;while(i<n||j<m){if(i<n&&j<m&&a[i]===b[j]){x.push({c:a[i],k:''});y.push({c:b[j],k:''});i++;j++;}else if(i<n&&(j===m||d[i+1][j]>=d[i][j+1])){x.push({c:a[i++],k:'wrong'});y.push({c:'·',k:''});}else{x.push({c:'·',k:''});y.push({c:b[j++],k:'right'});}}return{x,y};
}
function blank(){return {v:2,library:emptyLibraryState(),lists:[],settings:{...D,selected:dictionary()},progress:dictionary(),history:dictionary(),learning:dictionary(),learningHistory:[],familiar:dictionary(),learningSession:null,session:null};}
function clamp(v,a,b,f){v=Number(v);return Number.isFinite(v)?Math.max(a,Math.min(b,Math.round(v))):f;}
function listOK(l){return !!l&&typeof l.id==='string'&&!!l.id.trim()&&typeof l.name==='string'&&Array.isArray(l.words)&&l.words.every(w=>typeof w==='string')&&(!l.defs||(typeof l.defs==='object'&&!Array.isArray(l.defs)&&Object.values(l.defs).every(v=>typeof v==='string')));}
function sessionOK(s){if(!s||s.v!==1||typeof s.listId!=='string'||!Array.isArray(s.words)||!s.words.length||new Set(s.words).size!==s.words.length||!Array.isArray(s.queue)||!s.perWord||!Array.isArray(s.log)||s.practiceOrder!==undefined&&!PracticeOrder.valid(s.practiceOrder)||!Number.isInteger(s.round)||s.round<1||!['prompt','feedback','retype','paused','done'].includes(s.phase))return false;const set=new Set(s.words);return s.words.every(w=>typeof w==='string'&&s.perWord[w]&&typeof s.perWord[w]==='object')&&s.queue.every(w=>set.has(w))&&(s.phase==='done'?!s.current||set.has(s.current):set.has(s.current));}
function clean(raw){
 const s=blank();if(!raw||typeof raw!=='object')return s;
 s.lists=Array.isArray(raw.lists)?raw.lists.filter(listOK).map(l=>({id:l.id,name:l.name,words:wordsUnique(l.words),defs:dictionary(l.defs),updatedAt:l.updatedAt||now(),...listMetadata(l)})):[];
 if(![0,1,2].includes(raw.v))return s;
 s.library=cleanLibraryState(raw.library);
 for(const pending of s.library.pendingPlacements)if(!s.lists.some(l=>l.id===pending.localId)){const error=Error("Saved folder placement refers to a missing set.");error.libraryState=true;throw error;}
 const x=raw.settings||{};s.settings={roundSize:clamp(x.roundSize,1,20,7),retypeOnMiss:x.retypeOnMiss!==false,autoAdvanceMs:clamp(x.autoAdvanceMs,0,5000,600),feedbackMs:clamp(x.feedbackMs,300,10000,1800),voiceURI:typeof x.voiceURI==='string'?x.voiceURI:'',rate:Math.max(.5,Math.min(1.2,Number(x.rate)||.85)),allowVariants:x.allowVariants===true,vocabularyAutoplay:x.vocabularyAutoplay!==false,selected:dictionary(x.selected)};
 if(raw.progress&&typeof raw.progress==='object')for(const[k,v]of Object.entries(raw.progress))if(v&&v.words&&typeof v.words==='object')s.progress[k]={words:dictionary(v.words)};
 if(raw.history&&typeof raw.history==='object')for(const[k,v]of Object.entries(raw.history))if(v&&Array.isArray(v.sessions))s.history[k]={sessions:v.sessions.slice(-10)};
 if(sessionOK(raw.session)){s.session=raw.session;s.session.defs=dictionary(raw.session.defs);s.session.perWord=dictionary(raw.session.perWord);}
 return restoreLearningFields(s,raw);
}
let storageOK=true,state=SELFTEST||studentPreview?blank():loadState(),listId=(state.session||state.learningSession||state.learningCheckpoint||{}).listId||(state.lists[0]||{}).id||'',voices=[],speech=!!(window.speechSynthesis&&window.SpeechSynthesisUtterance),timer=0;
function save(){return SELFTEST || storageOK && saveState();}
function warning(){$('storage-warning').hidden=storageOK;if(storageIssue)$('storage-warning').textContent=storageIssue;}
function status(t){$('setup-status').textContent=t;}
function show(id){stopMasteryCelebration();stopRecording();if(speech)speechSynthesis.cancel();document.querySelectorAll('.screen').forEach(x=>x.hidden=true);$(id).hidden=false;if(typeof renderTeacherShell==='function')renderTeacherShell();}
function selectedList(){return state.lists.find(x=>x.id===listId)||null;}

function comparator(s,a,b){const x=s.perWord[a],y=s.perWord[b],review=w=>Number(!!state.learning[s.listId]?.[wordKey(w)]?.spelling?.needsReview);return(review(b)-review(a))||(y.misses-x.misses)||((x.lastSeen||-Infinity)-(y.lastSeen||-Infinity));}
function buildRound(s){const left=PracticeOrder.shuffle(s.words.filter(w=>!s.perWord[w].mastered)).sort((a,b)=>comparator(s,a,b));s.roundMembers=left.slice(0,state.settings.roundSize);s.queue=[...s.roundMembers];if(!PracticeOrder.valid(s.practiceOrder))s.practiceOrder=PracticeOrder.create();}
function upgradeSpellingPractice(s){
 if(s.phase==='done' || s.retryPolicy===3 && PracticeOrder.valid(s.practiceOrder))return;
 s.retryPolicy=3;
 const phase=s.phase==='paused'?(s.resumePhase || 'prompt'):s.phase;
 const pending=s.words.filter(word=>s.perWord[word].initialDone && !s.perWord[word].mastered && (word!==s.current || phase!=='prompt'));
 for(const word of pending)if(!s.queue.includes(word))s.queue.push(word);
 if(phase==='prompt')s.queue=s.queue.filter(word=>word!==s.current);
 s.practiceOrder=PracticeOrder.restore(s.log.filter(r=>r.type!=='retype').map(r=>({id:r.word,word:r.word,miss:!r.ok})),s.queue);
}
function takeNext(s){s.current=PracticeOrder.pick(s.practiceOrder,s.queue.map(word=>({id:word,word,priority:state.learning[s.listId]?.[wordKey(word)]?.spelling?.needsReview?1:0})),s.current);s.queue=s.queue.filter(word=>word!==s.current);s.currentType=s.perWord[s.current].initialDone?'review':'initial';s.phase='prompt';}
function next(s){
 if(s.queue.length){takeNext(s);return true;}
 if(s.words.every(w=>s.perWord[w].mastered)){s.current='';s.phase='done';return false;}
 s.round++;buildRound(s);if(!s.queue.length){s.current='';s.phase='done';return false;}takeNext(s);return true;
}
async function start(ws,list,practice={},entryDelay=0){
 if(!ws.length||!list)return;
 const records=await loadVocabulary(list).catch(()=>[]);
 if(state.session||state.learningSession)return;
 const spellingPrompts=dictionary();for(const row of records)spellingPrompts[row.word]=Learning.spellingText(row);
 const meanings=dictionary();for(const {word,vocabulary} of records)if(vocabulary)meanings[word]={senseId:vocabulary.senseId,partOfSpeech:vocabulary.partOfSpeech,definition:vocabulary.definition};const defs=dictionary();for(const w of ws)defs[w]=(list.defs&&list.defs[w])||'';
 const perWord=dictionary();for(const w of ws){const old=state.progress[list.id]?.words?.[w]||{};perWord[w]={streak:0,misses:Number(old.misses)||0,lastSeen:Number(old.lastSeen)||null,initialDone:false,initialCorrect:false,missed:false,mastered:false,retypeMisses:0};}
 state.session={v:1,retryPolicy:3,practiceOrder:PracticeOrder.create(),listId:list.id,listName:list.name,words:[...ws],defs,meanings,spellingPrompts,startedAt:now(),round:1,roundMembers:[],queue:[],current:'',currentType:'initial',phase:'prompt',perWord,log:[],missed:[],firstCorrect:0,initialCount:0,retypeMisses:0,...(typeof practice.retypeOnMiss==='boolean'?{retypeOnMiss:practice.retypeOnMiss}:{})};
 buildRound(state.session);next(state.session);save();renderPractice(true,entryDelay);
}
function submit(s,text){
 if(!s||s.phase!=='prompt')return null;const w=s.current,p=s.perWord[w],type=s.currentType,ok=equal(text,w),progress=state.progress[s.listId]||(state.progress[s.listId]={words:dictionary()}),cp=progress.words[w]||(progress.words[w]={initialAttempts:0,initialCorrect:0,misses:0,retypeMisses:0,lastSeen:null});
 s.log.push({type,word:w,typed:String(text),ok,at:now()});if(type==='initial'){p.initialDone=true;s.initialCount++;cp.initialAttempts++;if(ok){s.firstCorrect++;p.initialCorrect=true;cp.initialCorrect++;}}
 cp.lastSeen=Date.now();recordLegacySpelling(s.listId,w,ok);
 if(ok){p.streak++;if(p.streak>=2)p.mastered=true;s.phase='feedback';}
 else{p.streak=0;p.misses++;p.missed=true;cp.misses++;if(!s.missed.includes(w))s.missed.push(w);s.feedbackDiff=diff(text,w);s.phase=(typeof s.retypeOnMiss==='boolean'?s.retypeOnMiss:state.settings.retypeOnMiss)?'retype':'feedback';}
 PracticeOrder.answer(s.practiceOrder,w,!p.mastered,!ok);
 if(!p.mastered){s.queue=s.queue.filter(item=>item!==w);s.queue.push(w);}
 save();return{ok,type,typed:String(text),word:w,diff:diff(text,w)};
}
function retype(s,text){
 const w=s.current,ok=equal(text,w),p=s.perWord[w];s.log.push({type:'retype',word:w,typed:String(text),ok,at:now()});
 if(!ok){p.retypeMisses++;s.retypeMisses++;s.feedbackDiff=diff(text,w);const cp=state.progress[s.listId]?.words?.[w];if(cp)cp.retypeMisses++;save();return{ok:false,diff:diff(text,w)};}
 delete s.feedbackDiff;next(s);save();return{ok:true};
}
function summary(s){const missed=s.words.filter(w=>s.perWord[w].missed).sort((a,b)=>comparator(s,a,b));return{at:now(),total:s.words.length,mastered:s.words.filter(w=>s.perWord[w].mastered).length,attempts:s.initialCount,correct:s.firstCorrect,accuracy:s.initialCount?Math.round(s.firstCorrect/s.initialCount*100):0,retypes:s.retypeMisses,missed};}
let finished=false;
function finish(render=true){const s=state.session;if(!s)return;if(s.summary){if(render)showSummary(s.summary);return;}finished=true;const r=summary(s),h=state.history[s.listId]||(state.history[s.listId]={sessions:[]});h.sessions.push(r);h.sessions=h.sessions.slice(-10);s.summary=r;s.phase='done';save();if(render)showSummary(r);}
function end(){clearTimeout(timer);finish(true);}
function textDiff(d){return'<div>'+d.x.map(x=>'<span class="'+x.k+'">'+esc(x.c)+'</span>').join('')+'</div><div>'+d.y.map(x=>'<span class="'+x.k+'">'+esc(x.c)+'</span>').join('')+'</div>';}

function speak(value,rate,onError,onStart){if(!speech){if(onError)onError();return;}try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(String(value)),v=voices.find(x=>x.voiceURI===state.settings.voiceURI)||voices.find(x=>/^en-US/i.test(x.lang))||voices.find(x=>/^en/i.test(x.lang));if(v)u.voice=v;if(onStart)u.onstart=onStart;if(onError)u.onerror=e=>{if(!['canceled','interrupted'].includes(e.error))onError();};u.rate=rate||state.settings.rate;speechSynthesis.speak(u);}catch(e){if(onError)onError();}}
function refreshVoices(){if(!speech)return;voices=speechSynthesis.getVoices().filter(v=>/^en(?:-|_)/i.test(v.lang));const sel=$('voice-select');if(!sel)return;const old=state.settings.voiceURI;sel.innerHTML='<option value="">Automatic device voice</option>';voices.forEach(v=>sel.add(new Option(v.name+' ('+v.lang+')',v.voiceURI)));sel.value=old;}
function renderTiles(s){const host=$('tiles');host.innerHTML='';s.words.forEach(w=>{const p=s.perWord[w],el=document.createElement('span');el.className='tile'+(p.mastered?' mastered':p.streak===1?' familiar':'');el.setAttribute('aria-label',p.mastered?'Mastered':p.streak===1?'One correct':'Not mastered');el.title=p.mastered?'Mastered':p.streak===1?'One correct':'Not mastered';host.append(el);});}
function feedback(msg,kind,d){const box=$('feedback');box.className='feedback'+(kind?' '+kind:'');box.innerHTML='';if(msg){const t=document.createElement('div');t.textContent=msg;box.append(t);}if(d){const x=document.createElement('div');x.className='diff';x.innerHTML=textDiff(d);box.append(x);}}
function renderCorrection(id, inputId, answer, explanation = '') {
 const panel = $(id), input = $(inputId);
 panel.hidden = answer == null;
 if (panel.hidden) { input.removeAttribute('aria-describedby'); return; }
 panel.querySelector('strong').textContent = answer;
 const detail = panel.querySelector('.correction-detail');
 detail.textContent = explanation;
 detail.hidden = !explanation;
 input.setAttribute('aria-describedby', id);
}
function setSpellingAnswerEnabled(enabled){
 for(const id of ['answer-input','submit-answer','dont-know'])$(id).disabled=!enabled;
}
function playPracticeRecording(rate, slow = false){
 const s=state.session;if(!s||s.phase==='paused')return;
 const word=s.current, spoken=s.spellingPrompts?.[word] || word, clip=sharedAudioPath(s.listId,word,'dictation',spoken);
 const currentPrompt=()=>state.session===s&&s.phase==='prompt'&&s.current===word&&!$('practice-screen').hidden;
 const failed=(message='Audio is unavailable for this word. Try Replay word. If it still won’t play, pause or end the session.')=>{
  if(currentPrompt())feedback(message,'bad');
 };
 const ready=()=>{
  if(!currentPrompt())return;
  setSpellingAnswerEnabled(true);
  feedback('','');
  $('answer-input').focus();
 };
 if(clip)playPublishedRecording(clip,slow,()=>failed('The recording could not play. Press Replay word to try again.'),ready);
 else if(sharedReview?.preparedAudio)failed('The prepared recording is unavailable. Ask your teacher to prepare it before practicing.');
 else dictate(s.listId,word,s.meanings?.[word],rate,failed,ready,spoken);
}
function renderPractice(play,entryDelay=0){
 const s=state.session;if(!s)return;finished=false;show('practice-screen');$('list-name-practice').textContent=s.listName;$('round-text').textContent='Round '+s.round;
 const done=s.words.filter(w=>s.perWord[w].mastered).length;
 const progress=s.words.reduce((sum,w)=>sum+(s.perWord[w].mastered?1:Math.min(2,Math.max(0,s.perWord[w].streak||0))/2),0)/s.words.length;
 renderMasteryProgress('spelling-mastery',done,s.words.length,progress);renderTiles(s);
 $('definition').textContent=s.defs[s.current]||'';$('answer-input').value='';
 setSpellingAnswerEnabled(s.phase==='retype');$('dont-know').hidden=s.phase==='retype';$('submit-answer').textContent=s.phase==='retype'?'Type it correctly':'Check spelling';
 renderCorrection('spelling-correction', 'answer-input', s.phase==='retype' ? s.current : null);
 if(s.phase==='feedback'){const last=s.log[s.log.length-1];if(last&&last.ok)feedback(s.perWord[s.current]?.mastered?'Mastered: two correct answers in a row.':'Correct. One more correct answer will master this word.','good');else if(last)feedback('Compare your answer with the correct spelling.','bad',diff(last.typed,s.current));}else feedback('','');
 if(play&&s.phase==='prompt'){const word=s.current;schedulePracticeAudio(()=>playPracticeRecording(state.settings.rate),entryDelay,()=>state.session===s&&s.phase==='prompt'&&s.current===word&&!$('practice-screen').hidden);}if(s.phase==='retype')setTimeout(()=>$('answer-input').focus(),35);
 if(s.phase==='feedback'){clearTimeout(timer);const last=s.log[s.log.length-1],delay=last&&last.ok?state.settings.autoAdvanceMs:state.settings.feedbackMs;timer=setTimeout(advance,delay);}
}
function advance(){const s=state.session;if(!s||s.phase!=='feedback')return;if(s.words.every(w=>s.perWord[w].mastered)){s.current='';s.phase='done';finish(true);celebrateMastery(s);return;}next(s);save();renderPractice(true);}
function showSummary(r){const s=state.session;if(!s)return;clearTimeout(timer);show('summary-screen');$('summary-setup').textContent=sharedReview?'Back to set':'Return to setup';$('summary-list').textContent=s.listName;$('summary-title').textContent=r.mastered===r.total?'Practice complete':'Practice ended';$('summary-stats').innerHTML='<div class="stat"><span class="hint">Words mastered</span><strong>'+Number(r.mastered)+' / '+Number(r.total)+'</strong><small class="hint">Two correct answers in a row.</small></div><div class="stat"><span class="hint">First-attempt accuracy</span><strong>'+(r.attempts?Number(r.accuracy)+'%':'Not assessed')+'</strong><small class="hint">Correct first answers ÷ first answers submitted.</small></div><div class="stat"><span class="hint">Incorrect retype attempts</span><strong>'+Number(r.retypes)+'</strong><small class="hint">Incorrect answers during the correction step.</small></div>';
 const list=$('missed-list');list.innerHTML='';r.missed.forEach(w=>{const li=document.createElement('li');li.textContent=w+(s.defs[w]?' — '+s.defs[w]:'');list.append(li);});$('missed-empty').hidden=!!r.missed.length;$('practice-missed').disabled=!r.missed.length;$('copy-missed').disabled=!r.missed.length;
 const hist=(state.history[s.listId]?.sessions||[]).slice().reverse(),h=$('history-list');h.innerHTML='';hist.forEach(x=>{const li=document.createElement('li');li.textContent=new Date(x.at).toLocaleDateString()+' · '+(x.attempts===0?'Not assessed':x.accuracy+'%')+' · '+x.mastered+'/'+x.total+' mastered'+(Array.isArray(x.missed)&&x.missed.length?' · '+x.missed[0]:'');h.append(li);});
}
function copy(text){if(navigator.clipboard?.writeText)return navigator.clipboard.writeText(text).then(()=>true,()=>fallbackCopy(text));return Promise.resolve(fallbackCopy(text));}
function fallbackCopy(text){const t=document.createElement('textarea');t.value=text;t.style.position='fixed';t.style.opacity='0';(document.querySelector('dialog[open]')||document.body).append(t);t.select();let ok=false;try{ok=document.execCommand('copy');}catch(e){}t.remove();return ok;}
function download(file,text,type){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type}));a.href=url;a.download=file;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function practiceMissed(){const s=state.session;if(!s)return;const r=s.summary||summary(s);if(!Array.isArray(r.missed)||!r.missed.length)return;const l={id:s.listId,name:s.listName,words:s.words,defs:s.defs};state.session=null;save();start(r.missed,l,{retypeOnMiss:s.retypeOnMiss});}
function backToSetup(){const checkpoint=state.learningCheckpoint;if(state.session&&!state.session.summary)finish(false);state.session=null;state.learningSession=null;save();if(checkpoint)getStore(checkpoint.backend).then(store=>store.remove(checkpoint.key)).catch(()=>{});if(entryPage!=='student')renderSetup();if(sharedReview)renderSharedReady();else showLanding();}


function renderTheme(){$('theme-select').value=themePreference.value;}
$('theme-select').onchange=event=>themePreference.set(event.target.value);
renderTheme();

// BUILD:SETUP
$('answer-form').onsubmit=e=>{e.preventDefault();const s=state.session;if(!s||$('submit-answer').disabled)return;const wasRetype=s.phase==='retype',r=wasRetype?retype(s,$('answer-input').value):submit(s,$('answer-input').value);if(!r)return;$('answer-input').value='';if(wasRetype&&!r.ok){renderPractice(false);$('answer-input').focus();}else renderPractice(s.phase==='prompt'&&r.ok);};
$('dont-know').onclick=()=>{$('answer-input').value='';$('answer-form').requestSubmit();};
$('replay-button').onclick=()=>playPracticeRecording(state.settings.rate);
$('slow-replay').onclick=()=>playPracticeRecording(state.settings.rate*.6,true);
function closePauseDialog(){if($('pause-overlay').open)$('pause-overlay').close();$('pause-overlay').hidden=true;}
$('pause-button').onclick=()=>{const s=state.session;if(!s)return;clearTimeout(timer);stopRecording();s.resumePhase=s.phase;s.phase='paused';save();$('pause-overlay').hidden=false;$('pause-overlay').showModal();$('resume-practice').focus();};
$('resume-practice').onclick=()=>{const s=state.session;if(!s)return;closePauseDialog();s.phase=s.resumePhase||'prompt';delete s.resumePhase;save();renderPractice(s.phase==='prompt');};
$('pause-overlay').oncancel=event=>{event.preventDefault();$('resume-practice').click();};
$('pause-overlay').onkeydown=event=>{
 if(event.key!=='Tab')return;
 const first=$('resume-practice'),last=$('back-setup'),active=document.activeElement,dialog=$('pause-overlay');
 if(event.shiftKey && (active===first || active===dialog)){event.preventDefault();last.focus();}
 else if(!event.shiftKey && (active===last || active===dialog)){event.preventDefault();first.focus();}
};
$('end-session').onclick=()=>{closePauseDialog();end();};
$('back-setup').onclick=()=>{closePauseDialog();backToSetup();};
function resumeActivity(entryDelay=0){const s=state.session;if(state.learningSession){Learning.resume(state.learningSession.session);Learning.upgradePractice(state.learningSession.session);state.learningSession.recorded=false;save();renderLearning(true,false,entryDelay);return;}if(!s)return;upgradeSpellingPractice(s);if(s.phase==='done'&&s.summary){showSummary(s.summary);return;}s.phase=s.phase==='paused'?(s.resumePhase||'prompt'):s.phase;delete s.resumePhase;save();renderPractice(s.phase==='prompt',entryDelay);}
$('resume-button').onclick=()=>resumeActivity();
$('end-saved-button').onclick=()=>{if(!state.learningSession){end();return;}Learning.finish(state.learningSession.session);finishLearningReport();};
$('summary-setup').onclick=backToSetup;
$('practice-missed').onclick=practiceMissed;
$('copy-missed').onclick=()=>{const s=state.session;if(!s)return;const r=s.summary||summary(s);copy(r.missed.map(w=>csv(w)+','+csv(s.defs[w]||'')).join('\r\n')).then(ok=>{$('copy-missed').textContent=ok?'Copied':'Copy failed';setTimeout(()=>$('copy-missed').textContent='Copy missed words',1300);});};
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){if(!$('pause-overlay').hidden)return;if(!$('practice-screen').hidden){e.preventDefault();$('pause-button').click();}else if(!$('learning-screen').hidden){e.preventDefault();pauseLearning();}return;}
 if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||/INPUT|TEXTAREA|SELECT/.test(e.target?.tagName||''))return;
 const next=$('learning-next');
 if(e.key==='Enter'&&!e.isComposing&&!e.defaultPrevented&&!$('learning-screen').hidden&&!next.hidden&&!next.disabled&&
    (e.target===next||!e.target?.closest?.('button, a[href], [contenteditable], summary'))){
  e.preventDefault();
  if(!e.repeat)next.click();
  return;
 }
 if(!$('practice-screen').hidden&&e.key.toLowerCase()==='r')playPracticeRecording(state.settings.rate);
 if(!$('practice-screen').hidden&&e.key.toLowerCase()==='s')playPracticeRecording(state.settings.rate*.6,true);
});
if(speech){speechSynthesis.addEventListener('voiceschanged',refreshVoices);setTimeout(refreshVoices,400);setTimeout(refreshVoices,1200);}
state.settings.roundSize=clamp(state.settings.roundSize,1,20,7);state.settings.retypeOnMiss=state.settings.retypeOnMiss!==false;
// BUILD:STARTUP

})();

// Keep practice controls above the on-screen keyboard and inside the visible viewport.
function sizePracticeViewport() {
 document.documentElement.style.setProperty('--practice-height', (window.visualViewport ? window.visualViewport.height : window.innerHeight) + 'px');
}
if (typeof window !== 'undefined' && Number.isFinite(window.innerHeight)) {
 sizePracticeViewport();
 window.addEventListener('resize', sizePracticeViewport);
 if (window.visualViewport) window.visualViewport.addEventListener('resize', sizePracticeViewport);
}
