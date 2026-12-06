import test from 'node:test';
import assert from 'node:assert/strict';
import {synthesizeRouterDictation,ROUTER_AUDIO_MODEL,ROUTER_AUDIO_VOICE} from './router-audio.mjs';
const script='fragile. The fragile glass cup broke when it fell. fragile.';
const usage={prompt_tokens:86,completion_tokens:115,total_tokens:201,cost:.0003276};
const pcm=Buffer.alloc(4800);for(let i=0;i<2400;i++)pcm.writeInt16LE(Math.round(Math.sin(i/9)*4000),i*2);
const packet=(extra={})=>({model:ROUTER_AUDIO_MODEL,choices:[{delta:{audio:{data:pcm.toString('base64'),transcript:script}}}],...extra});
function stream(packets,done=true){return new Response(packets.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+(done?'data: [DONE]\n\n':''),{headers:{'Content-Type':'text/event-stream'}});}
test('Router Alloy uses bounded streamed audio, explicit script and reported usage',async()=>{
 let receipt,calls=0;
 const wav=await synthesizeRouterDictation('fake',script,async(url,init)=>{
  calls++;assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(init.headers.Authorization,'Bearer fake');assert.equal(init.redirect,'manual');
  const body=JSON.parse(init.body);assert.equal(body.audio.voice,'alloy');assert.equal(body.model,'openai/gpt-audio-mini');assert.equal(body.max_tokens,1000);assert.equal(body.stream,true);assert(body.messages[1].content.includes('<script>'+script+'</script>'));
  return stream([packet(),{model:ROUTER_AUDIO_MODEL,choices:[],usage}]);
 },x=>receipt=x);
 assert.equal(calls,1);assert.equal(ROUTER_AUDIO_VOICE,'alloy');assert.equal(wav.length,pcm.length+44);assert.deepEqual(Buffer.from(wav.slice(44)),pcm);assert.deepEqual(receipt,usage);
});
test('Router audio rejects unconfirmed or conversational output without retry; retains paid usage',async()=>{
 for(const [packets,done] of [[[packet({model:'other'}),{usage}],true],[[packet(),{usage}],false],[[packet({choices:[{delta:{audio:{data:pcm.toString('base64'),transcript:'I am sorry to hear that.'}}}]}),{usage}],true],[[packet({choices:[{delta:{audio:{data:Buffer.alloc(4800).toString('base64'),transcript:script}}}]}),{usage}],true]]) {
  let calls=0,receipt;
  await assert.rejects(synthesizeRouterDictation('fake',script,async()=>{calls++;return stream(packets,done);},x=>receipt=x),e=>e.code==='dictation_uncertain');
  assert.equal(calls,1);if(receipt)assert.deepEqual(receipt,usage);
 }
});
test('Router HTTP rejection is actionable and never reads an unbounded body',async()=>{
 for(const [status,code,expected] of [[401,'invalid_api_key','provider_auth'],[429,'insufficient_quota','provider_credits'],[429,'rate_limit_exceeded','dictation_rate_limit']]) {
  await assert.rejects(synthesizeRouterDictation('fake',script,async()=>Response.json({error:{code}},{status})),e=>e.code===expected && e.rejected===true);
 }
 await assert.rejects(synthesizeRouterDictation('fake',script,async()=>new Response('x'.repeat(20000),{status:500})),e=>e.code==='dictation_uncertain');
});
test('Router SSE bounds and stream deadline fail closed and cancel the reader',async t=>{
 await assert.rejects(synthesizeRouterDictation('fake',script,async()=>new Response('x'.repeat(3*1024*1024+1))),e=>e.code==='dictation_uncertain');
 const controller=new AbortController();let cancelled=false;
 t.mock.method(AbortSignal,'timeout',ms=>{assert.equal(ms,35000);return controller.signal;});
 await assert.rejects(synthesizeRouterDictation('fake',script,async()=>new Response(new ReadableStream({start(){queueMicrotask(()=>controller.abort());},cancel(){cancelled=true;}}))),e=>e.code==='dictation_uncertain');
 assert.equal(cancelled,true);
});
