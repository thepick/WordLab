const audioBlobId=clip=>'audio:'+clip.hash;
const audioIdentity=clip=>JSON.stringify([wordKey(clip.word),clip.skill,clip.text]);
function localAudioMetadata(list){
 const clips=list.archiveAudio;
 if(!Array.isArray(clips) || clips.length>4000)return undefined;
 const words=new Set(list.words.map(wordKey)),seen=new Set();
 for(const clip of clips){
  if(!clip || !words.has(wordKey(clip.word)) || !['spelling','vocabulary','study'].includes(clip.skill) ||
    typeof clip.word!=='string' || typeof clip.text!=='string' || !clip.text.length || clip.text.length>600 || !/^[a-f0-9]{64}$/.test(clip.hash) ||
    !Number.isSafeInteger(clip.size) || clip.size<1 || clip.size>Dictation.MAX_WAV_BYTES || seen.has(audioIdentity(clip)))return undefined;
  seen.add(audioIdentity(clip));
 }
 return clips.map(({word,skill,text,hash,size})=>({word,skill,text,hash,size}));
}
async function readSetAudio(listId,word,skill,text){
 const list=state.lists.find(l=>l.id===listId),owner=state,scope=mediaScope();
 const clip=localAudioMetadata(list || {words:[]})?.find(c=>wordKey(c.word)===wordKey(word) && c.skill===skill && c.text===text);
 if(!clip)return null;
 const blob=(await mediaRecord('get',audioBlobId(clip),undefined,scope))?.blob;
 if(state!==owner || scope!==mediaScope())return null;
 if(!blob || blob.size!==clip.size || await digestBlob(blob)!==clip.hash)throw Error('Saved audio is unavailable for '+word+'. Import its audio again.');
 return blob;
}
