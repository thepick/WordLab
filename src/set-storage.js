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
