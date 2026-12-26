let dictationPlayer = null;
let dictationRequest = 0;
let dictationDownload = null;
let publishedRecordingCache = null;
let practiceAudioTimer = null;

function schedulePracticeAudio(play, delay, current) {
 if (delay !== 1000) { play(); return; }
 const owner=state, request=dictationRequest;
 const valid=()=>state===owner && request===dictationRequest && !document.hidden && current();
 requestAnimationFrame(()=>{
  if(!valid())return;
  practiceAudioTimer=setTimeout(()=>{practiceAudioTimer=null;if(valid())play();},1000);
 });
}

function stopRecording() {
 dictationRequest++;
 if(practiceAudioTimer!==null)clearTimeout(practiceAudioTimer);practiceAudioTimer=null;
 if (dictationDownload) { dictationDownload.abort(); dictationDownload = null; }
 if (dictationPlayer) {
  dictationPlayer.audio.onplaying = null;
  dictationPlayer.audio.onended = null;
  dictationPlayer.audio.onerror = null;
  dictationPlayer.audio.pause();
  if (dictationPlayer.url.startsWith('blob:')) URL.revokeObjectURL(dictationPlayer.url);
  dictationPlayer = null;
 }
}

function readRecording(listId, word, vocabulary) {
 return getStore('indexedDB').then(store => store.get(Dictation.recordingKey(listId, word, vocabulary)))
  .catch(() => null);
}

async function playRecording(recording, rate, request, onStart, onError) {
 if (request !== dictationRequest) return;
 if (speech) speechSynthesis.cancel();
 const url = typeof recording === 'string' ? recording : URL.createObjectURL(recording);
 const audio = new Audio(url);
 dictationPlayer = {audio, url};
 audio.playbackRate = rate;
 if (onStart) audio.onplaying = () => { if (request === dictationRequest) onStart(); };
 audio.onended = () => { if (request === dictationRequest) stopRecording(); };
 audio.onerror = () => {
  if (request !== dictationRequest) return;
  const error = audio.error;
  stopRecording();
  if (onError) onError(error);
 };
 await audio.play();
}

function sharedAudioPath(listId, word, type, spoken) {
 const review = sharedReview;
 if (!review || findPackList(review.pack.id, review.origin)?.id !== listId) return null;
 const contextual=type==='dictation' && review.pack.words?.some(row=>row.word===word && row.spelling);
 const bundled = !contextual && review.origin === location.origin && Dictation.publishedClip(review.pack, word, type, spoken);
 if (bundled) return bundled;
 if (!review.audio?.size) return null;
 const index = review.pack.words.findIndex(row => row.word === word);
 if (index < 0) return null;
 const skill = type === 'dictation' ? 'spelling' : type === 'study' ? 'study' : 'vocabulary';
 const prompt = Learning.requiredAudio([review.pack.words[index]],type==='dictation'?'spelling':'mixed',index)
  .find(item => item.skill === skill && (type === 'dictation' || item.text === spoken) && review.audio.has(item.key));
 return prompt ? review.origin + '/api/packs/' + encodeURIComponent(review.pack.id) + '/audio/' + review.pack.version + '/' + prompt.key : null;
}

async function playPublishedRecording(path, slow, onError, onStart) {
 stopRecording();
 const request = dictationRequest;
 const workspace = state;
 let recording = publishedRecordingCache?.path === path && publishedRecordingCache.workspace === workspace ? publishedRecordingCache.recording : null;
 const evict = () => {
  if (publishedRecordingCache?.path === path && publishedRecordingCache.workspace === workspace && publishedRecordingCache.recording === recording) publishedRecordingCache = null;
 };
 const failed = error => {
  if (error?.code === 3 || error?.code === 4) evict();
  onError();
 };
 const download = recording ? null : new AbortController();
 if (download) dictationDownload = download;
 const deadline = download ? setTimeout(() => download.abort(), 45000) : null;
 try {
  if (!recording) {
   const response = await fetch(path, {signal:download.signal});
   if (request !== dictationRequest || state !== workspace) return;
   if (!response.ok) throw Error('The recording could not download.');
   recording = await response.blob();
   if (request !== dictationRequest || state !== workspace) return;
   if (!recording.size) throw Error('The recording is empty.');
   publishedRecordingCache = {path,workspace,recording};
  }
  await playRecording(recording, slow ? .75 : 1, request, onStart, failed);
 } catch (error) {
  if (request !== dictationRequest || state !== workspace) return;
  if (error?.name === 'NotSupportedError') evict();
  stopRecording();
  onError();
 } finally {
  if (deadline !== null) clearTimeout(deadline);
  if (dictationDownload === download) dictationDownload = null;
 }
}

async function dictate(listId, word, vocabulary, rate, onError, onStart, spoken = word) {
 stopRecording();
 const request = dictationRequest;
 const imported=typeof readSetAudio==='function'?await readSetAudio(listId,word,'spelling',spoken).catch(()=>null):null;
 const recording = imported || (spoken === word ? await readRecording(listId, word, vocabulary) : null);
 if (request !== dictationRequest) return;
 if (recording) {
  try { await playRecording(recording, rate, request, onStart, () => speak(spoken, rate, onError, onStart)); return; }
  catch (error) {
   if (request !== dictationRequest) return;
   stopRecording();
  }
 }
 speak(spoken, rate, onError, onStart);
}

async function playStudyRecordings(card, example) {
 stopRecording();
 const study = studyState,request=dictationRequest;
 const record=study.rows?.find(row=>row.word===card.word);
 const spoken = example || (record ? Learning.spellingText(record) : card.word);
 const reverseHidden = $('study-reverse').checked && !study.revealed && !example;
 const clip = !reverseHidden && sharedAudioPath(study.list.id,card.word,example ? 'study' : 'dictation',spoken);
 const failed = () => {
  if (studyState !== study) return;
  let message = $('study-audio-status');
  if (!message) { message = document.createElement('p'); message.id = 'study-audio-status'; message.setAttribute('role','status'); $('study-back').after(message); }
  message.textContent = 'The prepared recording is unavailable. Ask your teacher to prepare it, or read the example.';
 };
 if ($('study-audio-status')) $('study-audio-status').textContent = '';
 const imported=!reverseHidden && typeof readSetAudio==='function'?await readSetAudio(study.list.id,card.word,example?'study':'spelling',spoken).catch(()=>null):null;
 if(studyState!==study || dictationRequest!==request)return;
 if(imported){await playRecording(imported,1,request,undefined,failed).catch(failed);return;}
 if (clip) await playPublishedRecording(clip,false,failed);
 else if (sharedReview?.preparedAudio) failed();
 else speak(example || (study.revealed ? spoken : $('study-reverse').checked ? card.frontAudio : spoken),undefined,failed);
}
