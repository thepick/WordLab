const vocabularyStores = new Map();
const previewRecords = new Map();
const previewStore = {
 kind: 'localStorage',
 async get(key) { return structuredClone(previewRecords.get(key)); },
 async put(key, value) { previewRecords.set(key, structuredClone(value)); },
 async remove(key) { previewRecords.delete(key); }
};
let vocabCache = {key: '', records: null};
let pendingPack = null;
let pendingPackCreation=null;
let undoVocabulary = null;
const wordKey = Vocabulary.wordKey;
const recordKey = list => list.vocabKey || 'list:' + list.id;
const vocabularyRevision = list => ({vocabKey:list.vocabKey,packVersion:list.packVersion,updatedAt:list.updatedAt});
const sameVocabularyRevision = (list, revision) => revision && list.vocabKey === revision.vocabKey && list.packVersion === revision.packVersion && list.updatedAt === revision.updatedAt;
const VOCABULARY_CHANGED = 'Vocabulary changed. Close and reopen vocabulary review before saving again.';
function getStore(backend) {
 if (studentPreview) return Promise.resolve(previewStore);
 if (!vocabularyStores.has(backend)) {
  vocabularyStores.set(backend, Vocabulary.openStore(globalThis, backend).catch(error => {
   vocabularyStores.delete(backend);
   throw error;
  }));
 }
 const namespace = KEY.startsWith('spell.teacher:') ? KEY + ':' : '';
 return vocabularyStores.get(backend).then(store => !namespace ? store : {
  kind:store.kind,
  get:key=>store.get(namespace+key), put:(key,value)=>store.put(namespace+key,value), remove:key=>store.remove(namespace+key)
 });
}
const titleForType = {
 dictation: 'Listen, then spell',
 'missing-word': 'Fill in the blank',
 'definition-recall': 'Name the word',
 'sentence-choice': 'Choose the missing word',
 'meaning-choice': 'Choose the meaning',
 'word-bank': 'Fill in the blank with help'
};

async function loadVocabulary(list) {
 if (!list) return [];
 const stored = list.vocabKey ? await (await getStore(list.vocabBackend)).get(recordKey(list)) : [];
 if (list.vocabKey && !Array.isArray(stored)) throw Error('Saved vocabulary is unavailable. Reload or restore it from a backup.');
 const records = new Map(Vocabulary.legacyRecords(list).map(row => [wordKey(row.word), row]));
 for (const row of stored || []) records.set(wordKey(row.word), row);
 return list.words.map(word => ({...records.get(wordKey(word)),word,vocabulary:records.get(wordKey(word))?.vocabulary || null}));
}


function coachOptions() {
 if(entryPage==='student')return {roundSize:state.settings.roundSize,retypeOnMiss:state.settings.retypeOnMiss,allowVariants:state.settings.allowVariants};
 return {
  mode: $('learning-mode').value,
  type: $('learning-type').value,
  difficulty: $('learning-difficulty').value,
  perWord: Number($('test-per-word').value),
  audioReplay: $('test-audio-replay').checked,
  multipleChoice: $('test-choices').checked,
  allowVariants: $('allow-variants').checked,
  roundSize: state.settings.roundSize,
  retypeOnMiss: state.settings.retypeOnMiss
 };
}


function learningProgress(list) {
 return state.learning[list.id] || dictionary();
}


function beginLearning(list, records, options, dueLists, entryDelay=0) {
 if (options.type === 'practice') options = {...options, phasedVocabulary:true, sequentialPractice:true};
 const session = Learning.createSession(records, options, dueLists ? dueLists.progress : learningProgress(list));
 session.media=structuredClone(list.media || {display:'practice',tests:false});
 session.mediaOrigin={packId:list.packId,packVersion:list.packVersion,sharedOrigin:list.sharedOrigin};
 if (!session.questions.length) { status('There are no questions for this selection.'); return; }
 state.learningSession = {listId: list.id, listName: list.name, session, dueLists: dueLists?.owners || null};
 save();
 renderLearning(true,false,entryDelay);
}

let stopMasteryCelebration = () => {};
function celebrateMastery(session) {
 if (session.celebrationShown) return;
 session.celebrationShown = true;
 save();
 stopMasteryCelebration();
 const motion = matchMedia('(prefers-reduced-motion: reduce)');
 if (motion.matches || document.hidden) return;
 const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
 if (!ctx) return;
 canvas.className = 'mastery-confetti';
 canvas.setAttribute('aria-hidden', 'true');
 const width = innerWidth, height = innerHeight, scale = Math.min(devicePixelRatio || 1, 2);
 canvas.width = width*scale; canvas.height = height*scale;
 ctx.setTransform(scale, 0, 0, scale, 0, 0);
 document.body.append(canvas);
 const colors = ['#26ccff','#a25afd','#ff5e7e','#88ff5a','#fcff42','#ffa62d','#ff36ff'];
 const particles = [], started = performance.now();
 let frame, previous = started, nextBurst = started, stopped = false;
 function stop() {
  if (stopped) return;
  stopped = true;
  cancelAnimationFrame(frame); canvas.remove();
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('pagehide', stop);
  window.removeEventListener('resize', stop);
  stopMasteryCelebration = () => {};
 }
 function onVisibility() { if (document.hidden) stop(); }
 stopMasteryCelebration = stop;
 document.addEventListener('visibilitychange', onVisibility);
 window.addEventListener('pagehide', stop);
 window.addEventListener('resize', stop);
 function burst() {
  for (const side of [0,1]) for (let i=0;i<36;i++) {
   const angle = ((side ? 125 : 55) + (Math.random()-.5)*68)*Math.PI/180;
   const speed = 14 + Math.random()*12;
   particles.push({x:width*(side ? .94 : .06),y:height*.82,
    vx:Math.cos(angle)*speed,vy:-Math.sin(angle)*speed,
    rotation:Math.random()*Math.PI,spin:(Math.random()-.5)*.35,
    color:colors[i%colors.length],age:0});
  }
 }
 function draw(time) {
  if (motion.matches || document.hidden) { stop(); return; }
  const step = Math.min(50, time-previous)/(1000/60); previous = time;
  if (time-started < 1800 && time >= nextBurst) { burst(); nextBurst = time+260; }
  ctx.clearRect(0,0,width,height);
  for (let i=particles.length-1;i>=0;i--) {
   const p=particles[i]; p.age+=step;
   if (p.age>=95) { particles.splice(i,1); continue; }
   p.x+=p.vx*step; p.y+=p.vy*step; p.vy+=.5*step;
   p.vx*=Math.pow(.98,step); p.rotation+=p.spin*step;
   ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.rotation);
   ctx.fillStyle=p.color; ctx.globalAlpha=Math.min(1,(95-p.age)/25);
   ctx.fillRect(-4,-2,8,4); ctx.restore();
  }
  if (time-started>=3600 || time-started>=1800 && !particles.length) stop();
  else frame=requestAnimationFrame(draw);
 }
 frame=requestAnimationFrame(draw);
}

function renderMasteryProgress(id, mastered, total, progress = total ? mastered/total : 0) {
 const meter = $(id), bar = meter.querySelector('[role="progressbar"]');
 const complete = total > 0 && mastered === total;
 const fraction = complete ? 1 : Math.min(.99, Math.max(0, progress));
 const percent = complete ? 100 : Math.min(99,Math.round(100*fraction));
 const label = mastered + ' of ' + total + ' ' + (total === 1 ? 'word' : 'words') + ' fully mastered';
 const count = meter.querySelector('.mastery-count');
 if (count.textContent !== label) count.textContent = label;
 meter.querySelector('.mastery-percent').textContent = percent + '%';
 meter.querySelector('.progressfill').style.width = 100*fraction + '%';
 meter.classList.toggle('is-complete', complete);
 bar.setAttribute('aria-valuemax', 100);
 bar.setAttribute('aria-valuenow', percent);
 bar.setAttribute('aria-valuetext', percent + '% progress toward mastery. ' + label);
}

let audioReady = false;
let audioQuestion = null;
let lastHint = null;
let learningAdvanceTimer;
const learningEntry = () => state.learningSession;

function renderVocabularyAutoplay() {
 const enabled=state.settings.vocabularyAutoplay!==false;
 for(const id of ['learning-autoplay','study-autoplay']) {
  $(id).textContent='Auto audio: '+(enabled?'on':'off');
  $(id).setAttribute('aria-pressed',String(enabled));
 }
}
function toggleVocabularyAutoplay() {
 const enabled=state.settings.vocabularyAutoplay===false;
 state.settings.vocabularyAutoplay=enabled;
 if(!enabled) {stopRecording();if(speech)speechSynthesis.cancel();}
 save();renderVocabularyAutoplay();
}

async function playQuestion(initial, slow) {
 const entry = learningEntry();
 const session = entry?.session;
 const question = session && Learning.current(session);
 if (!question || !initial && !session.settings.audioReplay || session.feedback) return;
 if (!initial && !$('learning-typed').hidden) $('learning-input').focus();
 const message = Learning.audio(question, {choices: true});
 if (!message) return;
 const failed = () => {
  if (audioQuestion !== question) return;
  $('learning-audio-error').textContent = question.type === 'dictation' ?
   'Audio is unavailable. Pause or end this session to keep your place.' : 'Audio is unavailable. You can read the question and continue.';
  $('learning-audio-error').hidden = false;
 };
 const ready = () => {
  if (audioQuestion !== question) return;
  audioReady = true;
  $('learning-input').disabled = false;
  $('learning-audio-error').hidden = true;
  $('learning-submit').disabled = false;
  $('learning-skip').disabled = false;
 };
 const rate = slow ? state.settings.rate * .65 : state.settings.rate;
 const owner = entry.dueLists?.[wordKey(question.word)] || entry.listId;
 const fallback = question.type === 'dictation' ?
  () => dictate(owner, question.word, session.records[question.recordIndex]?.vocabulary, rate, failed, ready, message) :
  () => speak(message, rate, failed, ready);
 const clip = sharedAudioPath(owner, question.word, question.type, Learning.audio(question));
 stopRecording();
 const importedRequest=dictationRequest;
 const imported=typeof readSetAudio==='function'?await readSetAudio(owner,question.word,question.type==='dictation'?'spelling':'vocabulary',Learning.audio(question)).catch(()=>null):null;
 if(audioQuestion!==question || importedRequest!==dictationRequest)return;
 if(imported){await playRecording(imported,slow ? .75 : 1,importedRequest,ready,failed).catch(failed);return;}
 if (clip) playPublishedRecording(clip, slow, failed, ready);
 else if (sharedReview?.preparedAudio) failed();
 else fallback();
}

function renderLearning(play, corrected = false, entryDelay=0) {
 clearTimeout(learningAdvanceTimer);
 const entry = learningEntry();
 if (!entry) return;
 const session = entry.session, question = Learning.current(session);
 if (!question) { finishLearningReport(); return; }
 if (session.type === 'practice' && session.settings.difficulty === 'adaptive' && sharedReview &&
     findPackList(sharedReview.pack.id, sharedReview.origin)?.id === entry.listId) session.settings.masteryPractice = true;
 const test = session.type === 'test', result = session.feedback, correction = result?.correctionRequired;
 if (question !== audioQuestion) { audioQuestion = question; audioReady = false; lastHint = Learning.lastHint(session); }
 show('learning-screen');
 $('learning-label').textContent = entry.listName + ' · ' + (test ? 'Test' : 'Practice');
 $('learning-title').textContent = question.type==='word-bank' && question.promptId==='definition' ? 'Name the word with help' : titleForType[question.type];
 const stage = Learning.practiceStage(session);
 $('learning-stage').hidden = stage === null;
 if (stage !== null) $('learning-stage').textContent = (session.mode === 'mixed' ? 'Stage '+(stage+1)+' of 3: ' : '') +
  ['Spelling', 'Vocabulary with choices', 'Vocabulary without choices'][stage];
 $('learning-count').hidden = !test;
 const progress = 'Question ' + (session.index + 1) + ' of ' + session.questions.length;
 if ($('learning-count').textContent !== progress) $('learning-count').textContent = progress;
 $('learning-mastery').hidden = test;
 if (!test) {
  const {mastered, total, progress} = Learning.practiceWordProgress(session);
  renderMasteryProgress('learning-mastery', mastered, total, progress);
 }
 renderQuestionImage(entry,question);
 $('learning-prompt').textContent = question.type === 'dictation' ? 'Listen to the word, then type it.' : question.prompt;
 $('learning-audio-actions').hidden = !session.settings.audioReplay || !!result;
 $('learning-autoplay').hidden=test || question.type==='dictation';
 renderVocabularyAutoplay();
 const recordedPrompt = sharedAudioPath(entry.listId, question.word, question.type, Learning.audio(question));
 const audioAvailable = speech || question.type === 'dictation' || !!recordedPrompt || typeof hasSetAudio==='function' && hasSetAudio(entry.listId,question.word,'vocabulary',Learning.audio(question));
 $('learning-audio').disabled = !audioAvailable;
 $('learning-slow').disabled = !audioAvailable;
 $('learning-audio-error').hidden = audioAvailable;
 if (!audioAvailable) $('learning-audio-error').textContent = 'Audio is unavailable.';
 $('learning-answer').hidden = !!result && !correction;
 const choices = question.choices || [], bank = question.bank || [];
 $('learning-choices').replaceChildren();
 if (bank.length && !result) {
  const list = document.createElement('p');
  list.className = 'word-bank'; list.textContent = bank.join(' · ');
  $('learning-choices').append(list);
 }
 if (!result) for (const choice of choices) {
  const label = document.createElement('label'), input = document.createElement('input');
  label.className = 'choice';
  input.type = 'radio'; input.name = 'learning-choice'; input.value = choice;
  const text = document.createElement('span');
  text.textContent = choice;
  label.append(input, text);
  $('learning-choices').append(label);
 }
 $('learning-typed').hidden = choices.length > 0 && !correction;
 $('learning-input').value = '';
 $('learning-submit').textContent = correction ? 'Check correction' : test ? 'Submit answer' : 'Check answer';
 $('learning-input').setCustomValidity('');
 const settling=entryDelay===1000 && play && !result;
 $('learning-input').disabled = settling && question.type==='dictation' && !audioReady;
 $('learning-submit').disabled = !result && (test || settling) && question.type === 'dictation' && !audioReady;
 $('learning-skip').disabled = $('learning-submit').disabled;
 $('learning-skip').hidden = !!result;
 const hintsDisabled = test || session.settings.allowHints === false;
 $('learning-hint').hidden = hintsDisabled || !!result || session.revealed;
 $('learning-hint-text').hidden = hintsDisabled || !lastHint || !!result;
 $('learning-hint-text').textContent = hintsDisabled ? '' : lastHint?.text || '';
 const box = $('learning-feedback');
 renderCorrection('learning-correction', 'learning-input', correction ? result.answer : null, result?.explanation);
 if (!correction) $('learning-input').setAttribute('aria-describedby', bank.length ? 'learning-prompt learning-choices' : 'learning-prompt');
 box.hidden = !result || !!correction;
 box.className = 'feedback' + (result ? result.correct ? ' good' : ' bad' : '');
 if (result) {
  const message = {'other-word': 'That is a different word.', 'word-form': 'Check the word form.', 'likely-spelling': 'Check the spelling.'};
  box.textContent = result.correct ? (result.assisted ? 'Correct with help. You’ll try this word again.' : 'Correct.') :
   message[result.kind] || 'Incorrect.';
  if (!result.correct) {
   const answer = document.createElement('strong');
   answer.textContent = result.answer;
   const label = document.createElement('div');
   label.className = 'feedback-answer';
   label.append('Correct answer', answer);
   box.append(label);
  }
  if (result.explanation) {
   const detail = document.createElement('p');
   detail.className = 'correction-detail';
   detail.textContent = result.explanation;
   box.append(detail);
  }
 }
 const next = $('learning-next');
 const advance = result && !correction && (result.correct || corrected ||
   question.type === 'dictation' && result.kind !== 'skipped');
 next.hidden = !result || !!correction || !!advance;
 $('learning-end').hidden = test;
 $('learning-pause').textContent = test ? 'Save and pause' : 'Pause';
 $('learning-end').textContent = 'End practice';
 if (correction || play && !result && !$('learning-typed').hidden) $('learning-input').focus();
 else if (!next.hidden) next.focus();
 else if (play && !result) $('learning-choices').querySelector('input')?.focus();
 if(play && !result && (question.type==='dictation' || !test && session.settings.audioReplay && state.settings.vocabularyAutoplay!==false)) {
  if(entryDelay===1000)schedulePracticeAudio(()=>playQuestion(true,false),entryDelay,()=>state.learningSession===entry && Learning.current(session)===question && !session.feedback && !$('learning-screen').hidden);
  else playQuestion(true,false);
 }
 if (advance) advanceAfterFeedback(entry, result.correct && !result.assisted || corrected ? state.settings.autoAdvanceMs : state.settings.feedbackMs);
}

function advanceLearning() {
 const entry = learningEntry();
 if (!entry) return;
 const wasActive = entry.session.status === 'active';
 Learning.advance(entry.session); save(); renderLearning(true);
 if (wasActive && Learning.practiceMastered(entry.session)) celebrateMastery(entry.session);
}

function advanceAfterFeedback(entry, delay) {
 const feedback = entry.session.feedback;
 learningAdvanceTimer = setTimeout(() => {
  if (!$('learning-screen').hidden && learningEntry() === entry && entry.session.feedback === feedback) advanceLearning();
 }, delay);
}

function submitLearning(value) {
 const item = learningEntry();
 if (!item || $('learning-submit').disabled) return;
 const session = item.session;
 const correcting = session.feedback?.correctionRequired;
 if (correcting) {
  if (!Learning.correct(session, value)) { $('learning-input').setCustomValidity('Type the answer shown above.'); $('learning-input').reportValidity(); return; }
 } else {
  if (!Learning.submit(session, value)) return;
 }
 save();
 renderLearning(session.type === 'test', correcting);
}

function updateLearningProgress(entry) {
 if (entry.dueLists) {
  for (const [word, owner] of Object.entries(entry.dueLists)) {
   if (!entry.session.progress[word]) continue;
   if (!state.learning[owner]) state.learning[owner] = dictionary();
   state.learning[owner][word] = entry.session.progress[word];
  }
 } else state.learning[entry.listId] = entry.session.progress;
}

function finishLearningReport() {
 const entry = learningEntry();
 if (!entry) return;
 const report = Learning.report(entry.session);
 if (!entry.recorded && entry.session.status !== 'active') {
  if (entry.session.status === 'finished') updateLearningProgress(entry);
  state.learningHistory = state.learningHistory.filter(row => row.id !== entry.session.startedAt || row.listId !== entry.listId);
  const progress = Learning.mastery(entry.session.progress, entry.session.records);
  state.learningHistory.push({mastery: {spelling: progress.spelling.percent, vocabulary: progress.vocabulary.percent}, id: entry.session.startedAt, listId: entry.listId,
   at: now(), report, missed: missedFor(entry.session), mode: entry.session.mode});
  state.learningHistory = state.learningHistory.slice(-100);
  entry.recorded = true;
  if (entry.session.status === 'finished') archiveQuestions(entry);
  save();
 }
 if (Learning.practiceMastered(entry.session)) showPracticeComplete(entry);
 else showReport(report, entry);
}

function showPracticeComplete(entry) {
 $('practice-complete-list').textContent = entry.listName;
 $('practice-complete-message').textContent = entry.session.mode === 'mixed'
  ? 'You mastered all the spelling and vocabulary in this set.' : 'You mastered all the vocabulary in this set.';
 show('practice-complete-screen');
}

function missedFor(session) {
 if (session.type === 'test' && session.status !== 'finished') return [];
 return [...new Set(session.results.filter(result => !result.correct).map(result => result.question.word))];
}

function endLearning() {
 const entry = learningEntry();
 if (!entry) return;
 if (entry.session.type === 'test' && entry.session.status === 'active') {
  pauseLearning();
  return;
 }
 Learning.finish(entry.session);
 finishLearningReport();
}

function pauseLearning() {
 const entry = learningEntry();
 if (!entry) return;
 if (speech) speechSynthesis.cancel();
 $('resume-screen').querySelector('h1').textContent = entry.session.type === 'test' ? 'Continue your test?' : 'Continue your session?';
 $('end-saved-button').textContent = entry.session.type === 'test' ? 'View unfinished test' : 'End session';
 save();
 show('resume-screen');
 $('resume-button').focus();
}
function makeStat(label, headline, detail) {
 const node = document.createElement('div');
 node.className = 'stat';
 for (const [tag, text] of [['span', label], ['strong', headline], ['small', detail]]) {
  const child = document.createElement(tag);
  if (tag !== 'strong') child.className = 'hint';
  child.textContent = text;
  node.append(child);
 }
 return node;
}

const metricLabels = {
 spelling: 'Spelling accuracy', recognition: 'Vocabulary recognition',
 recall: 'Independent vocabulary recall', combined: 'Spelling and vocabulary'
};

function showReport(report, entry) {
 const list = state.lists.find(row => row.id === entry?.listId) || selectedList();
 const records = vocabCache.records || [];
 const stats = $('report-stats');
 stats.replaceChildren();
 $('report-list').textContent = entry?.listName || list?.name || '';
 $('report-title').textContent = report ? (report.type === 'test' ? report.status === 'unfinished' ? 'Unfinished test' : 'Test results' :
  entry?.session.settings.masteryPractice ? 'Practice ended' : 'Practice results') : 'Learning progress';
 $('report-exit').textContent = report?.status === 'unfinished' ? 'Leave unfinished test' : sharedReview ? 'Back to set' : 'Return to setup';
 $('report-resume').hidden = report?.status !== 'unfinished';
 const previous = state.learningHistory.filter(row => row.listId === list?.id).slice().reverse();
 if (report) {
  for (const [skill, label] of Object.entries(metricLabels)) {
   const metric = report.metrics[skill];
   stats.append(makeStat(label, metric.percent === null ? 'Not assessed' : metric.percent + '%',
    metric.answered ? metric.correct + ' correct / ' + metric.answered + ' answered' : '0 questions scored'));
  }
  stats.append(makeStat('Assisted answers', report.assisted, report.hints + ' hints used'));
  stats.append(makeStat('Questions answered', report.answered, report.type === 'test' ? report.total + ' planned' : 'This practice session'));
 } else if (list) {
  const mastery = Learning.mastery(learningProgress(list), records);
  for (const [skill, info] of Object.entries(mastery)) {
   const title = skill === 'spelling' ? 'Spelling mastery' : 'Vocabulary mastery';
   stats.append(makeStat(title, info.percent === null ? 'Not assessed' : info.percent + '%',
    (info.mastered + info.due) + ' mastered / ' + info.total + ' words'));
  }
  const old = (state.history[list.id]?.sessions || []).filter(row => Number.isFinite(row.attempts));
  const attempts = old.reduce((total, row) => total + row.attempts, 0);
  const correct = old.reduce((total, row) => total + (Number(row.correct) || 0), 0);
  stats.append(makeStat('First-attempt spelling', attempts ? Math.round(correct * 100 / attempts) + '%' : 'Not assessed',
   correct + ' correct / ' + attempts + ' answered in recent spelling sessions'));
 }
 const trend = $('report-trend-body');
 trend.replaceChildren();
 for (const row of previous.filter(item => item.mastery && item.report.status === 'finished').slice(0, 10).reverse()) {
  const line = document.createElement('tr');
  for (const value of [new Date(row.at).toLocaleDateString(), ...['spelling', 'vocabulary'].map(skill =>
   Number.isFinite(row.mastery[skill]) ? row.mastery[skill] + '%' : 'Not assessed')]) {
   const cell = document.createElement('td'); cell.textContent = value; line.append(cell);
  }
  trend.append(line);
 }
 $('report-trend').hidden = !!report || !trend.children.length;
 const history = $('report-history');
 history.replaceChildren();
 for (const row of previous.slice(0, 10)) {
  const li = document.createElement('li');
  li.textContent = new Date(row.at).toLocaleDateString() + ' · ' +
   (row.report.type === 'test' ? (row.report.status === 'finished' ? 'Completed test' : 'Unfinished test') : 'Practice') +
   ' · ' + row.report.answered + ' answered' +
   (row.report.status === 'finished' && row.report.answered ? ' · ' + Math.round(row.report.correct * 100 / row.report.answered) + '%' : '');
  history.append(li);
 }
 for (const row of (state.history[list?.id]?.sessions || []).slice(-4).reverse()) {
  const li = document.createElement('li');
  li.textContent = new Date(row.at).toLocaleDateString() + ' · Spelling practice · ' + (Number(row.attempts) || 0) + ' first attempts';
  history.append(li);
 }
 const mastery = list ? Learning.mastery(learningProgress(list), records) : null;
 const missed = entry ? missedFor(entry.session) : (previous[0]?.missed || state.history[list?.id]?.sessions?.slice(-1)[0]?.missed || []);
 $('report-review').textContent = (mastery ? mastery.spelling.learning + ' spelling and ' + mastery.vocabulary.learning +
  ' vocabulary words need practice. ' : '') + 'Due review combines words from saved lists.';
 $('review-due').disabled = !state.lists.length || report?.status === 'unfinished';
 $('review-missed').disabled = !missed.length || !list;
 $('review-missed').onclick = () => {
  const selected = records.filter(row => missed.includes(row.word));
  if (!selected.length) return;
  state.learningSession = null; delete state.learningCheckpoint;
  const mode = entry?.session.mode || previous[0]?.mode || 'spelling';
  const assigned = sharedReview && findPackList(sharedReview.pack.id,sharedReview.origin)?.id === list.id;
  const rules = assigned ? {...SharedReview.practiceRules(entry?.session.settings || sharedReview.practice),allowHints:entry?.session.settings.allowHints ?? sharedReview.allowHints} : {};
  if (mode === 'spelling') start(selected.map(row => row.word), list, rules);
  else beginLearning(list, selected, {...coachOptions(), mode, type: 'practice', difficulty: 'adaptive',...rules});
 };
 show('report-screen');
}

async function beginDueReview() {
 try {
  const records = [], progress = dictionary(), owners = dictionary();
  for (const list of state.lists) {
   const content = await loadVocabulary(list);
   const saved = learningProgress(list);
   const mastery = Learning.mastery(saved, content);
   const due = new Set([...mastery.spelling.words.due, ...mastery.vocabulary.words.due]);
   for (const row of content) {
    const key = wordKey(row.word);
    if (!due.has(row.word) || owners[key]) continue;
    records.push(row); owners[key] = list.id; progress[key] = saved[key];
    if (records.length === 200) break;
   }
   if (records.length === 200) break;
  }
  if (!records.length) { $('report-review').textContent = 'No mastered words are due for review yet.'; return; }
  if (!speech && records.some(row => progress[wordKey(row.word)]?.spelling?.nextReview <= Date.now())) {
   $('report-review').textContent = 'Some due words require pronunciation. Enable speech synthesis first.';
   return;
  }
  beginLearning({id: selectedList().id, name: 'Review across saved lists'}, records,
   {...coachOptions(), mode: 'mixed', type: 'practice', difficulty: 'adaptive', reviewOnly: true}, {owners, progress});
 } catch (error) { $('report-review').textContent = error.message; }
}

let studyState;
function beginStudy(list, rows) {
 studyState = {list, rows, index: 0, revealed: false};
 $('study-reverse').checked = false;
 $('study-unfamiliar').checked = false;
 renderStudy();
}

function studyCards() {
 const familiar = state.familiar[studyState.list.id] || [];
 const cards = Learning.flashcards(studyState.rows, {reverse: $('study-reverse').checked});
 return $('study-unfamiliar').checked ? cards.filter(card => !familiar.includes(wordKey(card.word))) : cards;
}

function renderStudy() {
 const cards = studyCards(), study = studyState;
 study.index = Math.max(0, Math.min(study.index, cards.length - 1));
 const card = cards[study.index], reverse = $('study-reverse').checked;
 const noUnfamiliar = !card && $('study-unfamiliar').checked;
 show('study-screen');
 $('study-count').textContent = card ? 'Card ' + (study.index + 1) + ' of ' + cards.length :
  noUnfamiliar ? 'No unfamiliar cards in this selection.' : 'No flashcards in this selection.';
 $('study-show-all').hidden = !noUnfamiliar;
 $('study-front').textContent = card?.front || '';
 renderStudyImage(study,card,reverse);
 $('study-back').hidden = !study.revealed || !card;
 $('study-back').replaceChildren();
 if (card && study.revealed) {
  for (const line of [card.back, card.partOfSpeech, ...card.examples].filter(Boolean)) {
   const p = document.createElement('p'); p.textContent = line; $('study-back').append(p);
   if (card.examples.includes(line)) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'ghost small';
    button.textContent = 'Listen to example'; button.setAttribute('aria-label','Listen to example: '+line);
    button.onclick = ()=>playStudyRecordings(card,line); $('study-back').append(button);
   }
  }
 }
 $('study-reveal').textContent = study.revealed ? 'Hide answer' : 'Reveal answer';
 $('study-listen').disabled = !card || !speech && !sharedReview && !study.list.archiveAudio?.length;
 $('study-reveal').disabled = !card;
 $('study-familiar').disabled = !card || reverse && !study.revealed;
 $('study-familiar').textContent = card && state.familiar[study.list.id]?.includes(wordKey(card.word)) ? 'Mark as unfamiliar' : 'Mark as familiar';
 $('study-prev').disabled = study.index < 1;
 $('study-next').disabled = study.index + 1 >= cards.length;
 $('study-shuffle').disabled = study.rows.length < 2;
 $('study-shuffle-undo').hidden = !canUndoShuffle('study');
 renderVocabularyAutoplay();
 const example=study.revealed && card?.examples[0];
 const exampleKey=example && JSON.stringify([study.index,reverse,card.word,example]);
 if(!example)study.autoExample=null;
 else if(state.settings.vocabularyAutoplay!==false && study.autoExample!==exampleKey) {
  study.autoExample=exampleKey;
  playStudyRecordings(card,example);
 }
}

function outputPack(list, records) {
 return Vocabulary.validatePack({kind: 'spellingcoach-pack', v: list.media || records.some(r=>r.image || r.id || r.promptType || r.spelling) ? 2 : 1, ...(list.media ? {media:list.media} : {}),
  id: Dictation.canonicalPackId(list.packId) || list.id, version: list.packVersion || 1, name: list.name, words: records});
}

async function saveVocabulary(list, records, metadata, commit, localOnly=false) {
 const owner=state;
 const writtenRevision=await saveLocal({list,records,metadata,commit});
 if(state!==owner || !owner.lists.includes(list))throw Error('This workspace changed. Sign in again to continue.');
 if(entryPage!=='student')renderSetup();
 if(!localOnly && entryPage!=='student')await saveTeacherChanges(list);
 if (state !== owner) throw Error('This workspace changed. Sign in again to continue.');
 return writtenRevision;
}


async function importPack(pack, origin, creation) {
 const owner = state,token=ai.token,root=ai.root;
 const selectOnImport=!restoringTeacherSets;
 let list = findPackList(pack.id, origin);
 const fresh = !list;let creating=fresh && !!creation;
 if(creating && ai.role==='teacher' && token)creating=await checkNewImport(pack,owner,root,token);
 const before = list && structuredClone({progress: state.progress[list.id], learning: state.learning[list.id],
  familiar: state.familiar[list.id], selection: state.settings.selected[list.id]});
 const previousListId = listId;
 const words = pack.words.map(row => row.word);
 if (fresh) {
  list = {id: newListId(), name: pack.name, words, defs: dictionary(), updatedAt: now()};
 } else {
  const current = outputPack(list, await loadVocabulary(list));
  if (state !== owner) throw Error('The workspace changed. Import cancelled.');
  const plan = Vocabulary.planPackUpdate(current, pack);
  if (plan.action === 'older' || plan.action === 'unchanged') {
   if (origin && !list.sharedOrigin) { list.sharedOrigin = origin; save(); }
   if(selectOnImport)listId = list.id; if(entryPage!=='student')renderSetup(); return creation?{message:'This pack is already up to date.',created:false,localId:list.id}:'This pack is already up to date.';
  }
  for (const key of [...plan.changedWords, ...plan.removedWords]) {
   const data = state.learning[list.id]?.[key];
   if (data) delete data.vocabulary;
   if (state.familiar[list.id]) state.familiar[list.id] = state.familiar[list.id].filter(word => word !== key);
  }
  const oldWords = new Map(list.words.map(word => [wordKey(word), word]));
  const oldProgress = state.progress[list.id]?.words;
  const chosen = new Set((state.settings.selected[list.id] || list.words).map(wordKey));
  for (const word of words) {
   const previous = oldWords.get(wordKey(word));
   if (oldProgress && previous && previous !== word && oldProgress[previous]) oldProgress[word] = oldProgress[previous];
  }
  state.settings.selected[list.id] = words.filter(word => !oldWords.has(wordKey(word)) || chosen.has(wordKey(word)));
 }
 if (fresh) {
  state.lists.push(list);
  state.settings.selected[list.id] = words.slice();
 }
 if(selectOnImport)listId = list.id;
 try {
  if(creating && !rememberPlacement(list,creation.folderId))throw Error('The folder destination could not be saved.');
  await saveVocabulary(list, pack.words, {name: pack.name, words, packId: pack.id, packVersion: pack.version, media:pack.media, ...(origin ? {sharedOrigin: origin} : {})});
 } catch (error) {
  if (state !== owner) throw error;
  if (fresh) {
   if(creation && list.vocabKey){if(list.remoteConflict && state.library)state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>p.localId!==list.id);save();throw error;}
   state.lists = state.lists.filter(row => row !== list); delete state.settings.selected[list.id];
   if(state.library)state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>p.localId!==list.id);
  }
  else for (const [target, key] of [[state.progress, 'progress'], [state.learning, 'learning'], [state.familiar, 'familiar'], [state.settings.selected, 'selection']]) {
   if (before[key] === undefined) delete target[list.id];
   else target[list.id] = before[key];
  }
  if(selectOnImport)listId = previousListId;
  throw error;
 }
 if(creating && ai.role==='teacher' && token && !list.lastSaveCreated){creating=false;state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>p.localId!==list.id);save();}
 const message='Imported “'+pack.name+'”.';return creation?{message,created:creating,localId:list.id}:message;
}


function initCoach() {
 for(const id of ['learning-autoplay','study-autoplay'])$(id).onclick=toggleVocabularyAutoplay;

 $('practice-complete-done').onclick = backToSetup;
 $('report-exit').onclick = () => {
  if (learningEntry()?.session.status === 'unfinished' && !confirm('Leave this unfinished test? Its answers will remain locked and the test cannot be resumed.')) return;
  backToSetup();
 };
 $('report-resume').onclick = () => {
  const entry = learningEntry(); if (!entry) return;
  Learning.resume(entry.session); entry.recorded = false; save(); renderLearning(true);
 };
 $('review-due').onclick = beginDueReview;
 $('learning-pause').onclick = pauseLearning;
 $('learning-end').onclick = endLearning;
 $('learning-audio').onclick = () => playQuestion(false, false);
 $('learning-slow').onclick = () => playQuestion(false, true);
 $('learning-input').oninput = () => $('learning-input').setCustomValidity('');
 $('learning-answer').onsubmit = event => {
  event.preventDefault();
  const chosen = $('learning-choices').querySelector('input:checked');
  submitLearning(chosen ? chosen.value : $('learning-input').value);
 };
 $('learning-skip').onclick = () => {
  const entry = learningEntry();
  if (!entry || $('learning-skip').disabled) return;
  if (Learning.skip(entry.session)) { save(); renderLearning(entry.session.type === 'test'); }
 };
 $('learning-hint').onclick = () => {
  const entry = learningEntry(); if (!entry) return;
  const hint = Learning.hint(entry.session);
  if (!hint) return;
  lastHint = hint; save();
  $('learning-hint-text').textContent = lastHint?.text || '';
  $('learning-hint-text').hidden = !lastHint;
  if (entry.session.revealed) $('learning-hint').hidden = true;
  if (!$('learning-typed').hidden) $('learning-input').focus();
 };
 $('learning-next').onclick = advanceLearning;
 $('study-exit').onclick = backToSetup;
 for (const id of ['study-reverse', 'study-unfamiliar']) $(id).onchange = () => {
  studyState.index = 0; studyState.revealed = false; renderStudy();
 };
 $('study-show-all').onclick = () => {
  $('study-unfamiliar').checked = false;
  $('study-unfamiliar').onchange();
  if (!$('study-reveal').disabled) $('study-reveal').focus();
 };
 $('study-listen').onclick = () => {
  const card = studyCards()[studyState.index];
  if (card) playStudyRecordings(card);
 };
 $('study-reveal').onclick = () => { studyState.revealed = !studyState.revealed; renderStudy(); };
 for (const [id, delta] of [['study-prev', -1], ['study-next', 1]]) $(id).onclick = () => {
  studyState.index += delta; studyState.revealed = false; renderStudy();
 };
 $('study-familiar').onclick = () => {
  const card = studyCards()[studyState.index], list = studyState.list.id;
  if (!card) return;
  const key = wordKey(card.word), previous = state.familiar[list] || [];
  state.familiar[list] = previous.includes(key) ? previous.filter(word => word !== key) : previous.concat(key);
  studyState.revealed = false; save(); renderStudy();
  if (!$('study-show-all').hidden) $('study-show-all').focus();
 };
 $('study-shuffle').onclick = () => openShuffle('study');

 $('study-shuffle-undo').onclick = () => undoWordShuffle('study');

}

let shuffleUndo = null;
function canUndoShuffle(mode) {
 const study = mode === 'study', snapshot = study ? studyState?.shuffleUndo : shuffleUndo;
 const list = study ? studyState?.list : selectedList(), values = study ? studyState?.rows : list?.words;
 return !!snapshot && snapshot.workspace === state && snapshot.list === list && (study ? snapshot.study === studyState : list.packVersion === snapshot.version) &&
  values?.length === snapshot.after.length && values.every((value,index) => value === snapshot.after[index]);
}


async function openShuffle(mode) {
 const workspace = state, study = mode === 'study', list = study ? studyState?.list : selectedList();
 const values = study ? studyState?.rows : list?.words;
 if (!list || !values || values.length < 2) return;
 try {
  if (!study && list.remoteConflict) throw Error('Reload saved sets before changing this set’s order.');
  const ordered = shuffledCopy(values);
  if (ordered.every((value,index) => value === values[index])) {
   if (study) $('study-shuffle-status').textContent = 'Shuffled. The order happened to stay the same.';
   else status('Shuffled. The order happened to stay the same.');
   return;
  }
  const snapshot = {workspace,list,before:values.slice(),after:ordered,receipt:list.orderReceipt,version:(list.packVersion || 1)+1};
  if (study) {
   snapshot.study = studyState; studyState.shuffleUndo = snapshot;
   studyState.rows = ordered; studyState.index = 0; studyState.revealed = false;
   delete state.studyReceipt; save(); renderStudy();
   $('study-shuffle-status').textContent = 'Cards shuffled.';
  } else {
   shuffleUndo = snapshot;
   await saveWordOrder(list,ordered);
   if (workspace === state && selectedList() === list) status('Word order shuffled.');
  }
 } catch (error) {
  if (workspace !== state) return;
  if (study) $('study-shuffle-status').textContent = error.message; else status(error.message);
 }
}

async function undoWordShuffle(mode) {
 if (!canUndoShuffle(mode)) return;
 const workspace = state, study = mode === 'study', snapshot = study ? studyState.shuffleUndo : shuffleUndo;
 try {
  if (study) {
   studyState.rows = snapshot.before; studyState.index = 0; studyState.revealed = false;
   delete studyState.shuffleUndo; save(); renderStudy(); $('study-shuffle').focus();
   $('study-shuffle-status').textContent = 'Previous card order restored.';
  } else {
   if (snapshot.list.remoteConflict) throw Error('Reload saved sets before changing this set’s order.');
   shuffleUndo = null;
   const saved = saveWordOrder(snapshot.list,snapshot.before,snapshot.receipt);
   $('shuffle-words').focus();
   await saved;
   if (workspace === state && selectedList() === snapshot.list) status('Previous word order restored.');
  }
 } catch (error) { if (workspace === state) status(error.message); }
}

function recordLegacySpelling(listId, word, correct) {
 const key = wordKey(word);
 if (!state.learning[listId]) state.learning[listId] = dictionary();
 const progress = state.learning[listId];
 if (!Object.prototype.hasOwnProperty.call(progress, key)) progress[key] = {};
 const wordProgress = progress[key];
 const stats = wordProgress.spelling || {attempts: 0, correct: 0, streak: 0, misses: 0, mastered: false, lastAt: 0, interval: 0, nextReview: 0};
 stats.attempts++;
 stats.correct += Number(correct);
 stats.streak = correct ? stats.streak + 1 : 0;
 stats.misses += Number(!correct);
 stats.lastAt = Date.now();
 const intervals = [1, 3, 7, 14, 30];
 if(!correct && (stats.mastered || stats.needsReview)){stats.mastered=false;stats.needsReview=true;stats.nextReview=stats.lastAt;}
 if (correct && (!stats.mastered && stats.streak >= 2 || stats.mastered && stats.nextReview <= stats.lastAt)) {
  const previous = intervals.indexOf(stats.interval);
  stats.interval = stats.needsReview ? intervals[0] : intervals[Math.max(0, Math.min(intervals.length - 1, previous + 1))];
  stats.nextReview = stats.lastAt + stats.interval * 86400000;
  stats.mastered = true;
  stats.needsReview = false;
 }
 wordProgress.spelling = stats;
}
