function removeVocabulary(list) {
 if (list.vocabKey) getStore(list.vocabBackend).then(store => store.remove(recordKey(list))).catch(() => {});
}

function queueVocabulary() {
 const list = selectedList();
 const key = list ? recordKey(list) + ':' + list.updatedAt + ':' + list.words.join('\n') : '';
 if (vocabCache.key === key) return;
 const pending = {key, records: null};
 vocabCache = pending;
 updateCoachSetup();
 loadVocabulary(list).catch(error => {
  status('Vocabulary could not load. ' + error.message);
  return list ? list.words.map(word => ({word, vocabulary: null})) : [];
 }).then(records => {
  if (vocabCache !== pending) return;
  pending.records = records;
  updateCoachSetup();
 });
}

function selectedRecords() {
 const records = new Map((vocabCache.records || []).map(row => [row.word, row]));
 return selectedWords().map(word => records.get(word) || {word, vocabulary: null});
}

function updateCoachSetup() {
 const list = selectedList(), options = coachOptions(), records = selectedRecords();
 updateTeacherSelection(list, vocabCache.records);
 const study = options.mode === 'study', test = !study && options.type === 'test';
 const available = records.filter(row => row.vocabulary && (!test || row.vocabulary.status === 'approved')).length;
 $('open-vocabulary').disabled = !list;
 $('open-report').disabled = !list;
 $('type-setting').hidden = study;
 $('difficulty-setting').hidden = true;
 $('test-settings').hidden = !test;
 $('per-word-setting').hidden = options.mode === 'spelling';
 $('test-choices-setting').hidden = options.mode === 'spelling';
 $('start-session').disabled = !records.length || (study || options.mode === 'vocabulary') && !available || options.mode === 'mixed' && !!list?.vocabKey && !vocabCache.records;
 $('start-session').textContent = study ? 'Open flashcards' : test ? 'Begin test' : 'Begin practice';
 $('mode-help').textContent = !records.length || options.mode === 'spelling' ? '' :
  (available === 0 ? (test ? 'Approve vocabulary content before using it in a test.' : 'Import a vocabulary pack or add definitions in Vocabulary content.') :
   available < records.length ? (records.length - available) + (options.mode === 'mixed' ? ' selected words will be used for spelling only.' : ' selected words have no usable vocabulary content.') : '');
 if (test) {
  const plan = Learning.createSession(records, options);
  const count = plan.questions.length;
  const min = Math.ceil(count / 4), max = Math.ceil(count / 2);
  $('test-preview').textContent = count + ' questions' + (count ? ' · About ' + min + '–' + max + ' min' : '');
 }
}

async function beginCoach() {
 settingsChanged();
 const options = coachOptions(), list = selectedList(), records = selectedRecords();
 if (!list || !records.length) return;
 const parked = await parkedActivity(list.id, options.type);
 if (selectedList() !== list || state.session || state.learningSession) return;
 if (parked) {
  try { await resumeParkedActivity(list, parked); } catch (error) { status(error.message); }
  return;
 }
 if (options.mode === 'study') {
  beginStudy(list, records);
  return;
 }
 if (options.mode === 'spelling' && options.type === 'practice') {
  await start(records.map(row => row.word), list);
  return;
 }
 const preview = Learning.createSession(records, options, learningProgress(list));
 if (options.type === 'test' && !speech) {
  const prompts = preview.questions.filter(question => question.type === 'dictation');
  const recordings = await Promise.all(prompts.map(question =>
   readRecording(list.id, question.word, preview.records[question.recordIndex]?.vocabulary)));
  if (recordings.some(recording => !recording)) {
   status('Add a recording for each dictation word or enable browser speech before starting the test.');
   return;
  }
 }
 try {
  const receiptFile = $('test-order').files[0];
  if (options.type === 'test' && receiptFile) {
   options.receipt = await readImport(receiptFile);
   options.order = orderFromReceipt(options.receipt, preview.questions.length);
  }
  if (selectedList() !== list || state.session || state.learningSession) return;
  if (options.mode === 'mixed' && records.some(row => !row.vocabulary || options.type === 'test' && row.vocabulary.status !== 'approved') &&
      !confirm('Some selected words only have spelling content. Include them for spelling only?')) return;
  beginLearning(list, records, options);
 } catch (error) { status(error.message); }
}

function previewPack(pack) {
 pendingPackCreation=typeof libraryEnabled==='function' && libraryEnabled()?{folderId:libraryDestination()}:null;
 pendingPack = Vocabulary.validatePack(pack);
 $('pack-preview-text').textContent = pendingPack.name + ' · ' + pendingPack.words.length + ' words · Version ' + pendingPack.version +
  ' · ' + pendingPack.words.filter(row => row.vocabulary?.status === 'approved').length + ' approved definitions'+(pendingPackCreation?' · New set folder: '+libraryDestinationText(pendingPackCreation.folderId)+' (existing sets keep their location)':'');
 $('pack-preview-status').textContent = '';
 $('pack-preview').showModal();
}

async function exportFullBackup() {
 const owner = state, token = ai.token, snapshot = structuredClone(state), historyStore = getStore('indexedDB');
 const packs = [];
 for (const list of snapshot.lists) {
  if (state !== owner || ai.token !== token) return;
  packs.push({listId: list.id, records: await loadVocabulary(list)});
 }
 const archived = await historyStore.then(async store => {
  const entries = await Promise.all(snapshot.learningHistory.filter(row => row.report.status === 'finished')
   .map(row => store.get('history:' + row.listId + ':' + row.id)));
  return entries.filter(Boolean);
 }).catch(() => []);
 if (state !== owner || ai.token !== token) return;
 delete snapshot.learningCheckpoint;
 if(typeof libraryForBackup==='function')snapshot.library=libraryForBackup(snapshot.library,snapshot.lists);
 const backup = {kind: 'spellingcoach-backup', v: 1, state: snapshot, packs, questionHistory: archived,
  theme: themePreference.value};
 if (new Blob([JSON.stringify(backup)]).size > MAX_IMPORT) throw Error('The backup is too large. Export individual vocabulary packs first.');
 if (await exportBackupImages(backup)) return;
 download('WordLab full backup.json', JSON.stringify(backup), 'application/json');
}

function backupNotice(backup,full){
 const extra=new Set();
 function check(value,keys){
  for(const key of Object.keys(value||{}))if(!keys.includes(key))extra.add(key);
 }
 const source=full?backup.state:backup;
 if(full){
  check(backup,['kind','v','state','packs','questionHistory','theme','mediaArchive']);
  check(source,[...Object.keys(blank()),'learningCheckpoint']);
  check(source.settings,Object.keys(blank().settings));
  for(const item of backup.packs)check(item,['listId','records']);
 }else check(source,['v','lists']);
 for(const list of source.lists){
  check(list,full?['id','name','words','defs','updatedAt','audioStatus',...Object.keys(listMetadata(list))]:['id','name','words','defs','updatedAt']);
 }
 return extra.size?'Unrecognized fields will be skipped ('+[...extra].slice(0,8).join(', ')+'). Keep the original file. ':'';
}

async function restoreFullBackup(backup) {
 const old = state, token = ai.token;
 if(typeof selectBackupMedia==='function')selectBackupMedia(backup);
 if (backup.v !== 1 || backup.state?.v !== 2 || !Array.isArray(backup.state.lists) || !Array.isArray(backup.packs)) {
  throw Error('This full backup format is unsupported.');
 }
 if (!backup.state.lists.every(listOK) || new Set(backup.state.lists.map(list => list.id)).size !== backup.state.lists.length) {
  throw Error('Backup contains invalid or duplicate word lists.');
 }
 const source={...backup.state};if(typeof libraryForBackup==='function')source.library=libraryForBackup(backup.state.library,backup.state.lists);
 const restored = clean(source);
 delete restored.learningCheckpoint;
 if (backup.state.session && !restored.session || backup.state.learningSession && !restored.learningSession) {
  throw Error('Backup contains an invalid session.');
 }
 const staged = new Map();
 for (const item of backup.packs) {
  const list = restored.lists.find(row => row.id === item?.listId);
  if (!list || staged.has(list.id)) throw Error('Backup links vocabulary to an unknown or duplicate list.');
  const pack = outputPack(list, item.records);
  if (pack.words.length !== list.words.length || pack.words.some((row, index) => wordKey(row.word) !== wordKey(list.words[index]))) {
   throw Error('A backup vocabulary pack does not match its list.');
  }
  staged.set(list.id, pack.words);
 }
 for (const list of restored.lists) {
  if (list.vocabKey && !staged.has(list.id)) throw Error('Backup is missing vocabulary for “' + list.name + '”.');
  delete list.vocabKey;
  delete list.vocabBackend;
 }
 if (!confirm(backupNotice(backup,true)+'Replace all lists, settings, and progress in this browser with this full backup?')) return 'Restore cancelled.';
 const store = staged.size ? await getStore() : null;
 const mediaStage=typeof prepareBackupMedia==='function'?await prepareBackupMedia(backup,restored):null;
 const stagedKeys = [];
 try {
  for (const list of restored.lists) if (staged.has(list.id)) {
   if (state !== old || ai.token !== token) throw Error('The workspace changed. Restore cancelled.');
   list.vocabKey = 'list:' + list.id + ':' + newListId();
   list.vocabBackend = store.kind;
   stagedKeys.push(list.vocabKey);
   await store.put(list.vocabKey, staged.get(list.id));
  }
  if (state !== old || ai.token !== token) throw Error('The workspace changed. Restore cancelled.');
  state = restored;
  if (!save()) throw Error('Browser storage could not restore the backup.');
 } catch (error) {
  if(mediaStage)await mediaStage.rollback();
  if (ai.token === token && state === restored) state = old;
  if (store) for (const key of stagedKeys) await store.remove(key).catch(() => {});
  throw error;
 }
 if (Array.isArray(backup.questionHistory)) {
  await getStore('indexedDB').then(async historyStore => {
   for (const entry of backup.questionHistory.slice(-100)) {
    if (state !== restored || ai.token !== token) return;
    if (restored.lists.some(list => list.id === entry?.listId) && Number.isSafeInteger(entry.sessionId) &&
        Array.isArray(entry.questions) && entry.questions.length <= 3200) {
     await historyStore.put('history:' + entry.listId + ':' + entry.sessionId, entry);
    }
   }
  }).catch(() => {});
 }
 if (state !== restored || ai.token !== token) return 'Restore stopped because the workspace changed.';
 for (const list of old.lists) removeVocabulary(list);
 if(typeof resetLibraryRuntime==='function')resetLibraryRuntime();
 themePreference.set(backup.theme);
 renderTheme();
 listId = (state.session || state.learningSession || {}).listId || state.lists[0]?.id || '';
 vocabCache = {key: null, records: null};
 renderSetup();
 show(state.session || state.learningSession ? 'resume-screen' : 'setup-screen');
 return 'Full backup restored.'+(mediaStage?.message || '');
}
let editorRecords = [];
let editorList = null;
let editorPage = 0;
let editorInline = false;
let editorCard = false;
let editorWorkspace = null;
let editorToken = '';
let vocabularyEditorRequest = 0;
let editorRevision = null;
let editorSaving = false;
let editorSelection = {word: '', search: '', filter: '', values: []};
const editorPageSize = 30;
const fields = {
 definition: 'vocab-definition', examples: 'vocab-examples', meaningDistractors: 'vocab-distractors',
 acceptedSpellings: 'vocab-variants', partOfSpeech: 'vocab-pos', readingLevel: 'vocab-grade'
};
const lines = value => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const editorStatusText = message => { $('vocab-status').textContent = message; };
const editableVocabularyFields = [...Object.values(fields), 'vocab-cloze', 'vocab-explanations'];
const vocabularyFieldValues = () => editableVocabularyFields.map(id => $(id).value);
const isVocabularyDraft = row => row.vocabulary && row.vocabulary.status !== 'approved';

function nextVocabularyDraft(rows, index) {
 return rows.slice(index + 1).find(isVocabularyDraft) || rows.slice(0, index).find(isVocabularyDraft);
}

function canLeaveVocabularyEditor() {
 if (editorSaving) {
  editorStatusText('Wait for the vocabulary save to finish.');
  return false;
 }
 if (!editorInline && !$('vocab-dialog').open) return true;
 return !editorSelection.values.some((value,index) => value !== $(editableVocabularyFields[index]).value) ||
  confirm('Discard unsaved changes to “' + editorSelection.word + '”?');
}

function filteredEditorRecords() {
 const search = wordKey($('vocab-search').value), filter = $('vocab-filter').value;
 return editorRecords.filter(row => wordKey(row.word).includes(search) &&
  (!filter || (filter === 'draft' ? isVocabularyDraft(row) :
   (row.vocabulary?.status || 'missing') === filter)));
}

function renderVocabularyEditor(preferred) {
 const chosen = preferred || $('vocab-word').value;
 const filtered = filteredEditorRecords();
 const lastPage = Math.max(0, Math.ceil(filtered.length / editorPageSize) - 1);
 editorPage = Math.min(editorPage, lastPage);
 const index = filtered.findIndex(row => row.word === preferred);
 if (index >= 0) editorPage = Math.floor(index / editorPageSize);
 const page = filtered.slice(editorPage * editorPageSize, (editorPage + 1) * editorPageSize);
 const approved = editorRecords.filter(row => row.vocabulary?.status === 'approved').length;
 $('vocab-count').textContent = approved + ' approved · ' +
  (editorRecords.filter(row => row.vocabulary).length - approved) + ' need review · ' +
  editorRecords.filter(row => !row.vocabulary).length + ' missing';
 $('vocab-page').textContent = 'Page ' + (editorPage + 1) + ' of ' + (lastPage + 1);
 $('vocab-pagination').hidden = lastPage === 0;
 $('vocab-prev').disabled = !editorPage;
 $('vocab-next').disabled = editorPage >= lastPage;
 const select = $('vocab-word');
 select.replaceChildren();
 for (const row of page) {
  const status = row.vocabulary?.status === 'approved' ? 'Approved' : row.vocabulary ? 'Review' : 'Missing';
  select.add(new Option(row.word + ' · ' + status, row.word));
 }
 select.disabled = !page.length;
 if (!page.length) select.add(new Option('No matching words', ''));
 select.value = page.some(row => row.word === chosen) ? chosen : page[0]?.word || '';
 $('vocab-undo').disabled = !undoVocabulary;
 $('vocab-bulk').disabled = !editorRecords.some(isVocabularyDraft);
 renderEditFields(filtered);
}

function displayVocabularyEditor(editing) {
 const toggle = $('vocab-edit-toggle');
 toggle.textContent = editing ? 'Preview wording' : 'Edit wording';
 toggle.setAttribute('aria-expanded', String(editing));
 $('vocab-edit-fields').hidden = !editing;
 $('vocab-save-draft').hidden = !editing;
 $('vocab-review-content').hidden = editing;
 if (editing) return;
 $('vocab-review-definition').textContent = $('vocab-definition').value;
 if(typeof renderEditorImage==='function')renderEditorImage(editorRecords.find(row=>row.word===$('vocab-word').value),editorList);
 for (const [target, source] of [['vocab-review-examples', 'vocab-examples'], ['vocab-review-cloze', 'vocab-cloze']]) {
  const container = $(target), sentences = lines($(source).value);
  container.hidden = !sentences.length;
  container.replaceChildren();
  for (const sentence of sentences) {
   const paragraph = document.createElement('p');
   paragraph.textContent = sentence;
   container.append(paragraph);
  }
 }
}

function renderEditFields(filtered = filteredEditorRecords()) {
 const word = $('vocab-word').value, index = filtered.findIndex(row => row.word === word);
 const row = filtered[index];
 editorSelection = {word, search: $('vocab-search').value, filter: $('vocab-filter').value, values: []};
 $('vocab-word-prev').disabled = index < 1;
 $('vocab-word-next').disabled = index < 0 || index + 1 >= filtered.length;
 $('vocab-form').hidden = !row;
 const v = row?.vocabulary;
 $('vocab-edit-toggle').hidden = !v;
 if (!row) { $('vocab-review-content').hidden = true; return; }
 prefillTroySentence(row);
 for (const [key, id] of Object.entries(fields)) {
  const value = v?.[key];
  $(id).value = Array.isArray(value) ? value.join('\n') : value || (key === 'readingLevel' ? '5' : '');
 }
 $('vocab-cloze').value = (v?.clozeQuestions || []).map(question => question.sentence).join('\n');
 $('vocab-explanations').value = (v?.clozeQuestions || []).map(question => question.explanation).join('\n');
 editorSelection.values = vocabularyFieldValues();
 displayVocabularyEditor(!v);
 $('vocab-approve').textContent = v?.status === 'approved' ? 'Save changes' :
  !editorCard && nextVocabularyDraft(filtered, index) ? 'Approve & next' : 'Save and approve';
 $('vocab-regenerate').disabled = !v || ai.role !== 'teacher';
 renderRecordingControls();
}

async function changeVocabulary(next, preferred, submittedValues) {
 if (editorSaving) throw Error('A vocabulary save is already in progress. Wait for it to finish before saving again.');
 const owner = state, token = ai.token, request = vocabularyEditorRequest;
 const list = editorList, before = editorRecords;
 const current = () => state === owner && ai.token === token && editorWorkspace === owner && editorToken === token && editorList === list && selectedList() === list && vocabularyEditorRequest === request;
 if (!list || !current()) throw Error('This workspace changed. Sign in again to continue.');
 const revision = editorRevision, selection = editorSelection;
 if (!sameVocabularyRevision(list,revision)) throw Error(VOCABULARY_CHANGED);
 editorSaving = true;
 try {
  const invalidated = new Set();
  const oldRows = new Map(before.map(row => [wordKey(row.word), row.vocabulary]));
  for (const row of next) {
   const key = wordKey(row.word), previous = oldRows.get(key);
   if (previous && (previous.senseId !== row.vocabulary?.senseId || previous.definition !== row.vocabulary.definition ||
       previous.partOfSpeech !== row.vocabulary.partOfSpeech)) {
    invalidated.add(key);
   }
  }
  const writtenRevision = await saveVocabulary(list, next, {packVersion: (list.packVersion || 0) + 1}, () => {
   if (!current()) throw Error('This workspace changed. Sign in again to continue.');
   if (!invalidated.size) return;
   const oldLearning = owner.learning[list.id], oldFamiliar = owner.familiar[list.id];
   const learning = oldLearning && structuredClone(oldLearning);
   const familiar = oldFamiliar && oldFamiliar.filter(key => !invalidated.has(key));
   for (const key of invalidated) if (learning?.[key]) delete learning[key].vocabulary;
   if (oldLearning) owner.learning[list.id] = learning;
   if (oldFamiliar) owner.familiar[list.id] = familiar;
   return () => {
    if (oldLearning) owner.learning[list.id] = oldLearning;
    if (oldFamiliar) owner.familiar[list.id] = oldFamiliar;
   };
  });
  if (!current()) return;
  if (!sameVocabularyRevision(list,writtenRevision)) throw Error(VOCABULARY_CHANGED);
  editorRevision = writtenRevision;
  editorRecords = next;
  undoVocabulary = before;
  const {word, values} = editorSelection;
  const baseline = (selection === editorSelection && submittedValues) || values;
  const unsaved = vocabularyFieldValues().map((value,index) => baseline.length && value !== baseline[index] ? value : undefined);
  const hasUnsaved = unsaved.some(value => value !== undefined), editing = !$('vocab-edit-fields').hidden;
  if (hasUnsaved) {
   // Keep the edited word in view if saving changed its filter status.
   if (!filteredEditorRecords().some(row => row.word === word)) $('vocab-filter').value = '';
   preferred = word;
  } else if (selection !== editorSelection) preferred = word;
  renderVocabularyEditor(preferred);
  if (hasUnsaved) {
   unsaved.forEach((value,index) => { if (value !== undefined) $(editableVocabularyFields[index]).value = value; });
   displayVocabularyEditor(editing);
  }
  if (editorInline && typeof refreshSetWorkspace === 'function') await refreshSetWorkspace();
  return current();
 } finally {
  editorSaving = false;
 }
}

async function closeVocabularyEditor(discardConfirmed = false) {
 if ((editorSaving || editorInline && !discardConfirmed) && !canLeaveVocabularyEditor()) return false;
 // Cancel an open that is still loading before its panel mounts.
 const request = ++vocabularyEditorRequest;
 if (!editorInline) return false;
 const owner = editorWorkspace, token = editorToken, list = editorList;
 editorInline = false;
 stopRecording();
 $('workspace-review').hidden = true;
 $('vocab-dialog').append($('vocab-editor-panel'));
 $('vocab-close').textContent = 'Close';
 if (state === owner && ai.token === token && selectedList() === list && typeof refreshSetWorkspace === 'function') await refreshSetWorkspace();
 if (vocabularyEditorRequest === request && state === owner && ai.token === token && selectedList() === list && !$('prepare-share-screen').hidden) ($('workspace-edit-vocabulary').disabled ? $('workspace-title') : $('workspace-edit-vocabulary')).focus();
 return true;
}

async function openVocabularyEditor(filter = '', inline = false, preferred = '') {
 const list = selectedList();
 if (!list || !canLeaveVocabularyEditor()) return;
 const selection = editorSelection, values = vocabularyFieldValues();
 const owner = state, token = ai.token, revision = vocabularyRevision(list), request = ++vocabularyEditorRequest;
 const current = () => state === owner && ai.token === token && selectedList() === list && sameVocabularyRevision(list,revision) && vocabularyEditorRequest === request;
 try {
  const records = await loadVocabulary(list);
  if (!current()) return;
  const changed = selection !== editorSelection || values.some((value,index) => value !== $(editableVocabularyFields[index]).value);
  if ((editorSaving || changed) && !canLeaveVocabularyEditor()) return;
  editorRecords = records;
  editorRevision = revision;
  editorList = list; editorPage = 0; undoVocabulary = null;
  editorInline = inline; editorWorkspace = owner; editorToken = token;
  editorCard = inline && !!preferred;
  const dialog = $('vocab-dialog'), panel = $('vocab-editor-panel');
  panel.dataset.card = String(editorCard);
  if (inline) {
   if (dialog.open) dialog.close();
   $('workspace-review').append(panel);
   $('workspace-review').hidden = false;
  } else {
   $('workspace-review').hidden = true;
   dialog.append(panel);
  }
  $('vocab-close').textContent = inline ? 'Finish reviewing' : 'Close';
  $('vocab-search').value = ''; $('vocab-filter').value = filter;
  $('vocab-filters').open = !!filter;
  $('vocab-advanced').open = false;
  $('vocab-audio').open = false;
  editorStatusText('');
  renderVocabularyEditor(preferred);
  if (!inline) dialog.showModal();
  return true;
 } catch (error) { if (current()) status(error.message); }
}

async function saveWordOrder(list, words, receipt) {
 const selection = state.settings.selected[list.id];
 list.words = words;
 if (Array.isArray(selection)) state.settings.selected[list.id] = words.filter(word => selection.includes(word));
 if (receipt) list.orderReceipt = receipt; else delete list.orderReceipt;
 list.packVersion = (list.packVersion || 1)+1;
 list.audioStatus = null; list.updatedAt = now(); save(); renderSetup();
 await autosaveTeacherSet(list);
}
async function saveTeacherChanges(list) {
 if(ai.role==='teacher' && ai.token && !restoringTeacherSets)await autosaveTeacherSet(list);
}
async function checkNewImport(pack, owner, root, token) {
 let creating=true;
 if(creating && ai.role==='teacher' && token){
  try{await service('/teacher/sets/'+encodeURIComponent(Dictation.canonicalPackId(pack.id)),{root,token});creating=false;}catch(error){if(error.status!==404)throw error;}
  if(state!==owner || ai.token!==token || ai.root!==root)throw Error('The workspace changed. Import cancelled.');
 }
 return creating;
}

function initEditor() {
 for (const id of ['learning-mode', 'learning-difficulty', 'learning-type', 'test-per-word', 'test-choices', 'test-audio-replay']) {
  $(id).addEventListener('change', updateCoachSetup);
 }
 $('open-vocabulary').onclick = () => openVocabularyEditor();
 $('open-report').onclick = () => showReport();
 $('shuffle-undo').onclick = () => undoWordShuffle('list');
 $('vocab-close').onclick = () => {
  if (editorInline) return closeVocabularyEditor();
  if (canLeaveVocabularyEditor()) $('vocab-dialog').close();
 };
 $('vocab-dialog').addEventListener('cancel', event => { if (!canLeaveVocabularyEditor()) event.preventDefault(); });
 for (const key of ['search', 'filter']) $('vocab-' + key).oninput = () => {
  if (!canLeaveVocabularyEditor()) { $('vocab-' + key).value = editorSelection[key]; return; }
  editorPage = 0; editorStatusText(''); renderVocabularyEditor();
 };
 for (const [direction, delta] of [['prev', -1], ['next', 1]]) {
  $('vocab-' + direction).onclick = () => {
   if (!canLeaveVocabularyEditor()) return;
   editorPage += delta; editorStatusText(''); renderVocabularyEditor();
  };
  $('vocab-word-' + direction).onclick = () => {
   const filtered = filteredEditorRecords(), index = filtered.findIndex(row => row.word === editorSelection.word);
   const next = filtered[index + delta];
   if (index < 0 || !next || !canLeaveVocabularyEditor()) return;
   editorStatusText(''); renderVocabularyEditor(next.word);
  };
 }
 $('vocab-word').onchange = () => {
  if (!canLeaveVocabularyEditor()) { $('vocab-word').value = editorSelection.word; return; }
  editorStatusText(''); renderEditFields();
 };
 $('vocab-edit-toggle').onclick = () => {
  const editing = $('vocab-edit-fields').hidden;
  displayVocabularyEditor(editing);
  if (editing) $('vocab-definition').focus();
 };
 $('vocab-form').onsubmit = async event => {
  event.preventDefault();
  const word = $('vocab-word').value, before = editorRecords.find(row => row.word === word)?.vocabulary;
  const sentences = lines($('vocab-cloze').value), explanations = $('vocab-explanations').value.split(/\r?\n/);
  const submitter = event.submitter;
  if (submitter) submitter.disabled = true;
  try {
   const record = Vocabulary.validateRecord(word, {
    ...(before?.contentType ? {contentType:before.contentType} : {}),
    senseId: before?.senseId || newListId(),
    partOfSpeech: $('vocab-pos').value || 'unknown', definition: $('vocab-definition').value,
    readingLevel: Number($('vocab-grade').value), examples: lines($('vocab-examples').value),
    acceptedSpellings: lines($('vocab-variants').value), meaningDistractors: lines($('vocab-distractors').value),
    status: submitter?.id === 'vocab-approve' ? 'approved' : 'draft',
    clozeQuestions: sentences.map((sentence, index) => ({
     id: before?.clozeQuestions.find(question => question.sentence === sentence)?.id || newListId(),
     sentence, answer: word, explanation: explanations[index]?.trim() || 'The context gives clues to the word.'
    }))
   });
   let preferred = word;
   if (!editorCard && record.status === 'approved' && before?.status !== 'approved') {
    const queue = filteredEditorRecords(), index = queue.findIndex(row => row.word === word);
    preferred = nextVocabularyDraft(queue, index)?.word || word;
   }
   if (await changeVocabulary(editorRecords.map(row => row.word === word ? {...row, vocabulary: record} : row), preferred, vocabularyFieldValues())) {
    editorStatusText((record.status === 'approved' ? 'Approved ' : 'Saved ') + word + '.');
    if (editorCard && editorInline && !editorSelection.values.some((value,index) => value !== $(editableVocabularyFields[index]).value)) {
     await closeVocabularyEditor(true);
     $('workspace-status').textContent = 'Saved ' + word + '. Matching recordings prepare automatically.';
    }
    if ($('vocab-form').hidden) $('vocab-close').focus();
   }
  } catch (error) { editorStatusText(error.message); }
  finally { if (submitter) submitter.disabled = false; }
 };
 $('vocab-form').addEventListener('invalid', event => {
  if ($('vocab-edit-fields').hidden) displayVocabularyEditor(true);
  const section = event.target.closest('details');
  if (section) section.open = true;
 }, true);
 $('vocab-undo').onclick = async () => {
  if (!undoVocabulary) return;
  try { await changeVocabulary(undoVocabulary, $('vocab-word').value); editorStatusText('Restored the previous version.'); }
  catch (error) { editorStatusText(error.message); }
 };
 $('vocab-bulk').onclick = async () => {
  const count = editorRecords.filter(isVocabularyDraft).length;
  if (!count || !confirm('Approve all drafts in this set (' + count + '), including drafts you haven’t opened or reviewed? This uses the saved wording.')) return;
  try {
   const next = editorRecords.map(row => isVocabularyDraft(row) ?
    {...row, vocabulary: Vocabulary.validateRecord(row.word, {...row.vocabulary, status: 'approved'})} : row);
   await changeVocabulary(next, $('vocab-word').value); editorStatusText('Drafts approved.');
  } catch (error) { editorStatusText(error.message); }
 };
 $('vocab-export').onclick = () => {
  try { if(typeof openSetExport==='function'){openSetExport();return;}
   download('WordLab vocabulary.json', JSON.stringify(outputPack(editorList, editorRecords), null, 2), 'application/json'); }
  catch (error) { editorStatusText(error.message); }
 };
 $('pack-decline').onclick = () => $('pack-preview').close();
 $('pack-accept').onclick = async () => {
  const owner=state,token=ai.token,creation=pendingPackCreation,pack=pendingPack;
  $('pack-accept').disabled = true;
  try {
   const result=await importPack(pack,undefined,creation);if(state!==owner || ai.token!==token)return;$('pack-preview').close();status(typeof result==='string'?result:result.message);
   const list=typeof result==='object' && result.created?state.lists.find(l=>l.id===result.localId):null;
   if(list)await placeCreatedSets([list],creation.folderId);
  }catch(error){if(state===owner && ai.token===token)$('pack-preview-status').textContent=error.message;}
  finally{if(state===owner && ai.token===token)$('pack-accept').disabled=false;}
 };
 $('export-json').onclick = () => exportFullBackup().catch(error => { $('backup-status').textContent = error.message; });
 $('import-json').onclick = () => $('json-file').click();
 $('json-file').onchange = async event => {
  const owner = state, token = ai.token;
  const file = event.target.files[0]; event.target.value = '';
  if (!file) return;
  try {
   const signature=new Uint8Array(await file.slice(0,4).arrayBuffer());
   const data = /\.zip$/i.test(file.name) || signature[0]===80 && signature[1]===75 ? await readMediaArchive(file,true) : await readImport(file);
   if (state !== owner || ai.token !== token) return;
   if (data.kind === 'spellingcoach-pack') {
    $('tools-dialog').close();
    if(data.mediaArchive && typeof mountArchivePreview==='function'){openTermImport();mountArchivePreview(termImport,{pack:data,mediaArchive:data.mediaArchive});}
    else previewPack(data);
   } else if (data.kind === 'spellingcoach-backup') {
    const result = await restoreFullBackup(data); $('tools-dialog').close(); status(result);
   } else {
    const lists = validBackup(data);
    if (!lists.length) throw Error('Backup contains no lists.');
    const notice=backupNotice(data,false);
    if(ai.token){
     const summary=lists.map(list=>list.name+' ('+list.words.length+')').join(', ');
     if(!confirm(notice+'This older backup has lists and definitions only. Add new private sets for '+summary+'? Existing sets will stay unchanged. No recordings will be generated.'))return;
    }else if(notice&&!confirm(notice+'Import only the lists and definitions into this browser?'))return;
    for(const list of lists){
     const created=addList(list.name,list.words,list.defs);
     if(ai.token)created.archiveAudio=[];
     const result=await finishCreatedSet(created,null);
     if(state!==owner || ai.token!==token)return;
     if(!result.contentSaved)throw Error('Import stopped at '+list.name+'. Check your local sets before retrying.');
    }
    $('backup-status').textContent = 'Imported ' + lists.length + ' lists.';
   }
  } catch (error) { $('backup-status').textContent = error.message; status(error.message); }
 };
 $('offline-download').hidden = location.protocol === 'file:';
}
