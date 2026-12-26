function librarySetId(list){return Dictation.canonicalPackId(list.packId) || list.id;}
function emptyLibraryState(){return {v:1,snapshot:Library.empty(),revision:null,authority:'local',pendingPlacements:[]};}
function cleanLibraryState(value){
 if(value===undefined)return emptyLibraryState();
 try{
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!['v','snapshot','revision','authority','pendingPlacements'].includes(k)) || value.v!==1 || !['local','server','restored'].includes(value.authority) || (value.revision!==null && (!Number.isSafeInteger(value.revision) || value.revision<0)) || (value.authority==='server')!==(value.revision!==null) || !Array.isArray(value.pendingPlacements))throw Error();
  const seen=new Set(),pendingPlacements=value.pendingPlacements.map(p=>{
   if(!p || Object.keys(p).length!==2 || typeof p.localId!=='string' || !p.localId || seen.has(p.localId) || !(p.folderId===null || typeof p.folderId==='string'))throw Error();seen.add(p.localId);return {localId:p.localId,folderId:p.folderId};
  });
  return {v:1,snapshot:Library.validate(value.snapshot),revision:value.revision,authority:value.authority,pendingPlacements};
 }catch{const error=Error('Saved folder organization needs recovery.');error.libraryState=true;throw error;}
}

// @author
let libraryEpoch=0;
let libraryRuntime={epoch:0,chain:Promise.resolve(),ready:false,busy:0,loading:null,proposal:null,view:'folder',folderId:null,query:'',expandedFolderIds:new Set(),selecting:false,checkedLocalIds:new Set(),message:'',restoredServer:null};
function libraryEnabled(){return entryPage!=='student' && !sharedReview && (ai.role==='teacher' && !!ai.token || entryPage==='offline' && !ai.token);}
function libraryStandalone(){return entryPage==='offline' && !ai.token;}
function libraryScope(){return {owner:state,token:ai.token,root:ai.root,runtime:libraryRuntime};}
function libraryActive(scope){return state===scope.owner && ai.token===scope.token && ai.root===scope.root && libraryRuntime===scope.runtime;}
function resetLibraryRuntime(){closeLibraryContext();clearLibraryDrag();$('library-color-dialog').close?.();for(const id of ['library-search','library-folder-name','library-restore-current','library-restore-next']){const node=$(id);if(node)node.value='';}for(const id of ['library-items','library-pending','library-breadcrumbs','library-navigation','library-status']){const node=$(id);if(node){node.replaceChildren();node.textContent='';}}if($('library-browser'))$('library-browser').hidden=true;libraryRuntime={epoch:++libraryEpoch,chain:Promise.resolve(),ready:false,busy:0,loading:null,proposal:null,view:'folder',folderId:null,query:'',expandedFolderIds:new Set(),selecting:false,checkedLocalIds:new Set(),message:'',restoredServer:null};}
function libraryMessage(text){libraryRuntime.message=text;const node=$('library-status');if(node)node.textContent=text;}
function libraryResponse(response){
 if(!response || !Number.isSafeInteger(response.revision) || response.revision<0)throw Error('The service returned invalid folder organization.');
 return {revision:response.revision,library:Library.validate(response.library)};
}
function adoptLibrary(response){
 const parsed=libraryResponse(response);state.library={...state.library,snapshot:parsed.library,revision:parsed.revision,authority:'server'};libraryRuntime.ready=true;
 libraryRuntime.cacheFailed=!save();
 if(libraryRuntime.cacheFailed)libraryMessage('Folders saved on the server. Browser caching failed; reconnect before organizing again after a reload.');
 if(libraryRuntime.folderId && !parsed.library.folders.some(f=>f.id===libraryRuntime.folderId)){libraryRuntime.folderId=null;libraryRuntime.view='folder';}
}
function queueLibrary(work){
 const scope=libraryScope(),runtime=scope.runtime;runtime.busy++;
 const task=runtime.chain.catch(()=>{}).then(async()=>{if(!libraryActive(scope))return null;return work(scope);});
 runtime.chain=task.catch(()=>{});
 return task.finally(()=>{runtime.busy--;if(libraryActive(scope))renderLibrary();});
}
function loadTeacherLibrary({rejectAuth=false}={}){
 if(!libraryEnabled() || libraryStandalone())return Promise.resolve(null);
 if(libraryRuntime.loading)return libraryRuntime.loading;
 const runtime=libraryRuntime;
 const task=queueLibrary(async scope=>{
  try{
   const response=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));if(!libraryActive(scope))return null;
   if(state.library.authority==='restored'){runtime.restoredServer=response;libraryMessage('Organization restored on this device. Review it before saving to this account.');return state.library;}
   adoptLibrary(response);if(!runtime.proposal)libraryMessage('Folders are up to date.');return state.library;
  }catch(error){if(libraryActive(scope)){runtime.ready=false;libraryMessage(error.status===404?'Folder organization requires the updated service. Cached folders are still available.':'Folders could not reload. '+error.message);}if(rejectAuth && (error.status===401 || error.status===403))throw error;return null;}
 });
 runtime.loading=task;return task.finally(()=>{if(runtime.loading===task)runtime.loading=null;});
}
async function putLibrarySnapshot(scope,candidate,expectedRevision){
 try{return libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token,method:'PUT',body:{expectedRevision,library:candidate}}));}
 catch(error){
  if(!libraryActive(scope))return null;
  if(error.status && error.status!==409)throw error;
  let current;
  try{current=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));}
  catch{scope.runtime.ready=false;const uncertain=Error('Could not confirm the folder change. Reconnect and check before retrying.');uncertain.libraryUncertain=true;throw uncertain;}
  if(!libraryActive(scope))return null;
  if(Library.equal(current.library,candidate))return current;
  if(state.library.authority==='restored')scope.runtime.restoredServer=current;else adoptLibrary(current);
  throw Error('Folders changed in another browser. Review the current folders, then retry your change.');
 }
}
function saveTeacherLibrary(operation){
 return queueLibrary(async scope=>{
  let candidate,baseRevision,attempted=false;
  try{
   if(scope.runtime.proposal && scope.runtime.proposal.operation!==operation)throw Error('Review or dismiss the unfinished folder change before making another change.');
   if(!libraryEnabled())throw Error('Sign in to organize your sets.');
   if(!libraryStandalone() && (!scope.runtime.ready || state.library.authority!=='server' || state.library.revision===null))throw Error('Reload folders, or finish reviewing restored organization, before making changes.');
   if(!libraryStandalone() && typeof navigator!=='undefined' && navigator.onLine===false)throw Error('You are offline. Reconnect before changing folders.');
   candidate=Library.apply(state.library.snapshot,operation);baseRevision=state.library.revision;
   if(libraryStandalone()){
    const previous=state.library;state.library={...previous,snapshot:candidate};if(!save()){state.library=previous;throw Error('Browser storage could not save this folder change.');}
   }else{
    attempted=true;const response=await putLibrarySnapshot(scope,candidate,baseRevision);if(!response || !libraryActive(scope))return false;adoptLibrary(response);
   }
   if(operation.type==='moveSets'){const ids=new Set(operation.setIds);state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>{const list=state.lists.find(l=>l.id===p.localId);return !list || !ids.has(librarySetId(list));});if(!save())scope.runtime.cacheFailed=true;}
   scope.runtime.proposal=null;libraryMessage('Folder organization saved.');return true;
  }catch(error){if(libraryActive(scope)){if(attempted)scope.runtime.proposal={operation,candidate,baseRevision,uncertain:!!error.libraryUncertain};libraryMessage(error.message);}return false;}
 });
}
function libraryDestination(){return libraryRuntime.view==='folder'?libraryRuntime.folderId:null;}
function libraryDestinationText(folderId){try{return ['My sets',...Library.path(state.library.snapshot,folderId).map(f=>f.name)].join(' › ');}catch{return 'Destination no longer available';}}
async function retryLibraryPlacement(list,folderId){
 if(!libraryEnabled() || !libraryStandalone() && (!libraryRuntime.ready || state.library.authority!=='server' || typeof navigator!=='undefined' && navigator.onLine===false)){libraryMessage('Reload folders or finish reviewing restored organization before retrying a private save or placement.');return false;}
 if(libraryRuntime.proposal){const op=libraryRuntime.proposal.operation;if(op.type==='moveSets' && op.setIds.includes(librarySetId(list)) && op.folderId===folderId)return retryLibraryChange();libraryMessage('Review or dismiss the unfinished folder change first.');return false;}
 if(libraryStandalone() || list.remoteVersion && !list.remoteConflict)return placeCreatedSets([list],folderId);
 return (await finishCreatedSet(list,folderId)).placementSaved;
}
function rememberPlacement(list,folderId){
 if(!libraryEnabled())return true;
 const previous=state.library.pendingPlacements;state.library.pendingPlacements=[...previous.filter(p=>p.localId!==list.id),{localId:list.id,folderId}];
 if(!save()){state.library.pendingPlacements=previous;libraryMessage('Browser storage could not preserve the folder destination. Export your set and retry saving.');return false;}return true;
}
async function placeCreatedSets(lists,folderId){
 if(!lists.length || !libraryEnabled())return true;const scope=libraryScope();
 const eligible=libraryStandalone()?lists:lists.filter(l=>Number.isSafeInteger(l.remoteVersion) && l.remoteVersion>0 && !l.remoteConflict);
 if(!eligible.length){libraryMessage('Set saved on this device. Save it privately before retrying folder placement.');return false;}
 const placed=await saveTeacherLibrary({type:'moveSets',setIds:eligible.map(librarySetId),folderId});
 if(!libraryActive(scope))return false;
 if(placed){const ids=new Set(eligible.map(l=>l.id));state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>!ids.has(p.localId));save();renderLibrary();}
 else libraryMessage('Set saved; folder placement needs retry. '+libraryRuntime.message);
 return placed && eligible.length===lists.length;
}
async function finishCreatedSet(list,folderId){
 const scope=libraryScope();if(!rememberPlacement(list,folderId))return {contentSaved:false,placementSaved:false};
 let submitted;
 try{
  submitted=outputPack(list,await loadVocabulary(list));if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};
  if(!libraryStandalone())await autosaveTeacherSet(list);
 }catch(error){
  if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};
  let confirmed=false;
  try{const saved=await service('/teacher/sets/'+encodeURIComponent(submitted.id),{root:scope.root,token:scope.token});if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};confirmed=JSON.stringify(saved.pack)===JSON.stringify(submitted);if(confirmed){list.remoteVersion=saved.pack.version;list.packId=saved.pack.id;save();}}
  catch{}
  if(!confirmed){libraryMessage('Set saved on this device; private save needs retry. '+error.message);return {contentSaved:false,placementSaved:false};}
  libraryMessage('Set saved privately; recordings may need retry. '+error.message);
 }
 if(!libraryActive(scope))return {contentSaved:false,placementSaved:false};
 return {contentSaved:true,placementSaved:await placeCreatedSets([list],folderId)};
}
async function selectLibrarySet(localId,open=false){
 const scope=libraryScope();if(typeof leaveTeacherSetWorkspace==='function' && !await leaveTeacherSetWorkspace()){$('list-select').value=listId;return false;}
 if(!libraryActive(scope) || !state.lists.some(l=>l.id===localId))return false;
 listId=localId;renderSetup();status('');
 if(open && entryPage==='teacher' && ai.role==='teacher' && ai.token)await showTeacherTools('workspace');
 return true;
}
function initLibraryResize(){
 if(entryPage!=='teacher' || !document.documentElement?.style)return;
 const handle=$('library-resizer'),root=document.documentElement,sidebar=$('teacher-sidebar');
 let preferred=null,drag=null;
 try{const saved=Number(localStorage.getItem('wordlab.library-width'));if(Number.isFinite(saved) && saved>=220 && saved<=560)preferred=saved;}catch{}
 const maximum=()=>Math.max(220,Math.min(560,root.clientWidth-480));
 const apply=()=>{
  const width=Math.round(Math.max(220,Math.min(maximum(),preferred ?? (root.clientWidth<=1350?240:280))));
  root.style.setProperty('--library-width',width+'px');
  handle.setAttribute('aria-valuemin','220');handle.setAttribute('aria-valuemax',String(maximum()));handle.setAttribute('aria-valuenow',String(width));
 };
 const choose=width=>{preferred=Math.round(Math.max(220,Math.min(maximum(),width)));apply();try{localStorage.setItem('wordlab.library-width',String(preferred));}catch{}};
 handle.onkeydown=event=>{
  const width=sidebar.getBoundingClientRect().width;
  const next={ArrowLeft:width-20,ArrowRight:width+20,Home:220,End:maximum()}[event.key];
  if(next===undefined)return;event.preventDefault();choose(next);
 };
 handle.onpointerdown=event=>{
  if(event.button!==0)return;event.preventDefault();
  drag={id:event.pointerId,x:event.clientX,width:sidebar.getBoundingClientRect().width};handle.setPointerCapture(event.pointerId);document.body.classList.toggle('library-resizing',true);
 };
 handle.onpointermove=event=>{if(drag?.id===event.pointerId)choose(drag.width+event.clientX-drag.x);};
 const finish=event=>{if(drag?.id!==event.pointerId)return;drag=null;document.body.classList.toggle('library-resizing',false);};
 handle.onpointerup=event=>{finish(event);handle.releasePointerCapture(event.pointerId);};handle.onpointercancel=finish;handle.onlostpointercapture=finish;
 globalThis.addEventListener?.('resize',apply);apply();
}
function initLibraryUI(){
 if(entryPage==='student')return;
 initLibraryResize();
 document.addEventListener?.('pointerdown',event=>{if(!$('library-context-menu').contains(event.target))closeLibraryContext();});
 document.addEventListener?.('keydown',event=>{if(event.key==='Escape')closeLibraryContext(true);});
 globalThis.addEventListener?.('resize',()=>closeLibraryContext());
 document.addEventListener?.('scroll',()=>closeLibraryContext(),true);
 for(const action of ['rename','move','new-subfolder','color','delete'])$('library-context-'+action).onclick=()=>runLibraryContextAction(action);
 $('library-context-menu').onkeydown=event=>{
  const items=[...$('library-context-menu').querySelectorAll('[role=menuitem]')].filter(item=>!item.hidden && !item.disabled),index=items.indexOf(document.activeElement);
  let next;if(event.key==='ArrowDown')next=(index+1)%items.length;else if(event.key==='ArrowUp')next=(index-1+items.length)%items.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=items.length-1;
  if(next!==undefined && items.length){event.preventDefault();items[next].focus();}else if(event.key==='Tab')closeLibraryContext(true);
 };
 $('library-set-up').onclick=()=>shiftLibrarySet(listId,-1);
 $('library-set-down').onclick=()=>shiftLibrarySet(listId,1);
 $('library-folder-up').onclick=()=>shiftLibraryFolder(libraryRuntime.folderId,-1);
 $('library-folder-down').onclick=()=>shiftLibraryFolder(libraryRuntime.folderId,1);
 $('library-color-cancel').onclick=()=>$('library-color-dialog').close();
 $('library-color-form').onsubmit=event=>{event.preventDefault();return saveLibraryFolderColor($('library-color-value').value);};
 $('library-color-reset').onclick=()=>saveLibraryFolderColor(null);
 $('library-color-dialog').addEventListener('close',()=>{const draft=libraryRuntime.colorDraft;libraryRuntime.colorDraft=null;if(draft?.opener?.isConnected)draft.opener.focus();});
 $('library-new-subfolder').onclick=()=>openLibraryFolder(null,libraryRuntime.folderId);
 $('library-rename-folder').onclick=()=>openLibraryFolder(libraryRuntime.folderId);
 $('library-move-folder').onclick=()=>openLibraryMove({type:'folder',id:libraryRuntime.folderId});
 $('library-delete-folder').onclick=()=>deleteLibraryFolder(libraryRuntime.folderId);
 window.addEventListener('focus',()=>{if(document.visibilityState!=='hidden' && !libraryRuntime.proposal && !libraryRuntime.busy && !libraryRuntime.deleting)void loadTeacherLibrary();});
 $('library-search').oninput=()=>{libraryRuntime.query=$('library-search').value;libraryRuntime.checkedLocalIds.clear();renderLibrary();};
 if($('library-select-sets'))$('library-select-sets').onclick=()=>{if(libraryRuntime.deleting)return;libraryRuntime.selecting=!libraryRuntime.selecting;libraryRuntime.checkedLocalIds.clear();renderLibrary();};
 $('library-new-folder').onclick=()=>openLibraryFolder();
 $('library-reload').onclick=()=>void loadTeacherLibrary();
 $('library-move-selected').onclick=()=>openLibraryMove({type:'sets',localIds:librarySelectedIds()});
 $('library-delete-selected').onclick=()=>deleteLibrarySelection();
 $('library-retry').onclick=()=>retryLibraryChange();
 $('library-dismiss').onclick=()=>{libraryRuntime.proposal=null;libraryMessage('Unfinished folder change dismissed.');renderLibrary();};
 $('library-folder-cancel').onclick=()=>$('library-folder-dialog').close();
 $('library-folder-dialog').addEventListener('close',()=>{if(libraryRuntime.opener?.isConnected)libraryRuntime.opener.focus();});
 $('library-move-cancel').onclick=()=>$('library-move-dialog').close();
 $('library-move-dialog').addEventListener('close',()=>{if(libraryRuntime.opener?.isConnected)libraryRuntime.opener.focus();});
 $('library-folder-form').onsubmit=async event=>{
  event.preventDefault();const runtime=libraryRuntime,draft=runtime.folderDraft;if(!draft || runtime.busy)return;
  const operation=draft.id?{type:'renameFolder',id:draft.id,name:$('library-folder-name').value}:{type:'createFolder',id:'f_'+newListId(),parentId:draft.parentId,name:$('library-folder-name').value};
  $('library-folder-error').textContent='';
  if(!await saveTeacherLibrary(operation)){if(runtime===libraryRuntime)$('library-folder-error').textContent=runtime.message;return;}
  if(runtime!==libraryRuntime)return;if(!draft.id && draft.parentId)runtime.expandedFolderIds.add(draft.parentId);$('library-folder-dialog').close();renderLibrary();
  if(draft.fromMove){openLibraryMove(runtime.moveTarget);$('library-move-destination').value=operation.id;}
  else $('library-search').focus();
 };
 $('library-move-new').onclick=()=>{$('library-move-dialog').close();openLibraryFolder(null,null,true);};
 $('library-move-form').onsubmit=async event=>{
  event.preventDefault();const runtime=libraryRuntime,target=runtime.moveTarget;if(!target || runtime.busy)return;const destination=$('library-move-destination').value || null;
  if(await saveLibraryMove(target,destination)){
   if(runtime!==libraryRuntime)return;$('library-move-dialog').close();renderLibrary();$('library-search').focus();
  }else if(runtime===libraryRuntime)$('library-move-error').textContent=runtime.message;
 };
 $('library-save-restored').onclick=()=>void reviewRestoredLibrary();
 $('library-restore-cancel').onclick=()=>$('library-restore-dialog').close();
 $('library-restore-form').onsubmit=async event=>{event.preventDefault();const preview=libraryRuntime.restorePreview;if(!preview)return;preview.confirmed=true;if(await saveRestoredLibrary(preview))$('library-restore-dialog').close();else{$('library-restore-dialog').close();libraryRuntime.restorePreview=null;}};
 $('library-export-recovery').onclick=()=>{download('WordLab device recovery.json',JSON.stringify({kind:'wordlab-device-recovery',v:1,state,folderRecoveryCopies:Object.fromEntries(Object.keys(localStorage).filter(key=>key.startsWith(KEY+'.library.restore-recovery.')).map(key=>[key,localStorage.getItem(key)]))}),'application/json');};
 $('library-use-server').onclick=async()=>{
  const scope=libraryScope();if(!confirm('Use saved server folders instead of this restored organization? A recovery copy will be kept on this device.'))return;
  try{const response=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));if(!libraryActive(scope))return;localStorage.setItem(KEY+'.library.restore-recovery.'+Date.now(),JSON.stringify(state.library));adoptLibrary(response);libraryMessage('Using saved server folders.');renderLibrary();}catch(error){if(libraryActive(scope))libraryMessage(error.message);}
 };
}
function libraryMutable(){const runtime=libraryRuntime;return libraryEnabled() && !runtime.busy && !runtime.deleting && !runtime.proposal && (libraryStandalone() || runtime.ready && state.library.authority==='server');}
function librarySelectedIds(){return libraryRuntime.checkedLocalIds.size?[...libraryRuntime.checkedLocalIds]:state.lists.some(list=>list.id===listId)?[listId]:[];}
function libraryFolderEmpty(id){return !state.library.snapshot.folders.some(folder=>folder.parentId===id) && !Object.values(state.library.snapshot.placements).includes(id);}
async function deleteLibraryFolder(id){
 const scope=libraryScope(),folder=state.library.snapshot.folders.find(folder=>folder.id===id);
 if(!folder || !libraryMutable() || !libraryFolderEmpty(id))return;
 if(confirm('Delete empty folder “'+folder.name+'”? Sets are never deleted by this action.') && await saveTeacherLibrary({type:'deleteFolder',id}) && libraryActive(scope))$('library-search').focus();
}
async function runLibraryContextAction(action){
 const context=libraryRuntime.context;closeLibraryContext(true);
 if(!context || !libraryActive(context.scope) || context.revision!==state.library.revision || !libraryMutable())return;
 const target=context.target;
 if(action==='move')openLibraryMove(target);
 else if(action==='color' && target.type==='folder')openLibraryFolderColor(target.id,context.opener);
 else if(action==='new-subfolder' && target.type==='folder')openLibraryFolder(null,target.id);
 else if(action==='rename'){
  if(target.type==='folder')openLibraryFolder(target.id);
  else if(await selectLibrarySet(target.localIds[0]) && libraryActive(context.scope) && libraryMutable()){
   const list=state.lists.find(list=>list.id===target.localIds[0]);if(list)openListEditor(list,true);
  }
 }else if(action==='delete'){
  if(target.type==='folder')await deleteLibraryFolder(target.id);else await deleteLibrarySelection(target.localIds);
 }
}
function closeLibraryContext(restoreFocus=false){
 const context=libraryRuntime.context;libraryRuntime.context=null;$('library-context-menu').hidden=true;
 if(restoreFocus && context?.opener.isConnected)context.opener.focus();
}
function bindLibraryContext(node,target){
 node.oncontextmenu=event=>{
  event.preventDefault();clearLibraryDrag();closeLibraryContext();
  const scope=libraryScope(),runtime=scope.runtime;if(!libraryMutable())return;
  runtime.context={target,scope,revision:state.library.revision,opener:node};
  const name=target.type==='folder'?state.library.snapshot.folders.find(folder=>folder.id===target.id)?.name:state.lists.find(list=>list.id===target.localIds[0])?.name;
  const menu=$('library-context-menu');$('library-context-name').textContent=name || '';menu.setAttribute('aria-label','Actions for '+name);
  $('library-context-new-subfolder').hidden=target.type!=='folder';$('library-context-color').hidden=target.type!=='folder';
  $('library-context-delete').disabled=target.type==='folder' && !libraryFolderEmpty(target.id);menu.hidden=false;
  const box=menu.getBoundingClientRect(),viewport=document.documentElement,anchor=node.getBoundingClientRect();
  const x=event.clientX || anchor.left,y=event.clientY || anchor.bottom;
  menu.style.left=Math.max(8,Math.min(x,viewport.clientWidth-box.width-8))+'px';menu.style.top=Math.max(8,Math.min(y,viewport.clientHeight-box.height-8))+'px';
  $('library-context-rename').focus();
 };
 node.onkeydown=event=>{
  if(event.key==='ContextMenu' || event.key==='F10' && event.shiftKey)node.oncontextmenu(event);
  else if(event.key==='Escape' && libraryRuntime.drag?.node===node){event.preventDefault();clearLibraryDrag();}
 };
}
function libraryDropTarget(x,y){
 const hit=document.elementFromPoint(x,y);
 if(!hit || hit.closest('#teacher-library-search-slot,#teacher-library-actions,#library-management,#teacher-library-footer'))return null;
 const row=hit.closest('[data-library-drop]');return row?.getAttribute('data-library-drop')===''?$('library-drop-root'):row;
}
function showLibraryDragPreview(x,y){
 const preview=$('library-drag-preview'),target=libraryRuntime.drag.target;
 $('library-drag-name').textContent=target.type==='folder'?state.library.snapshot.folders.find(folder=>folder.id===target.id)?.name || 'Folder':state.lists.find(list=>list.id===target.localIds[0])?.name || 'Set';
 preview.setAttribute('data-kind',target.type);$('library-drag-folder-icon').style.color=target.type==='folder'?state.library.snapshot.folders.find(folder=>folder.id===target.id)?.color || '':'';preview.hidden=false;
 const box=preview.getBoundingClientRect(),viewport=document.documentElement;
 preview.style.left=Math.max(8,Math.min(x+16,viewport.clientWidth-box.width-8))+'px';preview.style.top=Math.max(8,Math.min(y+16,viewport.clientHeight-box.height-8))+'px';
}
function openLibraryFolderColor(id,opener){
 const folder=state.library.snapshot.folders.find(folder=>folder.id===id);if(!folder)return;
 libraryRuntime.colorDraft={id,scope:libraryScope(),revision:state.library.revision,opener};
 $('library-color-title').textContent='Color: '+folder.name;$('library-color-value').value=folder.color || '#4f46e5';$('library-color-error').textContent='';$('library-color-dialog').showModal();$('library-color-value').focus();
}
async function saveLibraryFolderColor(color){
 const draft=libraryRuntime.colorDraft;if(!draft || !libraryActive(draft.scope))return;
 if(draft.revision!==state.library.revision || !libraryMutable()){$('library-color-error').textContent='Folders changed. Close this dialog and try again.';return;}
 if(await saveTeacherLibrary({type:'setFolderColor',id:draft.id,color}) && libraryActive(draft.scope)){$('library-color-dialog').close();renderLibrary();($('library-folder-toggle-'+draft.id) || $('library-search')).focus();}
 else if(libraryActive(draft.scope))$('library-color-error').textContent=libraryRuntime.message;
}
function libraryOrderedSets(folderId){return Library.sortSets(state.library.snapshot,state.lists.filter(list=>Library.folderOf(state.library.snapshot,librarySetId(list))===folderId),librarySetId);}
async function shiftLibrarySet(id,direction){
 if(!libraryMutable())return;const scope=libraryScope(),list=state.lists.find(list=>list.id===id);if(!list)return;
 const folderId=Library.folderOf(state.library.snapshot,librarySetId(list)),ids=libraryOrderedSets(folderId).map(librarySetId),index=ids.indexOf(librarySetId(list)),next=index+direction;if(next<0 || next>=ids.length)return;
 [ids[index],ids[next]]=[ids[next],ids[index]];
 if(await saveTeacherLibrary({type:'reorderSets',folderId,setIds:ids}) && libraryActive(scope))renderLibrary();
}
async function shiftLibraryFolder(id,direction){
 if(!libraryMutable())return;const scope=libraryScope(),folder=state.library.snapshot.folders.find(folder=>folder.id===id);if(!folder)return;
 const ids=Library.sortFolders(state.library.snapshot,state.library.snapshot.folders.filter(row=>row.parentId===folder.parentId)).map(row=>row.id),index=ids.indexOf(id),next=index+direction;if(next<0 || next>=ids.length)return;
 [ids[index],ids[next]]=[ids[next],ids[index]];
 if(await saveTeacherLibrary({type:'reorderFolders',parentId:folder.parentId,folderIds:ids}) && libraryActive(scope))renderLibrary();
}
function libraryReorderAt(x,y,drag){
 if(!libraryDragActive(drag))return null;
 if(drag.target.type==='sets'){
  const row=document.elementFromPoint(x,y)?.closest('.library-tree-set');if(!row)return null;
  const snapshot=state.library.snapshot,source=state.lists.find(list=>list.id===drag.target.localIds[0]),target=state.lists.find(list=>librarySetId(list)===row.getAttribute('data-library-set-id')),box=row.getBoundingClientRect(),position=y<box.top+box.height/2?'before':'after';
  if(!source || !target || source.id===target.id || libraryRuntime.view==='all' && !libraryRuntime.query)return {row,position,operation:null};
  const folderId=Library.folderOf(snapshot,librarySetId(source));if(Library.folderOf(snapshot,librarySetId(target))!==folderId)return {row,position,operation:null};
  const ids=libraryOrderedSets(folderId).map(librarySetId).filter(id=>id!==librarySetId(source)),index=ids.indexOf(librarySetId(target))+(position==='after'?1:0);ids.splice(index,0,librarySetId(source));
  return {row,position,operation:{type:'reorderSets',folderId,setIds:ids}};
 }
 if(drag.target.type!=='folder')return null;
 const row=document.elementFromPoint(x,y)?.closest('.library-folder-row');if(!row)return null;
 const box=row.getBoundingClientRect(),edge=Math.min(10,box.height/3),position=y<=box.top+edge?'before':y>=box.bottom-edge?'after':null;if(!position)return null;
 const snapshot=state.library.snapshot,source=snapshot.folders.find(folder=>folder.id===drag.target.id),target=snapshot.folders.find(folder=>folder.id===row.getAttribute('data-library-drop'));
 if(!source || !target || source.id===target.id || source.parentId!==target.parentId)return {row,operation:null,position};
 const ids=Library.sortFolders(snapshot,snapshot.folders.filter(folder=>folder.parentId===source.parentId)).map(folder=>folder.id).filter(id=>id!==source.id),index=ids.indexOf(target.id)+(position==='after'?1:0);ids.splice(index,0,source.id);
 return {row,position,operation:{type:'reorderFolders',parentId:source.parentId,folderIds:ids}};
}
function libraryMoveOperation(target,destination){
 if(target.type==='folder'){
  if(!state.library.snapshot.folders.some(f=>f.id===target.id))throw Error('This folder is unavailable.');
  return {type:'moveFolder',id:target.id,parentId:destination};
 }
 const lists=state.lists.filter(l=>target.localIds.includes(l.id));
 if(!lists.length || lists.length!==target.localIds.length)throw Error('This set is unavailable.');
 if(!libraryStandalone() && lists.some(l=>!l.remoteVersion || l.remoteConflict))throw Error('Save these sets privately before moving them. Use Retry beside any pending set.');
 return {type:'moveSets',setIds:lists.map(librarySetId),folderId:destination};
}
async function saveLibraryMove(target,destination){
 const scope=libraryScope();let operation;
 try{operation=libraryMoveOperation(target,destination);}catch(error){libraryMessage(error.message);return false;}
 if(!await saveTeacherLibrary(operation) || !libraryActive(scope))return false;
 if(target.type==='sets'){
  const ids=new Set(target.localIds);state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>!ids.has(p.localId));save();
 }
 scope.runtime.checkedLocalIds.clear();return true;
}
function clearLibraryDrag(runtime=libraryRuntime){
 const drag=runtime.drag;
 for(const node of runtime.dragHighlights || [])for(const name of ['is-drop-target','is-drop-before','is-drop-after'])node.classList.toggle(name,false);
 drag?.node.classList.toggle('is-dragging',false);runtime.dragHighlights=new Set();runtime.drag=null;
 $('library-drop-root').hidden=true;$('library-drag-preview').hidden=true;if(drag?.started)document.body?.classList.toggle('library-dragging',false);
 if(drag?.node.hasPointerCapture?.(drag.pointerId))drag.node.releasePointerCapture(drag.pointerId);
}
function libraryDragActive(drag){return !!drag?.started && libraryActive(drag.scope) && drag.revision===state.library.revision && drag.snapshot===state.library.snapshot && libraryMutable();}
function libraryDropAllowed(destination,drag=libraryRuntime.drag){
 if(!libraryDragActive(drag))return false;
 try{
  const operation=libraryMoveOperation(drag.target,destination),snapshot=state.library.snapshot;
  if(operation.type==='moveFolder'){
   const folder=snapshot.folders.find(f=>f.id===operation.id);
   if(folder.parentId===destination || Library.path(snapshot,destination).some(f=>f.id===operation.id))return false;
  }else if(operation.setIds.every(id=>Library.folderOf(snapshot,id)===destination))return false;
  return true;
 }catch{return false;}
}
function bindLibraryDrag(node,target,mutable){
 node.draggable=false;node.setAttribute('data-library-draggable',String(mutable));if(!node.title)node.title='Drag to move, or use Library actions → Move';
 let skipClick=false;const activate=node.onclick;
 node.onclick=event=>{if(skipClick && event?.detail!==0){skipClick=false;event?.preventDefault();return;}skipClick=false;return activate(event);};
 node.onpointerdown=event=>{
  if(event.button!==0 || event.isPrimary===false || event.pointerType==='touch')return;
  const scope=libraryScope(),runtime=scope.runtime;closeLibraryContext();clearLibraryDrag(runtime);skipClick=false;
  if(!mutable || runtime.busy || runtime.deleting || runtime.proposal)return;
  runtime.drag={target,scope,node,pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:false,revision:state.library.revision,snapshot:state.library.snapshot};
  node.setPointerCapture(event.pointerId);
 };
 node.onpointermove=event=>{
  const drag=libraryRuntime.drag;if(drag?.node!==node || drag.pointerId!==event.pointerId)return;
  if(!drag.started && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<6)return;
  event.preventDefault();drag.started=true;skipClick=true;showLibraryDragPreview(event.clientX,event.clientY);$('library-drop-root').hidden=false;node.classList.toggle('is-dragging',true);document.body?.classList.toggle('library-dragging',true);
  for(const row of libraryRuntime.dragHighlights)for(const name of ['is-drop-target','is-drop-before','is-drop-after'])row.classList.toggle(name,false);libraryRuntime.dragHighlights.clear();
  const reorder=libraryReorderAt(event.clientX,event.clientY,drag);
  if(reorder){if(reorder.operation){reorder.row.classList.toggle(reorder.position==='before'?'is-drop-before':'is-drop-after',true);libraryRuntime.dragHighlights.add(reorder.row);}return;}
  const row=libraryDropTarget(event.clientX,event.clientY);
  if(row && libraryDropAllowed(row.getAttribute('data-library-drop') || null,drag)){row.classList.toggle('is-drop-target',true);libraryRuntime.dragHighlights.add(row);}
 };
 node.onpointerup=async event=>{
  const drag=libraryRuntime.drag;if(drag?.node!==node || drag.pointerId!==event.pointerId)return;
  const reorder=libraryReorderAt(event.clientX,event.clientY,drag),row=libraryDropTarget(event.clientX,event.clientY),destination=row?.getAttribute('data-library-drop') || null,valid=reorder?!!reorder.operation:!!row && libraryDropAllowed(destination,drag);
  if(drag.started){event.preventDefault();event.stopPropagation();}clearLibraryDrag();if(!valid)return;
  if((reorder?await saveTeacherLibrary(reorder.operation):await saveLibraryMove(drag.target,destination)) && libraryActive(drag.scope)){
   if(!reorder)for(const folder of Library.path(state.library.snapshot,destination))libraryRuntime.expandedFolderIds.add(folder.id);
   renderLibrary();$('library-search').focus();
  }
 };
 const cancel=event=>{if(libraryRuntime.drag?.node===node && libraryRuntime.drag.pointerId===event.pointerId)clearLibraryDrag();};
 node.onpointercancel=cancel;node.onlostpointercapture=cancel;
}
function bindLibraryDrop(node,destination){node.setAttribute('data-library-drop',destination || '');}
function libraryLabel(list){const folderId=Library.folderOf(state.library.snapshot,librarySetId(list));return [...(folderId?Library.path(state.library.snapshot,folderId).map(f=>f.name):[]),list.name].join(' › ');}
function libraryViewRows(){
 const runtime=libraryRuntime,snapshot=state.library.snapshot,query=runtime.query.normalize('NFC').trim().toLowerCase();
 const matches=name=>!query || name.normalize('NFC').toLowerCase().includes(query);
 const folders=snapshot.folders.filter(f=>matches(f.name) && (query || runtime.view==='folder' && f.parentId===runtime.folderId));
 const lists=state.lists.filter(l=>matches(l.name) && (query || runtime.view==='all' || runtime.view==='unfiled' && !Library.folderOf(snapshot,librarySetId(l)) || runtime.view==='folder' && (Library.folderOf(snapshot,librarySetId(l)) || null)===runtime.folderId));
 const collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'}),compare=(a,b)=>collator.compare(a.name,b.name) || (a.id<b.id?-1:a.id>b.id?1:0);
 return {folders:Library.sortFolders(snapshot,folders),lists:!query && runtime.view!=='all'?Library.sortSets(snapshot,lists,librarySetId):lists.sort(compare)};
}
function libraryTreeRows(){
 const runtime=libraryRuntime,snapshot=state.library.snapshot,query=runtime.query.normalize('NFC').trim().toLowerCase();
 const matches=name=>!query || name.normalize('NFC').toLowerCase().includes(query);
 const collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'}),compare=(a,b)=>collator.compare(a.name,b.name) || (a.id<b.id?-1:a.id>b.id?1:0);
 if(!query && runtime.view!=='folder')return {folders:[],lists:runtime.view==='all'?state.lists.slice().sort(compare):libraryOrderedSets(null)};
 const folders=new Map(),lists=new Map();
 for(const folder of snapshot.folders){if(!folders.has(folder.parentId))folders.set(folder.parentId,[]);folders.get(folder.parentId).push(folder);}
 for(const list of state.lists){const parentId=Library.folderOf(snapshot,librarySetId(list)) || null;if(!lists.has(parentId))lists.set(parentId,[]);lists.get(parentId).push(list);}
 const children=parentId=>({
  folders:Library.sortFolders(snapshot,folders.get(parentId)||[]).map(folder=>({folder,children:children(folder.id),expanded:!!query || runtime.expandedFolderIds.has(folder.id)})).filter(row=>matches(row.folder.name) || row.children.folders.length || row.children.lists.length),
  lists:Library.sortSets(snapshot,(lists.get(parentId)||[]).filter(list=>matches(list.name)),librarySetId)
 });
 return children(null);
}
function renderLibraryTree(host,mutable){
 const scope=libraryScope(),runtime=scope.runtime,snapshot=state.library.snapshot;
 const renderSets=(parent,lists)=>{
  for(const list of lists){
   const row=libraryNode('li',undefined,'library-row library-tree-set'+(list.id===listId?' is-selected':''));row.setAttribute('data-library-set-id',librarySetId(list));
   if(runtime.selecting){const checkbox=libraryNode('input');checkbox.type='checkbox';checkbox.id='library-check-'+list.id;checkbox.checked=runtime.checkedLocalIds.has(list.id);checkbox.disabled=!!runtime.deleting;checkbox.setAttribute('aria-label','Select set '+libraryLabel(list));checkbox.onchange=()=>{checkbox.checked?runtime.checkedLocalIds.add(list.id):runtime.checkedLocalIds.delete(list.id);renderLibrary();$('library-check-'+list.id)?.focus();};row.append(checkbox);}
   const button=libraryButton(list.name,async()=>{
    if(!await selectLibrarySet(list.id,true) || !libraryActive(scope))return;
    runtime.folderId=Library.folderOf(snapshot,librarySetId(list)) || null;runtime.view='folder';runtime.query='';$('library-search').value='';
    for(const folder of Library.path(snapshot,runtime.folderId))runtime.expandedFolderIds.add(folder.id);
    renderLibrary();
   });button.className='library-item-name ghost';button.disabled=!!runtime.deleting;button.setAttribute('aria-current',list.id===listId?'page':'false');
   const icon=libraryNode('span','▤','library-document-icon'),label=libraryNode('span',list.name);icon.setAttribute('aria-hidden','true');
   if(runtime.view==='all' && !runtime.query)label.append(libraryNode('br'),libraryNode('span',libraryLabel(list),'hint library-path'));
   button.replaceChildren(icon,label);bindLibraryDrag(button,{type:'sets',localIds:[list.id]},mutable);row.append(button);
   bindLibraryContext(button,{type:'sets',localIds:[list.id]});parent.append(row);
  }
 };
 const render=(parent,rows)=>{
  if(parent!==host)renderSets(parent,rows.lists);
  for(const {folder,children,expanded} of rows.folders){
   const item=libraryNode('li',undefined,'library-tree-folder'),row=libraryNode('div',undefined,'library-row library-folder-row'+(runtime.folderId===folder.id?' is-selected':''));
   const toggle=libraryButton('',()=>{if(runtime.deleting)return;runtime.folderId=folder.id;runtime.view='folder';runtime.expandedFolderIds.has(folder.id)?runtime.expandedFolderIds.delete(folder.id):runtime.expandedFolderIds.add(folder.id);renderLibrary();$('library-folder-toggle-'+folder.id)?.focus();});
   toggle.className='library-folder-toggle';toggle.title=folder.name;toggle.id='library-folder-toggle-'+folder.id;toggle.disabled=!!runtime.deleting;toggle.setAttribute('aria-expanded',String(expanded));toggle.setAttribute('aria-label',(expanded?'Collapse ':'Expand ')+folder.name);toggle.setAttribute('aria-current',runtime.folderId===folder.id?'location':'false');
   const chevron=libraryNode('span',expanded?'▾':'▸','library-folder-chevron'),icon=libraryNode('span','▰','library-folder-icon');icon.style.color=folder.color || '';chevron.setAttribute('aria-hidden','true');icon.setAttribute('aria-hidden','true');toggle.append(chevron,icon,libraryNode('span',folder.name));bindLibraryDrag(toggle,{type:'folder',id:folder.id},mutable);bindLibraryDrop(row,folder.id);row.append(toggle);
   bindLibraryContext(toggle,{type:'folder',id:folder.id});bindLibraryDrop(item,folder.id);item.append(row);
   if(expanded){const nested=libraryNode('ul',undefined,'library-tree-children');render(nested,children);if(!children.folders.length && !children.lists.length)nested.append(libraryNode('li','This folder is empty.','hint library-empty'));item.append(nested);}
   parent.append(item);
  }
  if(parent===host)renderSets(parent,rows.lists);
 };
 bindLibraryDrop($('library-drop-root'),null);bindLibraryDrop($('teacher-sidebar'),null);
 const rows=libraryTreeRows();render(host,rows);
 if(!rows.folders.length && !rows.lists.length)host.append(libraryNode('li',runtime.query?'No sets or folders match your search.':runtime.view==='unfiled'?'All your sets are in folders.':'Create a set or import your first lesson.','hint library-empty'));
}
function libraryNode(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;}
function libraryButton(text,action,disabled=false){const button=libraryNode('button',text,'ghost small');button.type='button';button.onclick=action;button.disabled=disabled;return button;}
function navigateLibrary(folderId=null,view='folder'){
 if(libraryRuntime.deleting)return;
 if(!libraryStandalone() && view==='folder')for(const folder of Library.path(state.library.snapshot,folderId))libraryRuntime.expandedFolderIds.add(folder.id);
 libraryRuntime.folderId=folderId;libraryRuntime.view=view;libraryRuntime.query='';libraryRuntime.checkedLocalIds.clear();$('library-search').value='';renderLibrary();
}
function renderLibrary(){
 const region=$('library-browser');if(!region)return;region.hidden=!libraryEnabled();if(region.hidden)return;
 const runtime=libraryRuntime,snapshot=state.library.snapshot;
 const mutable=libraryMutable();
 $('library-new-folder').disabled=!mutable;$('library-move-selected').disabled=!mutable || !librarySelectedIds().length;
 $('library-delete-selected').disabled=!mutable || !runtime.checkedLocalIds.size;
 $('library-move-selected').hidden=!librarySelectedIds().length;
 $('library-delete-selected').hidden=!runtime.checkedLocalIds.size;
 $('library-delete-selected').textContent='Delete selected'+(runtime.checkedLocalIds.size?' ('+runtime.checkedLocalIds.size+')':'');
 $('library-search').disabled=!!runtime.deleting;
 $('library-move-selected').textContent=runtime.checkedLocalIds.size?'Move selected ('+runtime.checkedLocalIds.size+')':'Move selected set';
 const activeSet=state.lists.find(list=>list.id===listId),folder=snapshot.folders.find(folder=>folder.id===runtime.folderId);
 $('library-current-set').textContent=activeSet?'Selected set: '+activeSet.name:'';
 $('library-set-actions').hidden=!activeSet || runtime.view==='all' || !!runtime.query;const setSiblings=activeSet?libraryOrderedSets(Library.folderOf(snapshot,librarySetId(activeSet))):[],setIndex=setSiblings.findIndex(list=>list.id===activeSet?.id);
 $('library-set-up').disabled=!mutable || setIndex<=0;$('library-set-down').disabled=!mutable || setIndex<0 || setIndex===setSiblings.length-1;
 $('library-folder-actions').hidden=!folder;$('library-current-folder').textContent=folder?'Folder: '+folder.name:'';
 for(const id of ['library-new-subfolder','library-rename-folder','library-move-folder'])$(id).disabled=!mutable || !folder;
 $('library-delete-folder').disabled=!mutable || !folder || !libraryFolderEmpty(folder.id);
 const siblings=folder?Library.sortFolders(snapshot,snapshot.folders.filter(row=>row.parentId===folder.parentId)):[],folderIndex=siblings.findIndex(row=>row.id===folder?.id);
 $('library-folder-up').disabled=!mutable || folderIndex<=0;$('library-folder-down').disabled=!mutable || folderIndex<0 || folderIndex===siblings.length-1;
 $('library-reload').hidden=libraryStandalone();$('library-reload').disabled=!!runtime.busy || !!runtime.deleting;
 $('library-retry').hidden=!runtime.proposal;$('library-retry').disabled=!!runtime.busy;$('library-dismiss').hidden=!runtime.proposal;
 $('library-save-restored').hidden=state.library.authority!=='restored' || libraryStandalone();$('library-save-restored').disabled=!!runtime.busy;
 $('library-use-server').hidden=state.library.authority!=='restored' || libraryStandalone();
 const nav=$('library-navigation');nav.replaceChildren();
 for(const [label,view] of [['My sets','folder'],['All sets','all'],['Unfiled','unfiled']]){const button=libraryButton(label,()=>navigateLibrary(null,view));button.setAttribute('aria-current',runtime.view===view && runtime.folderId===null?'page':'false');nav.append(button);}
 const crumbs=$('library-breadcrumbs');crumbs.replaceChildren();crumbs.append(libraryButton('My sets',()=>navigateLibrary()));
 if(runtime.view==='folder' && runtime.folderId){
  try{for(const folder of Library.path(snapshot,runtime.folderId)){crumbs.append(libraryNode('span','›'));crumbs.append(libraryButton(folder.name,()=>navigateLibrary(folder.id)));}}
  catch{runtime.folderId=null;}
 }else if(runtime.view!=='folder')crumbs.append(libraryNode('span','› '+(runtime.view==='all'?'All sets':'Unfiled')));
 const selectSets=$('library-select-sets');if(selectSets){selectSets.disabled=!!runtime.deleting;selectSets.setAttribute('aria-pressed',String(runtime.selecting));selectSets.textContent=runtime.selecting?'Done selecting':'Select sets';}
 const host=$('library-items');host.replaceChildren();
 if(!libraryStandalone())renderLibraryTree(host,mutable);
 else {const rows=libraryViewRows();
 for(const folder of rows.folders){
  const row=libraryNode('li',undefined,'library-row'),name=libraryButton(folder.name,()=>{navigateLibrary(folder.id);$('library-search').focus();});name.className='library-item-name ghost';row.append(name);
  bindLibraryContext(name,{type:'folder',id:folder.id});
  if(runtime.query)row.append(libraryNode('span',Library.path(snapshot,folder.id).map(f=>f.name).join(' › '),'hint library-path'));
  host.append(row);
 }
 for(const list of rows.lists){
  const row=libraryNode('li',undefined,'library-row'),checkbox=libraryNode('input');checkbox.type='checkbox';checkbox.id='library-check-'+list.id;checkbox.checked=runtime.checkedLocalIds.has(list.id);checkbox.disabled=!!runtime.deleting;checkbox.setAttribute('aria-label','Select set '+libraryLabel(list));checkbox.onchange=()=>{checkbox.checked?runtime.checkedLocalIds.add(list.id):runtime.checkedLocalIds.delete(list.id);renderLibrary();$('library-check-'+list.id)?.focus();};
  const button=libraryButton(list.name,async()=>{if(await selectLibrarySet(list.id,true)){runtime.folderId=Library.folderOf(snapshot,librarySetId(list)) || null;runtime.view='folder';runtime.query='';$('library-search').value='';renderLibrary();}});button.className='library-item-name ghost';button.setAttribute('aria-current',list.id===listId?'page':'false');
  row.append(checkbox,button);if(runtime.query || runtime.view==='all')row.append(libraryNode('span',libraryLabel(list),'hint library-path'));if(list.id===listId)row.append(libraryNode('span','Open set','hint'));
  bindLibraryContext(button,{type:'sets',localIds:[list.id]});host.append(row);
 }
 if(!rows.folders.length && !rows.lists.length)host.append(libraryNode('li',runtime.query?'No sets or folders match your search.':state.lists.length || snapshot.folders.length?'This folder is empty. Create a set, import one, or move sets here.':'Create a set or import your first lesson.','hint library-empty'));
 }
 const pending=$('library-pending');pending.replaceChildren();
 for(const intent of state.library.pendingPlacements){const list=state.lists.find(l=>l.id===intent.localId);if(!list)continue;const row=libraryNode('div',undefined,'library-pending-row');row.append(libraryNode('span',list.name+': folder placement needs retry.'));
  row.append(libraryButton(list.remoteVersion?'Retry folder placement':'Retry private save',()=>void retryLibraryPlacement(list,intent.folderId),!mutable),libraryButton('Choose folder',()=>openLibraryMove({type:'sets',localIds:[list.id]}),!mutable));pending.append(row);}
 $('library-status').textContent=runtime.busy?'Saving or loading folders…':runtime.message || (libraryStandalone()?'Folders are saved on this device.':!runtime.ready?'Loading saved folders…':'Folders are private to your teacher account.');
 if(runtime.cacheFailed && !runtime.busy)$('library-status').textContent+=' Saved server changes could not be cached on this device. Export a backup before clearing browser data.';
}
function openLibraryFolder(id=null,parentId=libraryDestination(),fromMove=false){
 const folder=id && state.library.snapshot.folders.find(f=>f.id===id);if(folder)parentId=folder.parentId;libraryRuntime.folderDraft={id,parentId,fromMove};libraryRuntime.opener=document.activeElement;
 $('library-folder-title').textContent=id?'Rename folder':parentId?'New subfolder':'New folder';$('library-folder-parent').textContent='Location: '+(parentId?Library.path(state.library.snapshot,parentId).map(f=>f.name).join(' › '):'My sets');$('library-folder-name').value=folder?.name || '';$('library-folder-error').textContent='';$('library-folder-dialog').showModal();$('library-folder-name').focus();
}
function openLibraryMove(target){
 libraryRuntime.moveTarget=target;libraryRuntime.opener=document.activeElement;const select=$('library-move-destination');select.replaceChildren();
 const root=libraryNode('option','My sets');root.value='';select.append(root);
 for(const folder of state.library.snapshot.folders){const option=libraryNode('option',Library.path(state.library.snapshot,folder.id).map(f=>f.name).join(' › '));option.value=folder.id;option.disabled=target.type==='folder' && Library.path(state.library.snapshot,folder.id).some(f=>f.id===target.id);select.append(option);}
 select.value=libraryDestination() || '';if(select.selectedOptions?.[0]?.disabled)select.value='';$('library-move-error').textContent='';$('library-move-title').textContent=target.type==='folder'?'Move folder':'Move selected sets';$('library-move-dialog').showModal();select.focus();
}

function libraryForBackup(envelope,lists){
 const library=cleanLibraryState(envelope),counts=new Map();
 for(const list of lists){const id=librarySetId(list);counts.set(id,(counts.get(id)||0)+1);}
 if([...counts.values()].some(count=>count!==1))throw Error('Duplicate canonical set IDs make folder organization ambiguous. Export these sets individually.');
 for(const id of new Set([...Object.keys(library.snapshot.placements),...(library.snapshot.setOrder || [])])){
  if(!counts.has(id))throw Error('Some folder members are missing from this device. Export unsaved sets individually before recovering saved sets; keep browser data for recovery.');
  if(counts.get(id)!==1)throw Error('Duplicate canonical set IDs make the folder placement ambiguous. Export these sets individually.');
 }
 if(library.pendingPlacements.some(p=>!lists.some(l=>l.id===p.localId)))throw Error('A pending folder placement refers to a missing set.');
 return {...library,revision:null,authority:'restored'};
}
function librarySummary(snapshot,names){
 const lines=snapshot.folders.map(f=>'Folder: '+Library.path(snapshot,f.id).map(row=>row.name).join(' › '));
 for(const [id,name] of names){const folder=Library.folderOf(snapshot,id);lines.push((folder?Library.path(snapshot,folder).map(f=>f.name).join(' › '):'My sets')+' › '+name);}
 return lines.join('\n') || 'No folders or sets.';
}
async function reviewRestoredLibrary(){
 if(!libraryEnabled() || libraryStandalone() || state.library.authority!=='restored')return;
 const scope=libraryScope();
 try{
  const current=libraryResponse(await service('/teacher/library',{root:scope.root,token:scope.token}));if(!libraryActive(scope))return;
  const saved=await service('/teacher/sets',{root:scope.root,token:scope.token});if(!libraryActive(scope))return;
  const owned=new Map(saved.sets.map(row=>[row.pack.id,row.pack])),candidate=libraryForBackup(state.library,state.lists).snapshot;
  for(const id of Object.keys(candidate.placements)){
   const list=state.lists.find(l=>librarySetId(l)===id);if(!owned.has(id))throw Error('This account is missing set “'+(list?.name || id)+'”. Save or recover that set before uploading organization.');
   if(list.remoteConflict)throw Error('Resolve the saved-content conflict in “'+list.name+'” before uploading organization.');
   const pack=outputPack(list,await loadVocabulary(list));if(!libraryActive(scope))return;
   if(JSON.stringify(pack)!==JSON.stringify(owned.get(id)))throw Error('“'+list.name+'” differs from its private saved copy. Save or recover it before uploading organization.');
  }
  const names=new Map([...owned].map(([id,pack])=>[id,pack.name]));
  $('library-restore-current').value=librarySummary(current.library,names);$('library-restore-next').value=librarySummary(candidate,names);
  libraryRuntime.restorePreview={scope,current,revision:current.revision,library:candidate,confirmed:false};$('library-restore-dialog').showModal();$('library-restore-confirm').focus();
 }catch(error){if(libraryActive(scope))libraryMessage(error.message);}
}
function saveRestoredLibrary(preview){
 if(!preview?.confirmed || !libraryActive(preview.scope))return Promise.resolve(false);
 return queueLibrary(async scope=>{
  try{
   if(!libraryActive(preview.scope) || state.library.authority!=='restored' || !Library.equal(state.library.snapshot,preview.library))throw Error('The restored organization changed. Review it again.');
   const recoveryKey=KEY+'.library.restore-recovery.'+Date.now();localStorage.setItem(recoveryKey,JSON.stringify(preview.current));if(!libraryActive(scope))return false;
   const response=await putLibrarySnapshot(scope,preview.library,preview.revision);if(!response || !libraryActive(scope))return false;
   adoptLibrary(response);scope.runtime.restorePreview=null;libraryMessage('Restored organization saved. Previous folders are preserved on this device and included in '+(entryPage==='teacher'?'Teacher settings → Backups & offline':'Tools')+' → Export device recovery data.');return true;
  }catch(error){if(libraryActive(scope))libraryMessage('Organization was not replaced. '+error.message);return false;}
 });
}

async function retryLibraryChange(){
 const scope=libraryScope(),proposal=scope.runtime.proposal;if(!proposal)return false;
 if(proposal.uncertain || !scope.runtime.ready){
  await loadTeacherLibrary();if(!libraryActive(scope) || !scope.runtime.ready || scope.runtime.proposal!==proposal)return false;
  if(Library.equal(state.library.snapshot,proposal.candidate)){
   scope.runtime.proposal=null;
   if(proposal.operation.type==='moveSets'){const ids=new Set(proposal.operation.setIds);state.library.pendingPlacements=state.library.pendingPlacements.filter(p=>{const list=state.lists.find(l=>l.id===p.localId);return !list || !ids.has(librarySetId(list));});save();}
   libraryMessage('The previous folder change is already saved.');renderLibrary();return true;
  }
  proposal.uncertain=false;libraryMessage('Folders reloaded. Review the current tree, then choose Retry again to apply your change.');renderLibrary();return false;
 }
 const saved=await saveTeacherLibrary(proposal.operation);if(!libraryActive(scope))return false;
 if(saved){scope.runtime.checkedLocalIds.clear();renderLibrary();}return saved;
}

async function deleteLibrarySelection(localIds=null){
 const scope=libraryScope(),runtime=scope.runtime;
 if(!libraryEnabled() || runtime.busy || runtime.deleting || runtime.proposal || !libraryStandalone() && (!runtime.ready || state.library.authority!=='server' || navigator.onLine===false)){libraryMessage('Reload folders or finish the pending organization change before deleting sets.');return false;}
 const lists=state.lists.filter(list=>localIds?localIds.includes(list.id):runtime.checkedLocalIds.has(list.id));if(!lists.length)return false;
 runtime.deleting=true;let deleted=0;renderLibrary();
 try{
  if(!await leaveTeacherSetWorkspace() || !libraryActive(scope))return false;
  const ending=libraryStandalone()?'This deletes their words and learning progress on this device.':'This deletes their private saved copies, stops pending recordings, and clears their learning progress on this device. Published student links remain available.';
  if(!confirm('Delete '+lists.length+' selected set'+(lists.length===1?'':'s')+'?\n\n'+lists.map(list=>'• '+libraryLabel(list)).join('\n')+'\n\n'+ending))return false;
  for(const list of lists){
   if(!libraryActive(scope))return false;
   libraryMessage('Deleting sets… '+deleted+' of '+lists.length+' deleted.');renderLibrary();
   if(!await deleteTeacherSet(list) || !libraryActive(scope))return false;
   if(!libraryStandalone())deleted++;
   if(!removeLocalSet(list))throw Error(libraryStandalone()?'Browser storage could not save deletion. The set and its selection were kept. Reload before continuing.':'Browser storage could not save deletion cleanup. Reload before continuing; server deletions remain applied.');
   if(libraryStandalone())deleted++;
   runtime.checkedLocalIds.delete(list.id);
  }
  libraryMessage(deleted+' selected set'+(deleted===1?'':'s')+' deleted.');return true;
 }catch(error){if(libraryActive(scope))libraryMessage(deleted+' of '+lists.length+' sets deleted. Remaining sets are still selected. '+error.message);return false;}
 finally{runtime.deleting=false;if(libraryActive(scope)){renderSetup();renderLibrary();$('library-search').focus();}}
}
// @end
