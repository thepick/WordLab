import { ApiError } from './validation.mjs';
import { creditExhaustion } from './provider.mjs';

const MAX_WAV_BYTES = 2 * 1024 * 1024;
const unavailable = () => new ApiError(502, 'dictation_unavailable', 'WordLab could not create a recording.');
export const AUDIO_PROVIDER = 'openai';
export const AUDIO_MODEL = 'gpt-realtime-2.1-mini';
export const AUDIO_VOICE = 'marin';
const uncertain = () => new ApiError(502,'dictation_uncertain','The recording could not be confirmed. Retry manually to create a new recording.');
function providerFailure(status, code, dispatched = false) {
  let error;
  if (status === 401 || status === 403 || ['invalid_api_key','authentication_error','permission_denied'].includes(code)) error=new ApiError(401,'provider_auth','The audio provider rejected this key. Replace or reconnect the key.');
  else if (creditExhaustion({code}) && [0,400,402,429].includes(status)) error=dispatched?uncertain():new ApiError(503,'provider_credits','Direct OpenAI credits are exhausted. Add credits or connect an OpenRouter backup key.');
  else if(dispatched)error=uncertain();
  else if(code==='rate_limit_exceeded')error=new ApiError(429,'dictation_rate_limit','Marin audio is busy. Try again later.');
  else if(status>=400 && status<500)error=new ApiError(status,'provider_request','The audio provider rejected the request or account. Check the key, account balance, and input.');
  else error=unavailable();
  error.rejected=!dispatched && (status>=400 && status<500 || ['provider_credits','provider_auth','dictation_rate_limit'].includes(error.code));
  return error;
}

export function finishStreamedWav(bytes) {
  const wav = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (wav.byteLength < 44 || wav.getUint32(0) !== 0x52494646 || wav.getUint32(8) !== 0x57415645) throw unavailable();
  let pcm = false;
  for (let offset = 12; offset + 8 <= wav.byteLength;) {
    const chunk = wav.getUint32(offset);
    const size = wav.getUint32(offset + 4, true);
    if (chunk === 0x666d7420 && size >= 16) pcm = wav.getUint16(offset + 8, true) === 1;
    if (chunk === 0x64617461) {
      const dataBytes = size === 0xffffffff ? wav.byteLength - offset - 8 : size;
      if (!pcm || dataBytes < 2 || offset + 8 + dataBytes > wav.byteLength) throw unavailable();
      wav.setUint32(offset + 4, dataBytes, true);
      wav.setUint32(4, wav.byteLength - 8, true);
      return bytes;
    }
    offset += 8 + size + (size % 2);
  }
  throw unavailable();
}

export function hasSpeechSignal(bytes) {
  finishStreamedWav(bytes);
  const wav = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 12; offset + 8 <= wav.byteLength;) {
    const length = wav.getUint32(offset + 4, true);
    if (wav.getUint32(offset) === 0x64617461) {
      let squares = 0, nonzero = 0, count = 0;
      for (let at = offset + 8; at + 1 < offset + 8 + length; at += 2) {
        const sample = wav.getInt16(at, true);
        squares += sample * sample;
        if (sample) nonzero++;
        count++;
      }
      return nonzero >= count * .35 && squares >= count * 360000;
    }
    offset += 8 + length + (length % 2);
  }
  return false;
}

export async function synthesizeDictation(key, sentence, fetchRequest = fetch, onUsage = () => {}) {
  if (typeof sentence !== 'string' || !sentence.length || sentence.length > 600) throw new ApiError(400,'invalid_input','Audio text must contain 1-600 characters.');
  let socket, dispatched=false, settled=false, size=0, phase='created', eventBytes=0;
  const chunks=[];
  const controller=new AbortController();
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{
      clearTimeout(timer);
      controller.abort();
      if(socket) {
        socket.removeEventListener('message',onMessage);
        socket.removeEventListener('close',onClose);
        socket.removeEventListener('error',onClose);
        try {socket.close(1000,'Done');} catch {}
      }
    };
    const fail=error=>{if(settled)return;settled=true;cleanup();reject(error);};
    const onClose=()=>fail(dispatched?uncertain():unavailable());
    const onMessage=event=>{
      if(settled)return;
      try {
        if(typeof event.data!=='string' || event.data.length>3*1024*1024)throw Error('Invalid event');
        eventBytes+=event.data.length;
        if(eventBytes>8*1024*1024)throw Error('Stream too large');
        const data=JSON.parse(event.data);
        if(data.type==='error')return fail(providerFailure(0,data.error?.code??data.error?.type,dispatched));
        if(data.type==='session.created') {
          if(phase!=='created' || data.session?.model!==AUDIO_MODEL)throw Error('Wrong session');
          phase='updated';
          socket.send(JSON.stringify({type:'session.update',session:{type:'realtime',model:AUDIO_MODEL,output_modalities:['audio'],audio:{input:{turn_detection:null},output:{voice:AUDIO_VOICE,format:{type:'audio/pcm',rate:24000}}}}}));
        } else if(data.type==='session.updated') {
          if(phase!=='updated' || data.session?.model!==AUDIO_MODEL || data.session?.audio?.output?.voice!==AUDIO_VOICE)throw Error('Wrong session');
          const format=data.session.audio.output.format;
          if(format && (format.type!=='audio/pcm' || format.rate!==24000))throw Error('Wrong format');
          phase='audio';
          // Set before sending: a failed send may already have reached the provider.
          dispatched=true;
          socket.send(JSON.stringify({type:'response.create',response:{conversation:'none',output_modalities:['audio'],max_output_tokens:1000,instructions:'Read the supplied text exactly as written. Do not add, omit, or change any words. Speak clearly at a natural pace.',input:[{type:'message',role:'user',content:[{type:'input_text',text:sentence}]}]}}));
        } else if(data.type==='response.output_audio.delta') {
          if(phase!=='audio' || typeof data.delta!=='string' || !data.delta.length || data.delta.length>Math.ceil((MAX_WAV_BYTES-44-size)/3)*4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.delta))throw Error('Invalid audio');
          const binary=atob(data.delta);
          size+=binary.length;
          if(size>MAX_WAV_BYTES-44)throw Error('Audio too large');
          chunks.push(Uint8Array.from(binary,c=>c.charCodeAt(0)));
        } else if(data.type==='response.done') {
          if(phase==='audio')onUsage(data.response?.usage);
          if(phase!=='audio' || data.response?.status!=='completed' || size<2 || size%2)throw Error('Incomplete audio');
          const bytes=pcmWav(chunks,size);
          if(!hasSpeechSignal(bytes))throw Error('Silent audio');
          settled=true;cleanup();resolve(bytes);
        }
      } catch {fail(dispatched?uncertain():unavailable());}
    };
    const timer=setTimeout(()=>fail(dispatched?uncertain():unavailable()),35000);
    (async()=>{
      try {
        const response=await fetchRequest('https://api.openai.com/v1/realtime?model='+AUDIO_MODEL,{method:'GET',redirect:'manual',signal:controller.signal,headers:{Authorization:'Bearer '+key,Upgrade:'websocket'}});
        if(settled){try{response.webSocket?.close(1000,'Done');}catch{}return;}
        if(response.status!==101 || !response.webSocket) {
          let code;
          const reader=response.body?.getReader();
          if(reader) {
            try {
              let body='',count=0;
              for(;;){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>16384){await reader.cancel();break;}body+=new TextDecoder().decode(value);}
              const error=JSON.parse(body).error;code=error?.code??error?.type;
            } catch {} finally {reader.releaseLock();}
          }
          return fail(providerFailure(response.status,code));
        }
        socket=response.webSocket;
        socket.addEventListener('message',onMessage);
        socket.addEventListener('close',onClose);
        socket.addEventListener('error',onClose);
        socket.accept();
      } catch {fail(dispatched?uncertain():unavailable());}
    })();
  });
}

export function pcmWav(chunks,size) {
  const bytes = new Uint8Array(44+size), view = new DataView(bytes.buffer);
  for (const [at,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']]) bytes.set(new TextEncoder().encode(text),at);
  view.setUint32(4,36+size,true); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,1,true);
  view.setUint32(24,24000,true); view.setUint32(28,48000,true); view.setUint16(32,2,true); view.setUint16(34,16,true); view.setUint32(40,size,true);
  let offset = 44;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
  return finishStreamedWav(bytes);
}
