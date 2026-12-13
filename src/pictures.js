// Candidates stay private until explicitly approved; jobs never change display preferences.
let picturesContext=null,picturesTimer,picturesEpoch=0;
function resetPicturesUI(){picturesEpoch++;clearTimeout(picturesTimer);picturesContext=null;if($('pictures-gallery'))$('pictures-gallery').replaceChildren();$('pictures-generate-main').hidden=true;$('pictures-cost').textContent='';}
function picturesActive(ctx){return picturesContext===ctx && ctx.owner===state && ctx.token===ai.token && ctx.root===ai.root && selectedList()===ctx.list;}
function picturesClean(list){if(workspaceSavePending() || editorInline || hasSpellingDrafts(list))throw Error('Save or discard unfinished edits before changing pictures.');if(list.remoteConflict)throw Error('Resolve the saved set conflict before changing pictures.');}
function pictureStatus(message){$('pictures-status').textContent=message;}
function renderPictureActions(ctx){
 if(!picturesActive(ctx))return;
 const button=$('pictures-generate-main'),cost=$('pictures-cost'),rows=ctx.records || [],missing=rows.filter(row=>!row.image),limit=Number($('pictures-max').value),budget=Number($('pictures-budget').value),rate=Number(ctx.config?.estimatePerPictureUsd);
 const count=Number.isInteger(limit)&&limit>0&&limit<=200?Math.min(missing.length,limit):0,estimate=count*rate;
 const working=ctx.jobs.some(job=>['queued','running'].includes(job.status));
 button.hidden=false;button.textContent=working?'Generating images…':ctx.busy?'Preparing images…':'Generate images';
 const disabled=ctx.busy || working || !ctx.config?.enabled || !ctx.config.keyConfigured || !count || !Number.isFinite(estimate) || !Number.isFinite(budget) || budget<estimate || workspaceSavePending() || editorInline || hasSpellingDrafts(ctx.list) || ctx.list.remoteConflict || missing.some(row=>!row.vocabulary?.definition?.trim());
 button.disabled=$('pictures-generate').disabled=!!disabled;
 cost.textContent=!ctx.config?'Checking image credit use…':!missing.length?'No missing images':count&&rate>0?'Estimated credit use: '+estimate.toFixed(2)+' USD':'Choose a valid picture limit';
 const balance=ctx.config?.balance,remaining=balance?.remainingNanoUsd;
 if(ctx.config&&count&&rate>0){
  if(balance?.expired)cost.textContent+=' · Credit checkpoint expired; refresh it in Usage.';
  else if(remaining===null||remaining===undefined)cost.textContent+=' · Add a credit checkpoint in Usage to compare with remaining OpenAI credits.';
  else if(remaining===0)cost.textContent+=' · OpenAI: no credits remaining in checkpoint (estimate).';
  else cost.textContent+=' · OpenAI checkpoint: at most '+(remaining/1e9).toFixed(2)+' USD of API credit remaining; '+(estimate/(remaining/1e9)*100).toFixed(1)+'% of that estimate.';
  if(balance?.unknownRequests)cost.textContent+=' Actual credit balance may be lower: unpriced requests.';
  if(ctx.config.routing?.activeProvider==='openrouter')cost.textContent+=' OpenRouter backup active; its balance is separate.';
 }
 cost.title='Conservative allowance for up to '+count+' missing images, including planning and review. Actual credit use may differ.';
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
 $('pictures-generate').disabled=true;$('pictures-generate-main').hidden=false;$('pictures-generate-main').disabled=true;$('pictures-config').textContent='Checking picture generation…';pictureStatus('');
 try{
  const config=await service('/teacher/pictures/config',{root:ctx.root,token:ctx.token});if(!picturesActive(ctx))return;ctx.config=config;
  const estimate=Number(config.estimatePerPictureUsd);
  $('pictures-config').textContent=!config.enabled?'Picture generation is unavailable. Uploaded pictures still work.':!config.keyConfigured?'Add your own OpenAI key in API keys to generate pictures. Saving a key makes no paid request.': 'Picture planning, illustration, and review use OpenAI credits first. OpenRouter backup also uses OpenAI models. '+(estimate>0?'Estimated credit reservation: '+estimate.toFixed(2)+' USD per picture. ':'')+(config.budgetNote || 'Actual credit use can vary. The allowance limits reservations, not final provider usage.');
  $('pictures-generate').disabled=!config.enabled || !config.keyConfigured;
  if(estimate>0){const count=Math.min(200,list.words?.length || 1);$('pictures-budget').value=(estimate*count).toFixed(2);$('pictures-max').value=String(count);}
  await refreshPictureActions(ctx);
  await pollPictures(ctx);
 }catch(error){if(picturesActive(ctx))$('pictures-config').textContent=error.message;}
}
async function pollPictures(ctx){
 clearTimeout(picturesTimer);if(!picturesActive(ctx))return;
 try{const [response,config]=await Promise.all([service('/teacher/pictures/jobs?setId='+encodeURIComponent(ctx.list.packId || ctx.list.id),{root:ctx.root,token:ctx.token}),service('/teacher/pictures/config',{root:ctx.root,token:ctx.token})]);if(!picturesActive(ctx))return;ctx.config=config;ctx.jobs=response.jobs || [];renderPictureJobs(ctx);}
 catch(error){if(picturesActive(ctx))pictureStatus(error.message);}
 if(picturesActive(ctx))picturesTimer=setTimeout(()=>pollPictures(ctx),ctx.jobs.some(job=>['queued','running'].includes(job.status))?2500:15000);
}
async function generatePictures(replaceWords,feedback=''){
 const ctx=picturesContext;if(!ctx || !picturesActive(ctx) || ctx.busy)return;
 try{
  picturesClean(ctx.list);if(!ctx.config?.enabled || !ctx.config.keyConfigured)throw Error('Configure your OpenAI picture key or credit-exhaustion backup first.');
  const maxPictures=Number($('pictures-max').value),maxCostUsd=Number($('pictures-budget').value);
  if(!Number.isInteger(maxPictures) || maxPictures<1 || maxPictures>200)throw Error('Choose a whole-number picture limit from 1 to 200.');
  if(!Number.isFinite(maxCostUsd) || maxCostUsd<=0)throw Error('Enter a positive credit allowance (USD) before generating pictures.');
  ctx.busy=true;renderPictureActions(ctx);
  const stamp=ctx.list.updatedAt;const rows=await loadVocabulary(ctx.list);if(!picturesActive(ctx))return;
  if(ctx.list.updatedAt!==stamp)throw Error('This set changed. Review and save the intended definitions again.');
  const wanted=rows.filter(row=>replaceWords?replaceWords.includes(row.word):!row.image);
  if(!wanted.length)throw Error('No missing pictures. Use Regenerate beside a candidate to request a replacement.');
  if(wanted.some(row=>!row.vocabulary?.definition?.trim()))throw Error('Add and save an intended definition for each selected word first.');
  pictureStatus('Saving the intended definitions privately…');
  await autosaveTeacherSet(ctx.list);if(!picturesActive(ctx))return;picturesClean(ctx.list);
  if(ctx.list.updatedAt!==stamp)throw Error('This set changed while saving. Review your changes before generating pictures.');
  const job=await service('/teacher/pictures/jobs',{root:ctx.root,token:ctx.token,method:'POST',requestId:newListId(),body:{setId:ctx.list.packId || ctx.list.id,expectedVersion:ctx.list.remoteVersion || ctx.list.packVersion,maxPictures,maxCostUsd,...(replaceWords?{replaceWords,feedback}:{})}});
  if(!picturesActive(ctx))return;ctx.jobs=[job,...ctx.jobs.filter(j=>j.id!==job.id)];renderPictureJobs(ctx);pictureStatus('Picture request saved. Review each candidate before approval. Existing pictures stay unchanged until you approve a replacement.');await pollPictures(ctx);
 }catch(error){if(picturesActive(ctx))pictureStatus(error.message);}
 finally{if(picturesActive(ctx)){ctx.busy=false;renderPictureActions(ctx);}}
}
function renderPictureJobs(ctx){
 if(!picturesActive(ctx))return;renderPictureActions(ctx);const host=$('pictures-gallery');
 if(document.activeElement?.tagName==='TEXTAREA' && host.contains?.(document.activeElement))return;
 // Keep typed regeneration feedback intact while background jobs update.
 const drafts=new Map();for(const card of host.querySelectorAll?.('.picture-candidate') || [])if(card.dataset?.key)drafts.set(card.dataset.key,card.querySelector?.('textarea')?.value || '');
 host.replaceChildren();
 for(const job of ctx.jobs){
  const section=document.createElement('section');section.className='picture-job stack';const title=document.createElement('h3');title.textContent='Picture request · '+job.status;section.append(title);
  const budget=document.createElement('p');budget.className='hint';budget.textContent='Credit reservation: '+Number(job.reservedCostUsd || 0).toFixed(2)+' USD · allowance: '+Number(job.maxCostUsd || 0).toFixed(2)+' USD';section.append(budget);
  if(['queued','running'].includes(job.status)){const cancel=document.createElement('button');cancel.type='button';cancel.className='ghost small';cancel.textContent='Cancel remaining pictures';cancel.onclick=()=>pictureJobAction(ctx,job,'cancel');section.append(cancel);}
  for(const entry of job.entries || []){
   const card=document.createElement('article');card.className='picture-candidate stack';card.dataset.key=job.id+':'+entry.word;
   const heading=document.createElement('h4');heading.textContent=entry.word+' · '+entry.status;card.append(heading);
   if(entry.image)card.append(pictureButton(entry.image,ctx.list,'teacher',entry.word));
   const description=document.createElement('p');description.className='hint';description.textContent=[entry.plan?.intended_sense,entry.plan?.scene_description,entry.plan?.study_only?'Recommended for study only.':'',entry.message].filter(Boolean).join(' ');card.append(description);
   if(['needs_clarification','rejected','failed','uncertain','stale'].includes(entry.status)){const help=document.createElement('p');help.textContent='Check the intended definition and context in Terms, save your correction, then generate again. Uncertain paid requests are not automatically retried.';card.append(help);}
   if(['candidate','approved'].includes(entry.status)){
    const feedback=document.createElement('textarea');feedback.rows=2;feedback.maxLength=1000;feedback.setAttribute('aria-label','Regeneration feedback for '+entry.word);feedback.placeholder='What should change? For example: show the intended meaning more clearly.';feedback.value=drafts.get(card.dataset.key) || '';card.append(feedback);
    const actions=document.createElement('div');actions.className='actions';
    for(const [label,action]of [['Approve',()=>pictureJobAction(ctx,job,'approve',entry.word)],['Regenerate',()=>{if(!feedback.value.trim()){pictureStatus('Add feedback describing what should change.');feedback.focus();return;}return generatePictures([entry.word],feedback.value.trim());}],['Remove',()=>pictureJobAction(ctx,job,'remove',entry.word)]]){if(entry.status==='approved' && label!=='Regenerate')continue;const button=document.createElement('button');button.type='button';button.className='secondary small';button.textContent=label;button.disabled=ctx.busy;button.onclick=action;actions.append(button);}card.append(actions);
   }
   section.append(card);
  }host.append(section);
 }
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
 $('pictures-refresh').onclick=async()=>{const list=selectedList(),count=$('pictures-max').value,budget=$('pictures-budget').value;if(picturesContext?.busy)return;resetPicturesUI();await refreshPictures(list);if(selectedList()===list){$('pictures-max').value=count;$('pictures-budget').value=budget;}};
 $('pictures-max').oninput=()=>{const estimate=Number(picturesContext?.config?.estimatePerPictureUsd);if(estimate>0)$('pictures-budget').value=(Number($('pictures-max').value)*estimate).toFixed(2);if(picturesContext)renderPictureActions(picturesContext);};
 $('pictures-budget').oninput=()=>{if(picturesContext)renderPictureActions(picturesContext);};
 $('pictures-enabled').onchange=()=>{const enabled=$('pictures-enabled').checked;$('images-display').value=enabled?'practice':'hidden';$('images-display').onchange();};
 $('images-display').addEventListener('change',()=>{$('pictures-enabled').checked=$('images-display').value!=='hidden';});
}
