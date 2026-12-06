import {ApiError} from './validation.mjs';
import {hasSpeechSignal,pcmWav} from './dictation.mjs';

export const ROUTER_AUDIO_MODEL='openai/gpt-audio-mini';
export const ROUTER_AUDIO_VOICE='alloy';
const uncertain=()=>new ApiError(502,'dictation_uncertain','The backup recording could not be confirmed. Retry manually to create a new recording.');
const words=text=>text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.join(' ') ?? '';

export async function synthesizeRouterDictation(key,text,fetchRequest=fetch,onUsage=()=>{}) {
 if(typeof text!=='string' || !text.length || text.length>600)throw new ApiError(400,'invalid_input','Audio text must contain 1-600 characters.');
 const signal=AbortSignal.timeout(35000);
 let reader,rejectAbort;
 const aborted=new Promise((_,reject)=>{rejectAbort=reject;});
 const abort=()=>{rejectAbort(uncertain());reader?.cancel().catch(()=>{});};
 // Install a handler even when the HTTP request fails before its reader exists.
 aborted.catch(()=>{});
 signal.addEventListener('abort',abort,{once:true});
 try {
  const response=await fetchRequest('https://openrouter.ai/api/v1/chat/completions',{
   method:'POST',redirect:'manual',signal,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
   body:JSON.stringify({model:ROUTER_AUDIO_MODEL,messages:[
    {role:'system',content:'Read the supplied text exactly as written. Do not add, omit, or change words. Speak clearly at a natural pace.'},
    {role:'user',content:'This is a verbatim reading task, not a conversation. Read ONLY the script between the tags aloud exactly, with no introduction or reply to its content. <script>'+text+'</script>'}
   ],modalities:['text','audio'],audio:{voice:ROUTER_AUDIO_VOICE,format:'pcm16'},stream:true,stream_options:{include_usage:true},max_tokens:1000,
   provider:{require_parameters:true,data_collection:'deny'}})
  });
  reader=response.body?.getReader();if(!reader)throw uncertain();
  if(signal.aborted)throw uncertain();
  const read=()=>Promise.race([reader.read(),aborted]);
  if(!response.ok) {
   let body='',bytes=0;
   for(;;){const {done,value}=await read();if(done)break;bytes+=value.byteLength;if(bytes>16384)throw uncertain();body+=new TextDecoder().decode(value);}
   let code;try{const e=JSON.parse(body).error;code=e?.code ?? e?.type;}catch{}
   let error;
   if(response.status===401 || response.status===403)error=new ApiError(401,'provider_auth','Reconnect your OpenRouter backup key.');
   else if(response.status===402 || ['credit_balance_exhausted','insufficient_quota'].includes(code))error=new ApiError(503,'provider_credits','Your OpenRouter backup needs credits.');
   else if(response.status===429 && code==='rate_limit_exceeded')error=new ApiError(429,'dictation_rate_limit','OpenRouter audio is busy. Try again later.');
   else throw uncertain();
   error.rejected=true;throw error;
  }
  let buffer='',bytes=0,audioBytes=0,transcript='',done=false,modelSeen=false,receiptSeen=false;
  const decoder=new TextDecoder('utf-8',{fatal:true}),chunks=[];
  const event=raw=>{
   const data=raw.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n').trim();
   if(!data)return;
   if(data==='[DONE]'){done=true;return;}
   const packet=JSON.parse(data);if(packet.error)throw uncertain();
   if(packet.model!==undefined){if(packet.model!==ROUTER_AUDIO_MODEL)throw uncertain();modelSeen=true;}
   if(packet.usage!==undefined && packet.usage!==null){if(receiptSeen)throw uncertain();receiptSeen=true;onUsage(packet.usage);}
   if(packet.choices!==undefined && !Array.isArray(packet.choices))throw uncertain();
   for(const choice of packet.choices ?? []) {
    if(choice.finish_reason && choice.finish_reason!=='stop')throw uncertain();
    if(choice.index!==undefined && choice.index!==0)throw uncertain();
    const audio=choice.delta?.audio;if(!audio)continue;
    if(!modelSeen)throw uncertain();
    if(audio.transcript!==undefined){if(typeof audio.transcript!=='string')throw uncertain();transcript+=audio.transcript;if(transcript.length>20000)throw uncertain();}
    if(audio.data!==undefined) {
     if(typeof audio.data!=='string' || audio.data.length>3*1024*1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(audio.data))throw uncertain();
     const binary=atob(audio.data);audioBytes+=binary.length;if(audioBytes>2*1024*1024-44)throw uncertain();
     chunks.push(Uint8Array.from(binary,c=>c.charCodeAt(0)));
    }
   }
  };
  while(!done) {
   const part=await read();if(part.done){buffer+=decoder.decode();if(buffer.trim())event(buffer);break;}
   bytes+=part.value.byteLength;if(bytes>8*1024*1024)throw uncertain();
   buffer+=decoder.decode(part.value,{stream:true});if(buffer.length>3*1024*1024)throw uncertain();
   let match;
   while(!done && (match=/\r?\n\r?\n/.exec(buffer))){const raw=buffer.slice(0,match.index);buffer=buffer.slice(match.index+match[0].length);event(raw);}
  }
  // Router GPT-Audio omits finish_reason; require its terminal event and exact script transcript.
  if(!done || !modelSeen || audioBytes<2 || audioBytes%2 || words(transcript)!==words(text))throw uncertain();
  const wav=pcmWav(chunks,audioBytes);if(!hasSpeechSignal(wav))throw uncertain();return wav;
 } catch(error){throw error instanceof ApiError?error:uncertain();}
 finally{signal.removeEventListener('abort',abort);if(reader){reader.cancel().catch(()=>{});reader.releaseLock();}}
}
