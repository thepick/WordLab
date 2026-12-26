function sharingReadiness({list,records,needsAudio,pending,lookupProblem},mode){
 const info=records && SharedReview.sharingContent(records,mode);
 const sentenceReady=mode==='vocabulary' || !!records?.every(row=>row.spelling);
 const audioReady=!needsAudio || Learning.audioReady(records || [],mode,list?.audioStatus?.recordings || []);
 const shareReady=!!list && !!info?.ready && sentenceReady && audioReady &&
  !pending && !lookupProblem && !list.remoteConflict;
 return {info,sentenceReady,audioReady,shareReady};
}

async function publishSnapshot(request,current){
 try {return await service('/admin/publish',request);}
 catch(error){
  if(!current() || error.status && error.status<500)throw error;
  const {root,token,body:{pack,visibility,...practice}}=request;
  const remote=await service('/packs/'+encodeURIComponent(pack.id),{root,token}).catch(()=>null);
  if(!remote?.pack)throw Object.assign(Error('Update unconfirmed. Refresh the student link before trying again.'),{checkLink:true});
  if(current() && remote?.visibility===visibility && sameSnapshot(remote.pack,pack) &&
    Object.keys(practice).every(key=>remote.practice?.[key]===practice[key]) &&
    remote.audioStatus?.total>0 && remote.audioStatus.ready===remote.audioStatus.total)return remote;
  throw Error('Update unconfirmed. Reopen the set to check the student link before trying again.');
 }
}
