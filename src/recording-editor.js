function editorRecordingTarget() {
 const word = $('vocab-word').value;
 const row = editorRecords.find(item => item.word === word);
 return row && editorList ? {listId: editorList.id, word, vocabulary: row.vocabulary, workspace:state, token:ai.token} : null;
}

async function renderRecordingControls() {
 const target = editorRecordingTarget();
 $('recording-preview').disabled = true;
 $('recording-remove').disabled = true;
 if (!target) return;
 const clip = await readRecording(target.listId, target.word, target.vocabulary);
 if (editorList?.id !== target.listId || $('vocab-word').value !== target.word) return;
 $('recording-preview').disabled = !clip;
 $('recording-remove').disabled = !clip;
}

function updateTroyControls() {
 const teacher = ai.role === 'teacher';
 const manual = teacher && !!ai.teacher?.isAdmin;
 $('troy-sign-in').hidden = teacher;
 $('generate-troy').disabled = !manual || !ai.config.dictationEnabled || generatingTroy ||
  !$('troy-sentence').value.trim();
 $('troy-help').textContent = teacher && !manual ? 'Recordings prepare automatically when you save this set. Check Prepared recordings in your online vocabulary tools.' : teacher && !ai.config.dictationEnabled
  ? 'Audio generation is unavailable. You can attach a WAV file.'
  : 'Use the exact spelling word in a sentence that shows its meaning.';
}

function prefillTroySentence(row) {
 $('troy-sentence').value = row.vocabulary?.examples.find(sentence => sentence.length <= 200 &&
  Dictation.containsTarget(sentence, row.word)) || '';
 updateTroyControls();
}

let generatingTroy = false;
async function saveRecording(target, bytes) {
 if (target.workspace !== state || target.token !== ai.token) throw Error('The workspace changed. Recording was not saved.');
 Dictation.validateRecording(bytes);
 const key = Dictation.recordingKey(target.listId, target.word, target.vocabulary);
 const store = await getStore('indexedDB');
 if (target.workspace !== state || target.token !== ai.token) throw Error('The workspace changed. Recording was not saved.');
 await store.put(key, new Blob([bytes], {type:'audio/wav'}));
}

function initDictation() {
 document.addEventListener('visibilitychange',()=>{if(document.hidden){stopRecording();if(speech)speechSynthesis.cancel();}});
 $('vocab-dialog').addEventListener('close', stopRecording);
 $('troy-sentence').oninput = updateTroyControls;
 $('troy-sign-in').onclick = () => {
  if(typeof canLeaveVocabularyEditor==='function' && !canLeaveVocabularyEditor())return;
  $('vocab-dialog').close();
  $('open-teacher').click();
 };
 $('generate-troy').onclick = async () => {
  const target = editorRecordingTarget(), sentence = $('troy-sentence').value.trim();
  if (!target || generatingTroy || ai.role !== 'teacher' || !ai.config.dictationEnabled) return;
  generatingTroy = true;
  updateTroyControls();
  editorStatusText('Generating audio for “' + target.word + '”…');
  try {
   const bytes = await service('/admin/dictation', {method:'POST', audio:true, body:{word:target.word, sentence}});
   await saveRecording(target, bytes);
   editorStatusText('Audio attached to “' + target.word + '”. Listen to check the pronunciation.');
  } catch (error) { editorStatusText(error.message); }
  finally { generatingTroy = false; updateTroyControls(); renderRecordingControls(); }
 };
 $('recording-file').onchange = async event => {
  const input = event.target, target = editorRecordingTarget(), file = input.files[0];
  input.value = '';
  if (!file || !target) return;
  try {
   if (file.size > Dictation.MAX_WAV_BYTES) throw Error('Choose a WAV file up to 1 MB.');
   const bytes = await file.arrayBuffer();
   Dictation.validateRecording(bytes);
   await saveRecording(target, bytes);
   editorStatusText('Saved a dictation recording for “' + target.word + '”.');
  } catch (error) { editorStatusText(error.message); }
  renderRecordingControls();
 };
 $('recording-preview').onclick = async () => {
  const target = editorRecordingTarget();
  if (!target) return;
  stopRecording();
  const request = dictationRequest;
  try {
   const clip = await readRecording(target.listId, target.word, target.vocabulary);
   if (!clip) throw Error('Recording unavailable.');
   await playRecording(clip, 1, request, undefined, () => editorStatusText('The recording could not play.'));
  } catch (error) {
   if (request === dictationRequest) { stopRecording(); editorStatusText('The recording could not play.'); }
  }
 };
 $('recording-remove').onclick = async () => {
  const target = editorRecordingTarget();
  if (!target) return;
  stopRecording();
  try {
   await (await getStore('indexedDB')).remove(Dictation.recordingKey(target.listId, target.word, target.vocabulary));
   editorStatusText('Recording removed.');
  } catch (error) { editorStatusText(error.message); }
  renderRecordingControls();
 };
}
