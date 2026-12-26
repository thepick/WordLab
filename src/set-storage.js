async function saveLocal({list, records, metadata, commit}) {
 const owner = state, revision = vocabularyRevision(list);
 const store = await getStore();
 if (state !== owner || !owner.lists.includes(list)) throw Error('This workspace changed. Sign in again to continue.');
 if (!sameVocabularyRevision(list,revision)) throw Error(VOCABULARY_CHANGED);
 const before = list.vocabKey, beforeBackend = list.vocabBackend;
 const next = 'list:' + list.id + ':' + newListId();
 try {await store.put(next, records);}
 catch(error){
  if(error.name==='QuotaExceededError')throw Error('Storage full. Copy your unsaved draft before leaving this page.');
  throw error;
 }
 if (state !== owner || !owner.lists.includes(list) || !sameVocabularyRevision(list,revision)) {
  await store.remove(next).catch(()=>{});
  throw Error(state !== owner || !owner.lists.includes(list) ? 'This workspace changed. Sign in again to continue.' : VOCABULARY_CHANGED);
 }
 const snapshot = {...list};
 let rollback, writtenRevision;
 try {
  Object.assign(list, metadata, {vocabKey: next, vocabBackend: store.kind, audioStatus:null, updatedAt: now()});
  writtenRevision = vocabularyRevision(list);
  if (commit) rollback = commit();
  if (!save()) throw Error('Browser storage could not save your changes. Copy your draft before leaving this page.');
 } catch (error) {
  if (rollback) rollback();
  for (const key of Object.keys(list)) delete list[key];
  Object.assign(list, snapshot);
  await store.remove(next).catch(() => {});
  throw error;
 }
 if (before) getStore(beforeBackend).then(oldStore => oldStore.remove(before)).catch(() => {});
 return writtenRevision;
}

// @author

// Only a matching read-back can acknowledge an interrupted write. Never resend here.
function sameSnapshot(left,right){
 if(left===right)return true;
 if(!left || !right || typeof left!=='object' || typeof right!=='object' || Array.isArray(left)!==Array.isArray(right))return false;
 const keys=Object.keys(left);
 return keys.length===Object.keys(right).length && keys.every(k=>Object.hasOwn(right,k) && sameSnapshot(left[k],right[k]));
}
const unconfirmedSaves=new WeakMap();

function matchesPrivate(saved,snapshot){
 return sameSnapshot(saved.pack,snapshot.pack) && (!snapshot.generationSettings ||
  sameSnapshot(saved.generationSettings,snapshot.generationSettings));
}

async function checkPrivate(scope){
 const pending=unconfirmedSaves.get(scope.list);
 const {root,token,current}=scope;
 const path='/teacher/sets/'+encodeURIComponent(pending.pack.id);
 let saved;
 try {saved=await service(path,{root,token});}
 catch(error){
  if(error.status===404 && !scope.list.remoteVersion){
   unconfirmedSaves.delete(scope.list);
   return null;
  }
 }
 if(!current() || !saved?.pack)throw Error('Private save unconfirmed. Keep your draft and reconnect before retrying.');
 unconfirmedSaves.delete(scope.list);
 if(matchesPrivate(saved,pending))return saved;
 if(saved.pack.version!==(scope.list.remoteVersion || 0))throw Object.assign(Error('Conflicting private revision.'),{status:409});
 return null;
}

async function savePrivate(snapshot,expectedVersion,scope){
 const {root,token,current,list}=scope;
 if(unconfirmedSaves.has(list)){
  const prior=await checkPrivate(scope);
  if(!current())throw Error('Workspace changed.');
  if(prior){
   if(matchesPrivate(prior,snapshot))return prior;
   list.remoteVersion=expectedVersion=prior.pack.version;
  }
 }
 try {
  return await service('/teacher/sets',{root,token,method:'POST',body:{...snapshot,expectedVersion}});
 }catch(error){
  if(!current() || error.status && error.status<500)throw error;
  unconfirmedSaves.set(list,snapshot);
  const saved=await checkPrivate(scope);
  if(!saved)throw error;
  return saved;
 }
}
async function autosaveTeacherSet(list) {
 if (!list || !ai.token || ai.role !== 'teacher' || restoringTeacherSets) return;
 const scope=privateWorkspace(list), {root,token,owner,current}=scope;
 const previous = teacherSaves.get(list.id) || Promise.resolve();
 const task = previous.catch(()=>{}).then(async () => {
  if (!current()) return;
  if (list.remoteConflict) throw Error('This set has a version conflict. Export your local changes, then reload saved sets before saving or sharing.');
  const localKey=list.vocabKey, version=list.packVersion, stamp=list.updatedAt;
  const rows = await loadVocabulary(list);
  if(localKey!==list.vocabKey || version!==list.packVersion || stamp!==list.updatedAt)return;
  if (!current()) return;
  const pack = outputPack(list, rows);
  await ensureTeacherImages(pack,{root,token,owner});
  if (!current()) return;
  if(localKey!==list.vocabKey || version!==list.packVersion || stamp!==list.updatedAt)return;
  if(selectedList()===list)$('teacher-private-audio-status').textContent = 'Saving privately and queuing recordings…';
  let saved;
  try { saved = await savePrivate({pack,
   ...(GenerationSettings.validate(list.generationSettings)?{generationSettings:GenerationSettings.validate(list.generationSettings)}:{}),
   ...(Array.isArray(list.archiveAudio)?{deferAudio:true}:{})},list.remoteVersion || 0,scope); }
  catch (error) {
   if (!current()) return;
   if (error.status === 409) { list.remoteConflict = true; save(); throw Error('This set changed in another tab or browser. Export your local changes, then reload saved sets before editing again.'); }
   throw error;
  }
  if (!current()) return;
  list.lastSaveCreated=saved.created===true;
  list.packId = saved.pack.id; list.remoteVersion = saved.pack.version; save();
  if (list.vocabKey!==localKey || list.updatedAt !== stamp || (list.packVersion || 1)!==pack.version) return;
  list.packVersion = saved.pack.version;
  if(Array.isArray(list.archiveAudio)){
   saved=await uploadImportedAudio(list,pack,{root,token,owner}) || saved;
   if(ai.token!==token || state!==owner || list.updatedAt!==stamp || (list.packVersion || 1)!==pack.version)return;
  }
  list.audioStatus = saved.audioStatus; save();
  if(selectedList()!==list)return;
  renderPrivateAudio(); watchPrivateAudio();
  status('Set saved privately. Recordings prepare automatically.');
 });
 teacherSaves.set(list.id,task);
 try { await task; }
 catch (error) { if (current() && selectedList()===list) { $('teacher-private-audio-status').textContent = error.message; teacherStatus(error.message); } throw error; }
 finally { if (teacherSaves.get(list.id) === task) teacherSaves.delete(list.id); }
}

// @end
