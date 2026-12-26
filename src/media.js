// Media is kept in IndexedDB, partitioned by the active account. No image bytes in localStorage.
const mediaURLs=new Set();
const mediaPictures=new Map();
const mediaPictureLoads=new WeakMap(),mediaPictureNodes=new Set();
let mediaDatabase,mediaEpoch=0,termImport=null,imageViewerOrigin=null,imageViewerURL=null,mediaPreviewScope=null,mediaPictureObserver=null;
function mediaScope(){return typeof studentPreview!=='undefined' && studentPreview && mediaPreviewScope ? mediaPreviewScope : KEY.startsWith('spell.teacher:')?KEY:'student';}
function mediaDB(){
 if(!mediaDatabase)mediaDatabase=new Promise((resolve,reject)=>{
  if(typeof indexedDB==='undefined'){reject(Error('Images require browser storage. Enable IndexedDB and retry.'));return;}
  const request=indexedDB.open('WordLab images',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('images');
  request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();resolve(request.result);};
  request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('Close other WordLab tabs and retry image storage.'));
 }).catch(e=>{mediaDatabase=null;throw e;});
 return mediaDatabase;
}
async function mediaRecord(action,id,value,scope=mediaScope()) {
 const db=await mediaDB();return new Promise((resolve,reject)=>{
  const tx=db.transaction('images',action==='get'?'readonly':'readwrite'),store=tx.objectStore('images'),key=JSON.stringify([scope,id]);
  const request=action==='get'?store.get(key):action==='put'?store.put(value,key):store.delete(key);
  tx.oncomplete=()=>resolve(request.result);tx.onabort=()=>reject(tx.error || Error('Image storage is full or unavailable.'));
 });
}
function mediaObjectURL(blob){const url=URL.createObjectURL(blob);mediaURLs.add(url);return url;}
function releaseMediaURL(url){if(url && mediaURLs.delete(url))URL.revokeObjectURL(url);}
function resetMediaUI(){
 mediaEpoch++;termImport=null;mediaPreviewScope=null;
 for(const url of mediaURLs)URL.revokeObjectURL(url);mediaURLs.clear();mediaPictures.clear();mediaPictureNodes.clear();mediaPictureObserver?.disconnect();mediaPictureObserver=null;
 if($('terms-import-panel'))$('terms-import-panel').hidden=true;
 if($('image-viewer')?.open)$('image-viewer').close();
}
async function digestBlob(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');}

async function imageBlob(image,list,scope=mediaScope()) {
 const cached=await mediaRecord('get',image.id,undefined,scope);if(cached?.blob)return cached.blob;
 let path,root,token='';
 if(list?.sharedOrigin){root=list.sharedOrigin;path='/packs/'+encodeURIComponent(list.packId)+'/images/'+list.packVersion+'/'+image.id;token=ai.role==='class'?ai.token:'';}
 else if(ai.role==='teacher' && ai.token){root=ai.root;token=ai.token;path=teacherImagePath(image);}
 else throw Error('This image is not saved on this device. Connect to WordLab or import the complete ZIP.');
 const response=await fetch(root+'/api'+path,{headers:token?{Authorization:'Bearer '+token}:{},credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw Error('The image could not be loaded. Check your connection and retry.');
 const blob=await response.blob();
 if(blob.size!==image.size || await digestBlob(blob)!==image.hash)throw Error('The downloaded image did not match this vocabulary set.');
 await mediaRecord('put',image.id,{blob},scope);return blob;
}
function imageAnswerLeak(text,word){if(!word)return false;const escaped=word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp('(^|[^\\p{L}\\p{N}])'+escaped+'($|[^\\p{L}\\p{N}])','iu').test(text || '');}
function pictureButton(image,list,context='practice',word='') {
 for(const node of mediaPictureNodes)if(!node.isConnected){mediaPictureObserver?.unobserve(node);mediaPictureNodes.delete(node);}
 for(const [node,url]of mediaPictures)if(!node.isConnected){releaseMediaURL(url);mediaPictures.delete(node);}
 const button=document.createElement('button'),img=document.createElement('img'),retry=document.createElement('span');
 button.type='button';button.className='definition-picture';button.dataset.imageId=image.id;img.dataset.imageId=image.id;button.setAttribute('aria-label','Enlarge image');
 img.alt=context!=='teacher' && context!=='study' && imageAnswerLeak(image.alt,word)?'Vocabulary illustration':image.alt || 'Vocabulary illustration';img.width=image.width;img.height=image.height;img.loading='lazy';
 retry.className='hint';retry.textContent='Loading image...';button.append(img,retry);
 const epoch=mediaEpoch,scope=mediaScope();let url,blob;
 const load=async()=>{retry.textContent='Loading image...';try{blob=await imageBlob(image,list,scope);if(epoch!==mediaEpoch || !button.isConnected)return;releaseMediaURL(url);url=mediaObjectURL(blob);mediaPictures.set(button,url);img.src=url;retry.hidden=true;}catch(e){if(epoch!==mediaEpoch)return;retry.textContent='Image unavailable. Tap to retry.';}};
 button.onclick=()=>{if(!blob){load();return;}imageViewerOrigin=button;releaseMediaURL(imageViewerURL);imageViewerURL=mediaObjectURL(blob);$('image-viewer-image').src=imageViewerURL;$('image-viewer-image').alt=img.alt;$('image-viewer-credit').textContent=context==='teacher' || context==='study'?[image.credit,image.license,image.source].filter(Boolean).join(' - '):[image.credit,image.license].filter(text=>text && !imageAnswerLeak(text,word)).join(' - ');$('image-viewer').showModal();};
 // Loading starts once the card has been attached, including progressively rendered previews.
 mediaPictureNodes.add(button);
 if(typeof IntersectionObserver!=='undefined'){
  if(!mediaPictureObserver)mediaPictureObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){mediaPictureObserver.unobserve(entry.target);mediaPictureLoads.get(entry.target)?.();}},{rootMargin:'200px'});
  mediaPictureLoads.set(button,load);requestAnimationFrame(()=>{if(button.isConnected)mediaPictureObserver?.observe(button);});
 }else requestAnimationFrame(load);
 return button;
}
function definitionCard(row,text,{list,context='practice'}={}) {
 const card=document.createElement('div');card.className='definition-card';
 if(row.image && (context==='teacher' || MediaModel.show(list?.media,context)))card.append(pictureButton(row.image,list,context,row.word || row.term));
 else card.classList.add('without-picture');
 const body=document.createElement('div');body.className='definition-copy';body.append(text);card.append(body);return card;
}
function renderQuestionImage(entry,question) {
 const host=$('learning-picture');host.replaceChildren();
 const row=entry.session.records[question.recordIndex],context=entry.session.type==='test'?'test':'practice';
 const show=question.type!=='dictation' && row?.image && MediaModel.show(entry.session.media,context);
 host.hidden=!show;$('learning-definition-card').classList.toggle('without-picture',!show);
 if(show){const list=state.lists.find(l=>l.id===entry.listId);host.append(pictureButton(row.image,{...list,...entry.session.mediaOrigin},context,row.word));}
}
function renderStudyImage(study,card,reverse) {
 const host=$('study-picture');host.replaceChildren();
 const row=card && study.rows.find(r=>r.word===card.word);
 const show=!!row?.image && MediaModel.show(study.list.media,'study') && (reverse || study.revealed);
 host.hidden=!show;
 if(show)host.append(pictureButton(row.image,study.list,'study',row.word));
 $('study-definition-card').classList.toggle('without-picture',!show);
}

async function downloadOfflineImages() {
 const review=typeof sharedReview!=='undefined' && sharedReview,current=()=>!review || sharedReview===review;
 const list=review ? findPackList(review.pack.id,review.origin) : selectedList(),rows=review ? review.pack.words : list?await loadVocabulary(list):null;
 if(!rows)throw Error('Open or select a set first.');let n=0;const target=$('shared-images-offline-status') && review?$('shared-images-offline-status'):$('images-offline-status');
 for(const row of rows)if(row.image){if(!current())return;await imageBlob(row.image,list || {packId:review.pack.id,packVersion:review.pack.version,sharedOrigin:review.origin});if(!current())return;target.textContent='Saved '+(++n)+' images...';}
 if(current())target.textContent=n+' images saved on this device. Keep the set here, or export a complete ZIP for the offline app.';
}
function initMediaUI() {

 $('shared-images-offline').onclick=()=>{const review=sharedReview;return downloadOfflineImages().catch(e=>{if(sharedReview===review)$('shared-images-offline-status').textContent=e.message;});};
 $('image-viewer-close').onclick=()=>$('image-viewer').close();$('image-viewer').addEventListener('close',()=>{$('image-viewer-image').removeAttribute('src');releaseMediaURL(imageViewerURL);imageViewerURL=null;imageViewerOrigin?.focus();});

}
