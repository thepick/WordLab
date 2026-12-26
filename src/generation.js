function generationTarget(list){
 return ai.role==='teacher' && ai.config.generationTarget ? {target:list.packId||list.id} : {};
}

async function restoreTeacherGeneration(reference) {
 const {root,token,role} = ai, owner = state;
 if (reference?.root !== root || reference.role !== role || !/^[a-z0-9_-]+$/i.test(reference.id) || !owner.lists.some(row=>row.id===reference.listId)) return;
 const job = await service('/jobs/'+encodeURIComponent(reference.id),{root,token});
 if (ai.token !== token || state !== owner) return;
 ai.listId = reference.listId; ai.autoApply = role === 'teacher'; ai.recoveringJob = true; applyJob(job);
 if (jobCanContinue(job)) continueGeneration(ai.job.id,state).catch(error=>{if(ai.token===token)teacherStatus(error.message);});
 else if (role === 'teacher') await continueGeneration(ai.job.id,state);
}

async function applyTeacherDrafts() {
 const {token,job} = ai, list = state.lists.find(row=>row.id===ai.listId);
 if (!job?.words.length || !list || ai.reviewDrafts === job.words.length) return;
 const spellingOnly=job.purpose==='spelling';
 const lookup = new Map(job.words.map(row=>[wordKey(row.word),spellingOnly?Vocabulary.spelling.validate(row.spelling,row.word):Vocabulary.validateRecord(row.word,row.vocabulary)]));
 const revision=list.updatedAt, vocabKey=list.vocabKey, version=list.packVersion;
 const previous = await loadVocabulary(list);
 if (ai.token !== token || ai.job !== job || !state.lists.includes(list)) return;
 if(list.updatedAt!==revision || list.vocabKey!==vocabKey || list.packVersion!==version)throw Error('Vocabulary changed while drafts were loading. Reopen this set to recover the completed drafts.');
 const records = spellingOnly ? previous.map(row=>!row.spelling && lookup.has(wordKey(row.word)) ? {...row,spelling:lookup.get(wordKey(row.word))}:row) : previous.map(row=>lookup.has(wordKey(row.word)) && needsSentences(row) &&
  (!row.vocabulary || job.definitions?.some(entry=>entry.word===row.word && entry.definition===row.vocabulary.definition)) ?
  {...row,vocabulary:completeSentenceDraft(row,lookup.get(wordKey(row.word))),
   ...(row.vocabulary?.contentType==='definition'?{promptType:'sentence'}:{})} : row);
 for(const [index,row] of records.entries())if(!row.spelling && Vocabulary.spelling.suggestion(row))records[index]={...row,spelling:Vocabulary.spelling.validate({sentence:Vocabulary.spelling.suggestion(row),pronunciation:''},row.word)};
 if (JSON.stringify(records) === JSON.stringify(previous)) {
  if(list.remoteVersion!==undefined && list.packVersion>list.remoteVersion)await autosaveTeacherSet(list);
  if(ai.token!==token || ai.job!==job)return;
  ai.reviewDrafts = job.words.length; refreshTeacher(); return;
 }
 await saveVocabulary(list,records,{packVersion:(list.packVersion || 0)+1});
 if (ai.token !== token || ai.job !== job) return;
 ai.reviewDrafts = job.words.length;
 if (sharing.list === list) sharing.records = records;
 refreshTeacher(); teacherStatus($('prepare-share-screen').hidden ? 'Drafts saved. Full examples and blank-question recordings prepare automatically. Review and approve the vocabulary before sharing.' : '');
}

function saveJob() {
 if (!ai.job || !ai.listId) return;
 try {
  localStorage.setItem(generationStorageKey(), JSON.stringify({root: ai.root, id: ai.job.id, listId: ai.listId, role: ai.role}));
 } catch (error) {
  teacherStatus('The browser could not save the job reference. Keep this tab open.');
 }
}

function applyJob(job) {
 if (ai.job?.id !== job.id) {ai.reviewDrafts = 0;delete ai.interruptedJob;}
 if(job.status==='cancelled')delete ai.interruptedJob;
 ai.job = job;
 saveJob();
 refreshTeacher();
}

function jobCanContinue(job) {
 return ['ready','processing'].includes(job?.status) || job?.status==='paused' && Number.isFinite(job.retryAt) && job.retryAt>0 && !job.manualPause;
}
function jobNeedsContinue() {
 return !!ai.job && (jobCanContinue(ai.job) || ai.interruptedJob===ai.job.id) && (!Number.isFinite(ai.runningGeneration) || ai.runningGeneration!==ai.generation);
}
async function continueGeneration(id,workspace) {
 const {token,root,listId:target}=ai;
 if(state!==workspace || ai.job?.id!==id || (Number.isFinite(ai.runningGeneration) && ai.runningGeneration===ai.generation))return;
 const version=++ai.generation;
 const current=()=>version===ai.generation && ai.token===token && ai.root===root && state===workspace && ai.listId===target && ai.job?.id===id;
 ai.runningGeneration=version;delete ai.interruptedJob;
 try {
 refreshTeacher();
 while (current() && jobCanContinue(ai.job)) {
  if(ai.role==='teacher' && ai.autoApply)await applyTeacherDrafts();
  if(!current())return;
  const delay = Number.isFinite(ai.job.retryAfterMs) ? ai.job.retryAfterMs : ai.job.retryAt ? ai.job.retryAt - Date.now() : 0;
  if (delay > 0 || ai.job.status === 'processing') {
   await new Promise(resolve => setTimeout(resolve, Math.max(500, Math.min(delay, 5000))));
   if (!current()) return;
   const snapshot = await service('/jobs/' + encodeURIComponent(id), {root, token});
   if (!current()) return;
   applyJob(snapshot);
   continue;
  }
  const job = await service('/jobs/' + encodeURIComponent(id) + '/step', {root, token, method: 'POST'});
  if (!current()) return;
  applyJob(job);
 }
 if (current() && ai.role === 'teacher' && ai.autoApply) await applyTeacherDrafts();
 } catch(error) {
  if(current())ai.interruptedJob=id;
  throw error;
 } finally {
  if(ai.runningGeneration===version){delete ai.runningGeneration;refreshTeacher();}
 }
}

async function jobAction(action) {
 const {root,token} = ai;
 const id = ai.job?.id;
 if (!id) return;
 const generation=++ai.generation,owner=state;
 const readFirst=action==='resume' && ai.job.status!=='paused';
 const job = await service('/jobs/' + encodeURIComponent(id) + (readFirst?'':'/'+action), {root,token,method:readFirst?'GET':'POST'});
 if (ai.token !== token || ai.root!==root || state!==owner || ai.generation!==generation || ai.job?.id!==id) return;
 applyJob(job);
 if (action === 'resume') await continueGeneration(ai.job.id,state);
}
