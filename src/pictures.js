// Candidates stay private until explicitly approved; jobs never change display preferences.
let picturesContext=null,picturesTimer,picturesEpoch=0;
function resetPicturesUI(){picturesEpoch++;clearTimeout(picturesTimer);picturesContext=null;if($('pictures-gallery'))$('pictures-gallery').replaceChildren();$('pictures-generate-main').hidden=true;$('pictures-balance').hidden=true;$('pictures-progress').hidden=true;}
function picturesActive(ctx){return picturesContext===ctx && ctx.owner===state && ctx.token===ai.token && ctx.root===ai.root && selectedList()===ctx.list;}
function picturesClean(list){if(workspaceSavePending() || editorInline || hasSpellingDrafts(list))throw Error('Save or discard unfinished edits before changing pictures.');if(list.remoteConflict)throw Error('Resolve the saved set conflict before changing pictures.');}
function pictureStatus(message){$('pictures-status').textContent=message;}
const PICTURE_ACTIVE=['queued','planning','rendering','reviewing'];
const PICTURE_STAGES={preparing:'Preparing request…',saving:'Saving the set…',submitting:'Starting request…',queued:'Queued…',planning:'Planning the picture…',rendering:'Creating the image…',reviewing:'Checking the image…',candidate:'Ready for review',approved:'Approved',failed:'Could not finish — needs attention',rejected:'Picture needs attention',needs_clarification:'Meaning needs clarification',uncertain:'Result not confirmed — no automatic retry',stale:'Set changed — needs attention',removed:'Candidate removed'};
function pictureEntryCanceled(job,entry){return job.status==='cancelled'&&(PICTURE_ACTIVE.includes(entry.status)||entry.cancelled===true||entry.status==='removed'&&entry.message?.startsWith('Canceled.'));}
function pictureWordProgress(ctx,word){
 if(ctx.unconfirmed?.words.includes(word))return{active:true,text:word+': Checking request status — '+ctx.unconfirmed.message};
 if(ctx.progressFailure?.words.includes(word))return{active:false,text:word+': '+ctx.progressFailure.message};
 if(ctx.preparing&&(!ctx.preparing.words||ctx.preparing.words.includes(word)))return{active:true,text:word+': '+PICTURE_STAGES[ctx.preparing.stage]};
 const jobs=ctx.jobs || [],job=jobs.find(j=>['queued','running'].includes(j.status)&&j.entries?.some(e=>e.word===word)) || jobs.find(j=>j.entries?.some(e=>e.word===word));
 const entry=job?.entries?.find(e=>e.word===word);if(!entry)return{active:false,text:''};
 if(pictureEntryCanceled(job,entry))return{active:false,text:word+': Canceled'};
 return{active:['queued','running'].includes(job.status)&&PICTURE_ACTIVE.includes(entry.status),text:word+': '+(PICTURE_STAGES[entry.status] || 'Waiting for status update…')};
}
function renderPictureProgress(ctx){
 if(!picturesActive(ctx))return;
 const host=$('pictures-progress'),label=$('pictures-progress-label'),bar=$('pictures-progress-bar');
 const job=ctx.jobs.find(j=>['queued','running'].includes(j.status)) || ctx.jobs.find(j=>j.id===ctx.lastRequestedJob) || ctx.jobs[0];
 let text='',active=false,total=1,done=0;
 if(ctx.unconfirmed){active=true;text='Checking request status — '+ctx.unconfirmed.message;}
 else if(ctx.preparing){active=true;text=(ctx.preparing.words?.length===1?ctx.preparing.words[0]+': ':'')+PICTURE_STAGES[ctx.preparing.stage];}
 else if(job){
  const entries=job.entries || [];total=Math.max(1,entries.length);done=entries.filter(e=>!PICTURE_ACTIVE.includes(e.status)).length;
  active=['queued','running'].includes(job.status);
  if(active){const entry=entries.find(e=>['planning','rendering','reviewing'].includes(e.status)) || entries.find(e=>e.status==='queued');text=entry?pictureWordProgress(ctx,entry.word).text+' · '+done+' of '+entries.length+' processed':'Waiting for status update…';}
  else{
   const parts=[],ready=entries.filter(e=>e.status==='candidate').length,approved=entries.filter(e=>e.status==='approved').length,removed=entries.filter(e=>e.status==='removed'&&!pictureEntryCanceled(job,e)).length,attention=entries.filter(e=>!['candidate','approved','removed'].includes(e.status)&&!pictureEntryCanceled(job,e));
   if(job.status==='cancelled')parts.push('Remaining picture work canceled');
   if(ready)parts.push('Ready for review · '+ready+' picture'+(ready===1?'':'s'));if(approved)parts.push(approved+' picture'+(approved===1?'':'s')+' approved');if(removed)parts.push(removed+' candidate'+(removed===1?'':'s')+' removed');
   if(attention.length)parts.push(entries.length===1?pictureWordProgress(ctx,attention[0].word).text:attention.length+' need attention');text=parts.join(' · ')||'Picture request finished';
  }
 }
 if(ctx.progressError&&!active)text=ctx.progressError;
 if(ctx.pollError&&active)text='Waiting for status update — '+ctx.pollError;
 host.hidden=!text;$('pictures-generate-main').setAttribute('aria-busy',active?'true':'false');if(label.textContent!==text)label.textContent=text;
 bar.max=total;if(active)bar.removeAttribute('value');else bar.value=done;
 for(const node of document.querySelectorAll?.('[data-picture-progress-word]') || []){
  if(node.dataset.pictureProgressList!==ctx.list.id)continue;
  const state=pictureWordProgress(ctx,node.dataset.pictureProgressWord),caption=node.querySelector('.picture-progress-caption'),progress=node.querySelector('progress'),button=node.querySelector('[data-picture-regenerate]');
  // Finished history cards keep their own result after a later replacement ends.
  const ownJob=node.dataset.pictureProgressJob&&ctx.jobs.find(j=>j.id===node.dataset.pictureProgressJob),ownEntry=ownJob?.entries?.find(e=>e.word===node.dataset.pictureProgressWord);
  if(ownEntry&&!state.active&&!ctx.progressFailure?.words.includes(ownEntry.word))state.text=ownEntry.word+': '+(pictureEntryCanceled(ownJob,ownEntry)?'Canceled':PICTURE_STAGES[ownEntry.status]||ownEntry.status);
  if(ctx.pollError&&state.active)state.text='Waiting for status update…';
  if(caption){caption.hidden=!state.text;if(caption.textContent!==state.text)caption.textContent=state.text;}
  if(progress){progress.hidden=!state.active;progress.removeAttribute('value');}
  if(button){button.disabled=state.active || ctx.busy || !!ctx.unconfirmed || ctx.jobs.some(j=>['queued','running'].includes(j.status));button.setAttribute('aria-busy',state.active?'true':'false');button.textContent=state.active?(button.dataset.pictureActiveLabel||'Regenerating…'):button.dataset.pictureIdleLabel;}
 }
}
function renderPictureActions(ctx){
 if(!picturesActive(ctx))return;
 const button=$('pictures-generate-main'),rows=ctx.records || [],missing=rows.filter(row=>!row.image);
 const working=!!ctx.unconfirmed || ctx.jobs.some(job=>['queued','running'].includes(job.status));
 $('pictures-refresh').textContent=ctx.unconfirmed?.retryReady?'Retry picture request':'Refresh picture status';
 button.hidden=false;$('pictures-balance').hidden=false;button.textContent=ctx.unconfirmed?'Checking request…':working?'Generating images…':ctx.busy?'Preparing images…':'Generate images';
 const disabled=ctx.busy || working || !ctx.config?.enabled || !ctx.config.keyConfigured || !missing.length || workspaceSavePending() || editorInline || hasSpellingDrafts(ctx.list) || ctx.list.remoteConflict || missing.some(row=>!row.vocabulary?.definition?.trim());
 button.disabled=$('pictures-generate').disabled=!!disabled;
 renderPictureProgress(ctx);
}
async function refreshPictureActions(ctx){
 const stamp=ctx.list.updatedAt,request=ctx.actionRead=(ctx.actionRead || 0)+1,rows=await loadVocabulary(ctx.list);
 if(!picturesActive(ctx) || ctx.actionRead!==request || ctx.list.updatedAt!==stamp)return;
 ctx.records=rows;renderPictureActions(ctx);
}
async function refreshPictures(list){
 if(!list || ai.role!=='teacher' || !ai.token){resetPicturesUI();$('pictures-generation').hidden=true;return;}
 $('pictures-generation').hidden=false;
 $('pictures-enabled').checked=(list.media?.display || 'practice')!=='hidden';
 if(picturesContext && picturesActive(picturesContext) && picturesContext.list===list){await refreshPictureActions(picturesContext);return;}
 resetPicturesUI();const ctx=picturesContext={list,owner:state,token:ai.token,root:ai.root,epoch:picturesEpoch,busy:false,config:null,jobs:[]};
 $('pictures-generate').disabled=true;$('pictures-generate-main').hidden=false;$('pictures-generate-main').disabled=true;$('pictures-config').hidden=false;$('pictures-config').textContent='Checking picture generation…';pictureStatus('');
 try{
  const config=await service('/teacher/pictures/config',{root:ctx.root,token:ctx.token});if(!picturesActive(ctx))return;ctx.config=config;
  $('pictures-config').textContent=!config.enabled?'Picture generation is unavailable. Uploaded pictures still work.':!config.keyConfigured?'Add your own OpenAI key in API keys to generate pictures. Saving a key makes no paid request.':'';
  $('pictures-config').hidden=!$('pictures-config').textContent;
  $('pictures-generate').disabled=!config.enabled || !config.keyConfigured;
  await refreshPictureActions(ctx);
  await pollPictures(ctx);
 }catch(error){if(picturesActive(ctx)){$('pictures-config').hidden=false;$('pictures-config').textContent=error.message;}}
}
async function pollPictures(ctx){
 clearTimeout(picturesTimer);if(!picturesActive(ctx))return;const request=ctx.pollRead=(ctx.pollRead||0)+1;
 try{const [response,config]=await Promise.all([service('/teacher/pictures/jobs?setId='+encodeURIComponent(ctx.list.packId || ctx.list.id),{root:ctx.root,token:ctx.token}),service('/teacher/pictures/config',{root:ctx.root,token:ctx.token})]);if(!picturesActive(ctx)||ctx.pollRead!==request)return;ctx.config=config;ctx.jobs=response.jobs || [];ctx.pollError='';const recovered=ctx.unconfirmed&&ctx.jobs.find(job=>job.requestId===ctx.unconfirmed.id);if(recovered){ctx.lastRequestedJob=recovered.id;ctx.unconfirmed=null;ctx.progressFailure=null;ctx.progressError='';pictureStatus('Picture request confirmed.');}else if(ctx.unconfirmed){ctx.unconfirmed.retryReady=true;ctx.unconfirmed.message='No saved request found. Use Retry picture request to safely submit the same request.';}renderPictureJobs(ctx);}
 catch(error){if(picturesActive(ctx)&&ctx.pollRead===request){ctx.pollError=error.message;pictureStatus(error.message);renderPictureProgress(ctx);}}
 if(picturesActive(ctx)&&ctx.pollRead===request)picturesTimer=setTimeout(()=>pollPictures(ctx),ctx.unconfirmed||ctx.jobs.some(job=>['queued','running'].includes(job.status))?2500:15000);
}
async function generatePictures(replaceWords,feedback=''){
 const ctx=picturesContext;if(!ctx || !picturesActive(ctx) || ctx.busy)return;
 if(ctx.unconfirmed){pictureStatus('Checking the previous request before another can start.');await pollPictures(ctx);return;}
 if(ctx.jobs.some(job=>['queued','running'].includes(job.status))){pictureStatus('Picture generation is already running.');return;}
 const requestedWords=replaceWords || (ctx.records||[]).filter(row=>!row.image).map(row=>row.word);ctx.progressFailure=null;let submittedRequestId=null,failed=false;
 try{
  picturesClean(ctx.list);if(!ctx.config?.enabled || !ctx.config.keyConfigured)throw Error('Configure your OpenAI picture key or credit-exhaustion backup first.');
  ctx.busy=true;ctx.progressError='';ctx.pollError='';ctx.preparing={words:requestedWords,stage:'preparing'};ctx.pollRead=(ctx.pollRead||0)+1;clearTimeout(picturesTimer);renderPictureActions(ctx);
  const stamp=ctx.list.updatedAt;const rows=await loadVocabulary(ctx.list);if(!picturesActive(ctx))return;
  if(ctx.list.updatedAt!==stamp)throw Error('This set changed. Review and save the intended definitions again.');
  const wanted=rows.filter(row=>replaceWords?replaceWords.includes(row.word):!row.image);
  ctx.preparing.words=wanted.map(row=>row.word);
  if(!wanted.length)throw Error('No missing pictures. Use Regenerate beside a candidate to request a replacement.');
  if(wanted.some(row=>!row.vocabulary?.definition?.trim()))throw Error('Add and save an intended definition for each selected word first.');
  pictureStatus('Saving the intended definitions privately…');
  ctx.preparing.stage='saving';renderPictureProgress(ctx);
  await autosaveTeacherSet(ctx.list);if(!picturesActive(ctx))return;picturesClean(ctx.list);
  if(ctx.list.updatedAt!==stamp)throw Error('This set changed while saving. Review your changes before generating pictures.');
  ctx.preparing.stage='submitting';renderPictureProgress(ctx);
  const requestBody={setId:ctx.list.packId || ctx.list.id,expectedVersion:ctx.list.remoteVersion || ctx.list.packVersion,...(replaceWords?{replaceWords,feedback}:{})};ctx.submittedBody=requestBody;
  submittedRequestId=newListId();const job=await service('/teacher/pictures/jobs',{root:ctx.root,token:ctx.token,method:'POST',requestId:submittedRequestId,body:requestBody});
  if(!picturesActive(ctx))return;ctx.pollRead=(ctx.pollRead||0)+1;ctx.lastRequestedJob=job.id;ctx.preparing=null;ctx.jobs=[job,...ctx.jobs.filter(j=>j.id!==job.id)];renderPictureJobs(ctx);pictureStatus('Picture request saved. Review each candidate before approval. Existing pictures stay unchanged until you approve a replacement.');await pollPictures(ctx);
 }catch(error){if(picturesActive(ctx)){failed=true;if(submittedRequestId&&(!error.status||error.status>=500))ctx.unconfirmed={id:submittedRequestId,body:ctx.submittedBody,words:requestedWords,message:'Response not confirmed. Checking saved jobs.'};else{ctx.progressError=error.message;ctx.progressFailure={words:requestedWords,message:'Request could not start: '+error.message};}pictureStatus(error.message);}}
 finally{if(picturesActive(ctx)){ctx.preparing=null;ctx.busy=false;renderPictureActions(ctx);if(failed)await pollPictures(ctx);}}
}
async function retryPictureRequest(ctx){
 const pending=ctx.unconfirmed;if(!picturesActive(ctx)||ctx.busy||!pending?.retryReady)return;
 ctx.busy=true;pending.retryReady=false;ctx.pollRead=(ctx.pollRead||0)+1;clearTimeout(picturesTimer);renderPictureActions(ctx);
 try{
  const job=await service('/teacher/pictures/jobs',{root:ctx.root,token:ctx.token,method:'POST',requestId:pending.id,body:pending.body});
  if(!picturesActive(ctx))return;ctx.lastRequestedJob=job.id;ctx.jobs=[job,...ctx.jobs.filter(j=>j.id!==job.id)];ctx.unconfirmed=null;ctx.progressFailure=null;ctx.progressError='';pictureStatus('Picture request confirmed.');
 }catch(error){if(picturesActive(ctx)){pictureStatus(error.message);if(error.status&&error.status<500){ctx.unconfirmed=null;ctx.progressError=error.message;ctx.progressFailure={words:pending.words,message:'Request could not start: '+error.message};}}}
 finally{if(picturesActive(ctx)){ctx.busy=false;await pollPictures(ctx);}}
}
function renderPictureJobs(ctx){
 if(!picturesActive(ctx))return;renderPictureActions(ctx);const host=$('pictures-gallery');
 if(document.activeElement?.tagName==='TEXTAREA' && host.contains?.(document.activeElement))return;
 // Keep typed regeneration feedback intact while background jobs update.
 const drafts=new Map();for(const card of host.querySelectorAll?.('.picture-candidate') || [])if(card.dataset?.key)drafts.set(card.dataset.key,card.querySelector?.('textarea')?.value || '');
 host.replaceChildren();
 for(const job of ctx.jobs){
  const section=document.createElement('section');section.className='picture-job stack';const title=document.createElement('h3');title.textContent='Picture request · '+job.status;section.append(title);

  if(['queued','running'].includes(job.status)){const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost small';cancel.textContent='Cancel remaining pictures';cancel.onclick=()=>pictureJobAction(ctx,job,'cancel');section.append(cancel);}
  for(const entry of job.entries || []){
   const card=document.createElement('article');card.className='picture-candidate stack';card.dataset.key=job.id+':'+entry.word;card.dataset.pictureProgressWord=entry.word;card.dataset.pictureProgressList=ctx.list.id;card.dataset.pictureProgressJob=job.id;
   const heading=document.createElement('h4');heading.textContent=entry.word+' · '+entry.status;card.append(heading);
   const progressLabel=document.createElement('p'),progress=document.createElement('progress');progressLabel.className='picture-progress-caption hint';progressLabel.hidden=true;progress.hidden=true;progress.setAttribute('aria-label','Picture processing for '+entry.word);card.append(progressLabel,progress);
   if(entry.image)card.append(pictureButton(entry.image,ctx.list,'teacher',entry.word));
   const description=document.createElement('p');description.className='hint';description.textContent=[entry.plan?.intended_sense,entry.plan?.scene_description,entry.plan?.study_only?'Recommended for study only.':'',entry.message].filter(Boolean).join(' ');card.append(description);
   if(['needs_clarification','rejected','failed','uncertain','stale'].includes(entry.status)){const help=document.createElement('p');help.textContent='Check the intended definition and context in Terms, save your correction, then generate again. Uncertain paid requests are not automatically retried.';card.append(help);}
   if(['candidate','approved'].includes(entry.status)){
    const feedback=document.createElement('textarea');feedback.rows=2;feedback.maxLength=1000;feedback.setAttribute('aria-label','Regeneration feedback for '+entry.word);feedback.placeholder='What should change? For example: show the intended meaning more clearly.';feedback.value=drafts.get(card.dataset.key) || '';card.append(feedback);
    const actions=document.createElement('div');actions.className='actions';
    for(const [label,action]of [['Approve',()=>pictureJobAction(ctx,job,'approve',entry.word)],['Regenerate',()=>{if(!feedback.value.trim()){pictureStatus('Add feedback describing what should change.');feedback.focus();return;}return generatePictures([entry.word],feedback.value.trim());}],['Remove',()=>pictureJobAction(ctx,job,'remove',entry.word)]]){if(entry.status==='approved' && label!=='Regenerate')continue;const button=document.createElement('button');button.type='button';button.className='secondary small';button.textContent=label;button.disabled=ctx.busy;button.onclick=action;if(label==='Regenerate'){button.setAttribute('data-picture-regenerate','');button.dataset.pictureIdleLabel=label;}actions.append(button);}card.append(actions);
   }
   section.append(card);
  }host.append(section);
 }renderPictureProgress(ctx);
}
async function pictureJobAction(ctx,job,action,word){
 if(!picturesActive(ctx) || ctx.busy)return;
 try{
  if(action==='approve')picturesClean(ctx.list);
  const revision=vocabularyRevision(ctx.list);ctx.busy=true;renderPictureJobs(ctx);
  const response=await service('/teacher/pictures/jobs/'+encodeURIComponent(job.id)+'/'+action,{root:ctx.root,token:ctx.token,method:'POST',...(word?{body:{word,...(action==='approve'?{expectedVersion:ctx.list.remoteVersion || ctx.list.packVersion}:{})}}:{})});
  if(!picturesActive(ctx))return;
  if(action==='approve'){
   if(!sameVocabularyRevision(ctx.list,revision))throw Error('Picture approved privately, but this browser changed. Reload saved sets after saving your edits.');
   await applyPictureApproval(ctx.list,response,revision,()=>picturesActive(ctx));
   if(!picturesActive(ctx))return;pictureStatus('Picture approved and saved privately. Choose whether to include pictures, then update the student link.');
  }else pictureStatus(action==='remove'?'Candidate removed. Existing set pictures are unchanged.':'Remaining pictures canceled. Completed calls may still use credits.');
  await pollPictures(ctx);
 }catch(error){if(picturesActive(ctx))pictureStatus(error.message);}
 finally{if(picturesActive(ctx)){ctx.busy=false;renderPictureJobs(ctx);}}
}
function initPicturesUI(){
 $('pictures-generate').onclick=()=>generatePictures();
 $('pictures-generate-main').onclick=()=>{$('pictures-panel').open=true;return generatePictures();};
 $('pictures-refresh').onclick=async()=>{const list=selectedList();if(picturesContext?.busy)return;if(picturesContext?.unconfirmed){if(picturesContext.unconfirmed.retryReady)await retryPictureRequest(picturesContext);else await pollPictures(picturesContext);return;}resetPicturesUI();await refreshPictures(list);};
 $('pictures-enabled').onchange=()=>{const enabled=$('pictures-enabled').checked;$('images-display').value=enabled?'practice':'hidden';$('images-display').onchange();};
 $('images-display').addEventListener('change',()=>{$('pictures-enabled').checked=$('images-display').value!=='hidden';});
}
