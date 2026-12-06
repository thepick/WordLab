import test from 'node:test';
import assert from 'node:assert/strict';
import {providerChoices, requestVocabulary} from './provider.mjs';
import {synthesizeDictation, hasSpeechSignal} from './dictation.mjs';

const settings = {readingLevel:5,practiceSentences:2,exampleSentences:1};
test('OpenAI opt-in is exclusive and cannot fall back without its key', () => {
  const legacy = {GROQ_FREE_TIER_CONFIRMED:'true',GROQ_API_KEY:'legacy'};
  assert.deepEqual(providerChoices({...legacy,OPENAI_ENABLED:'true'}), []);
  const targets = providerChoices({...legacy,OPENAI_ENABLED:'true',OPENAI_API_KEY:'private'});
  assert.equal(targets.length,1);
  assert.equal(targets[0].provider,'openai');
});
test('Responses uses strict bounded spelling schema and completed exact model', async () => {
  const target = providerChoices({OPENAI_API_KEY:'private'})[0];
  let body;
  const run = output => requestVocabulary({target,words:['cat'],settings,purpose:'spelling',maxCompletionTokens:420,
    fetchRequest:async (url,init)=>{assert.equal(url,'https://api.openai.com/v1/responses');body=JSON.parse(init.body);return Response.json(output);}});
  const output={model:target.model,status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"records":[{"word":"cat","sentence":"The cat sleeps."}]}'}]}],usage:{total_tokens:10}};
  assert.equal((await run(output)).records[0].word,'cat');
  assert.equal(body.reasoning.effort,'none');
  assert.equal(body.max_output_tokens,420);
  assert.equal(body.text.format.strict,true);
  assert.deepEqual(body.text.format.schema.properties.records.items.required,['word','sentence']);
  assert.deepEqual((await run({...output,status:'incomplete'})).records,[]);
  assert.deepEqual((await run({...output,model:'wrong'})).records,[]);
});
test('Responses billing 429 is unavailable, actual rate throttle is retryable', async () => {
  for(const [code,expected] of [['credit_balance_exhausted','creditsExhausted'],['insufficient_quota','creditsExhausted'],['rate_limit_exceeded','rateLimited']]) {
    const result=await requestVocabulary({target:{provider:'openai',endpoint:'https://example.test',key:'x',model:'gpt-6-luna'},words:['cat'],settings,maxCompletionTokens:400,
      fetchRequest:async()=>Response.json({error:{code}},{status:429})});
    assert.equal(result[expected],true);
  }
});
test('Responses rejects oversized bodies, refusals and malformed records',async()=>{
  const target=providerChoices({OPENAI_API_KEY:'x'})[0];
  for(const output of [' '.repeat(2*1024*1024+1),{model:target.model,status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'No'}]}]},
    {model:target.model,status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"records":null}'}]}]}]) {
    const result=await requestVocabulary({target,words:['cat'],settings,maxCompletionTokens:400,fetchRequest:async()=>typeof output==='string'?new Response(output):Response.json(output)});
    assert.deepEqual(result.records,[]);
  }
});

class Socket {
  constructor(scenario={}) {this.scenario=scenario;this.listeners=new Map();this.sent=[];this.closed=false;}
  addEventListener(name,fn) {this.listeners.set(name,fn);}
  removeEventListener(name,fn) {if(this.listeners.get(name)===fn)this.listeners.delete(name);}
  emit(event) {this.listeners.get('message')?.({data:JSON.stringify(event)});}
  accept() {queueMicrotask(()=>this.emit({type:'session.created',session:{model:this.scenario.model??'gpt-realtime-2.1-mini'}}));}
  send(raw) {
    const data=JSON.parse(raw);this.sent.push(data);
    queueMicrotask(()=>{
      if(data.type==='session.update')this.emit({type:'session.updated',session:{model:'gpt-realtime-2.1-mini',audio:{output:{voice:this.scenario.voice??'marin'}}}});
      if(data.type==='response.create') {
        if(this.scenario.wait)return;
        if(this.scenario.close)return this.listeners.get('close')?.({});
        if(this.scenario.malformed)return this.listeners.get('message')?.({data:'{'});
        if(this.scenario.error)return this.emit({type:'error',error:{code:this.scenario.error}});
        const pcm=Buffer.alloc(this.scenario.large?2*1024*1024:4800);
        if(!this.scenario.silent)for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(i%4?2000:-2000,i);
        this.emit({type:'response.output_audio.delta',delta:pcm.toString('base64')});
        this.emit({type:'response.done',response:{status:this.scenario.status??'completed',usage:this.scenario.usage}});
      }
    });
  }
  close() {this.closed=true;}
}
test('Realtime handshake gates exactly one Marin request and creates PCM WAV',async()=>{
  const socket=new Socket();
  const wav=await synthesizeDictation('private','Read this.',async(url,init)=>{
    assert.equal(url,'https://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini');
    assert.equal(init.headers.Upgrade,'websocket');assert.equal(init.headers.Authorization,'Bearer private');
    return {status:101,webSocket:socket};
  });
  assert.equal(hasSpeechSignal(wav),true);
  assert.equal(new DataView(wav.buffer).getUint32(24,true),24000);
  assert.equal(socket.sent[0].session.audio.output.voice,'marin');
  assert.equal(socket.sent[0].session.audio.input.turn_detection,null);
  const request=socket.sent[1].response;
  assert.equal(request.conversation,'none');assert.equal(request.max_output_tokens,1000);
  assert.equal(request.input[0].content[0].text,'Read this.');
  assert.equal(socket.closed,true);assert.equal(socket.listeners.size,0);
});
test('Realtime rejects identity before paid dispatch, interrupted or invalid output after one dispatch',async()=>{
  for(const scenario of [{model:'wrong'},{voice:'wrong'},{close:true},{malformed:true},{status:'incomplete'},{silent:true},{large:true},{error:'server_error'}]) {
    const socket=new Socket(scenario);
    await assert.rejects(synthesizeDictation('x','Sentence.',async()=>({status:101,webSocket:socket})),error=>{
      assert.equal(error.code,scenario.model||scenario.voice?'dictation_unavailable':'dictation_uncertain');return true;
    });
    assert.equal(socket.sent.filter(event=>event.type==='response.create').length,scenario.model||scenario.voice?0:1);
    assert.equal(socket.closed,true);assert.equal(socket.listeners.size,0);
  }
});
test('Realtime classifies handshake auth, balance and rate errors',async()=>{
  for(const [status,code,expected] of [[401,'invalid_api_key','provider_auth'],[429,'credit_balance_exhausted','provider_credits'],[429,'insufficient_quota','provider_credits'],[429,'rate_limit_exceeded','dictation_rate_limit']]) {
    await assert.rejects(synthesizeDictation('x','Sentence.',async()=>Response.json({error:{code}},{status})),error=>error.code===expected);
  }
});
test('Realtime deadline after dispatch is uncertain, cleans up and never replays',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const socket=new Socket({wait:true});
  const promise=synthesizeDictation('x','Sentence.',async()=>({status:101,webSocket:socket}));
  const rejected=assert.rejects(promise,error=>error.code==='dictation_uncertain');
  await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(35000);
  await rejected;
  assert.equal(socket.sent.filter(event=>event.type==='response.create').length,1);
  assert.equal(socket.closed,true);assert.equal(socket.listeners.size,0);
});
test('Realtime socket known auth and billing are actionable; post-dispatch throttles are uncertain',async()=>{
  for(const [code,expected] of [['invalid_api_key','provider_auth'],['credit_balance_exhausted','dictation_uncertain'],['rate_limit_exceeded','dictation_uncertain']]) {
    const socket=new Socket({error:code});
    await assert.rejects(synthesizeDictation('x','Sentence.',async()=>({status:101,webSocket:socket})),error=>error.code===expected);
    assert.equal(socket.sent.filter(event=>event.type==='response.create').length,1);
  }
});

test('Router Responses preserves schema and usage without free-model fallback',async()=>{
 const target={provider:'openrouter',api:'responses',endpoint:'https://openrouter.ai/api/v1/responses',model:'openai/gpt-6-luna',key:'router-key'};
 const usage={input_tokens:4,output_tokens:3,total_tokens:7,cost:0.000002};
 let body;
 const result=await requestVocabulary({target,words:['cat'],settings,purpose:'spelling',maxCompletionTokens:400,fetchRequest:async(url,init)=>{
  body=JSON.parse(init.body);return Response.json({model:target.model,status:'incomplete',usage,output:[]});
 }});
 assert.deepEqual(result.usage,usage);assert.deepEqual(result.records,[]);assert.equal(body.model,target.model);assert.equal(body.text.format.strict,true);assert.equal(body.provider.require_parameters,true);assert.equal(body.provider.max_price,undefined);
});
test('explicit project limits cannot trigger credit fallback from broad error type',async()=>{
 const result=await requestVocabulary({target:{provider:'openai',model:'gpt-6-luna',endpoint:'https://example.test',key:'x'},words:['cat'],settings,maxCompletionTokens:400,
  fetchRequest:async()=>Response.json({error:{code:'project_spend_limit_exceeded',type:'insufficient_quota'}},{status:429})});
 assert.notEqual(result.creditsExhausted,true);
});
test('Realtime reports usage before rejecting incomplete or quiet paid audio',async()=>{
 for(const scenario of [{status:'incomplete'},{silent:true}]) {
  const socket=new Socket({...scenario,usage:{input_tokens:4,output_tokens:8,total_tokens:12}}),receipts=[];
  await assert.rejects(synthesizeDictation('x','Sentence.',async()=>({status:101,webSocket:socket}),usage=>receipts.push(usage)),error=>error.code==='dictation_uncertain');
  assert.equal(receipts.length,1);assert.equal(receipts[0].total_tokens,12);
 }
});
