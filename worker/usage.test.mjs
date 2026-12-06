import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UsageTracker,estimateCost} from './usage.mjs';

const receipt=(input=168,output=383)=>({input_tokens:input,output_tokens:output,total_tokens:input+output,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}});
test('Responses pricing uses exact integer nanodollars, cache writes and long context',()=>{
 assert.equal(estimateCost('gpt-6-luna',receipt()).nanoUsd,208300);
 const cached={...receipt(1000,300),input_tokens_details:{cached_tokens:200,cache_write_tokens:150,cache_write_tokens_details:{ttl_30m_tokens:100,ttl_12h_tokens:50}}};
 assert.equal(estimateCost('gpt-6-luna',cached).nanoUsd,242000);
 assert.equal(estimateCost('gpt-6-luna',receipt(272001,1)).nanoUsd,54400950);
 for(const u of [null,{},receipt(-1),{...receipt(),total_tokens:0},{...receipt(),input_tokens_details:{cached_tokens:169,cache_write_tokens:0}},{...receipt(),input_tokens_details:{cached_tokens:0}}])assert.equal(estimateCost('gpt-6-luna',u).nanoUsd,null);
 assert.equal(estimateCost('unknown',receipt()).nanoUsd,null);
});
test('Realtime pricing validates modality and cache subsets without counting reasoning twice',()=>{
 const usage={input_tokens:85,output_tokens:164,total_tokens:249,input_token_details:{text_tokens:85,audio_tokens:0,image_tokens:0,cached_tokens:0,cached_tokens_details:{text_tokens:0,audio_tokens:0,image_tokens:0}},output_token_details:{text_tokens:62,audio_tokens:102,reasoning_tokens:28}};
 assert.equal(estimateCost('gpt-realtime-2.1-mini',usage).nanoUsd,2239800);
 assert.equal(estimateCost('gpt-realtime-2.1-mini',{...usage,input_token_details:{...usage.input_token_details,cached_tokens:100}}).nanoUsd,null);
 assert.equal(estimateCost('gpt-realtime-2.1-mini',{...usage,output_token_details:{text_tokens:62,audio_tokens:101}}).nanoUsd,null);
});
test('OpenRouter reported costs take priority; invalid or absent costs stay visibly uncertain',()=>{
 assert.equal(estimateCost('openai/gpt-6-luna',{input_tokens:60,output_tokens:19,total_tokens:79,cost:0.0000155},'openrouter').nanoUsd,15500);
 assert.equal(estimateCost('openai/gpt-6-luna',{...receipt(),cost:-1},'openrouter').nanoUsd,null);
 assert.equal(estimateCost('openai/gpt-6-luna',receipt(),'openrouter').costSource,'estimated');
});
test('OpenRouter Chat Completions receipts retain token counts and reject conflicting aliases',()=>{
 const usage={prompt_tokens:86,completion_tokens:115,total_tokens:201,cost:0.0003276,prompt_tokens_details:{cached_tokens:0,cache_write_tokens:0,audio_tokens:0,video_tokens:0},completion_tokens_details:{reasoning_tokens:0,image_tokens:0,audio_tokens:88}};
 assert.deepEqual(estimateCost('openai/gpt-audio-mini',usage,'openrouter'),{nanoUsd:327600,inputTokens:86,outputTokens:115,costSource:'reported'});
 const conflict=estimateCost('openai/gpt-audio-mini',{...usage,input_tokens:87},'openrouter');
 assert.equal(conflict.inputTokens,null);assert.equal(conflict.outputTokens,null);
 assert.equal(estimateCost('gpt-6-luna',usage).inputTokens,null);
});
function fixture(db=new DatabaseSync(':memory:')) {
 let now=Date.parse('2026-12-06T10:00:00Z');
 const s={now:()=>now,sql:{exec(q,...args){const rows=db.prepare(q).all(...args);return {toArray:()=>rows};}},rows(q,...args){return db.prepare(q).all(...args);},one(q,...args){return db.prepare(q).get(...args);}};
 return {db,s,usage:new UsageTracker(s),advance:ms=>now+=ms};
}
const owner={role:'teacher',teacherId:'operator'},other={role:'teacher',teacherId:'other'};
test('ledger survives restart, preserves unknown attempts, isolates accounts and finishes idempotently',()=>{
 const f=fixture(),id=f.usage.begin(owner,'sentences','openai','gpt-6-luna');
 f.usage.begin(other,'speech','openai','gpt-realtime-2.1-mini');
 const restarted=new UsageTracker(f.s);
 assert.equal(restarted.summary(owner).periods.total.unknownRequests,1);
 restarted.finish(id,{usage:receipt()});restarted.finish(id,{usage:receipt(900,900)});
 restarted.finish(id,{errorCode:'audio_quality'});
 assert.equal(f.db.prepare('SELECT error_code FROM ai_usage WHERE id=?').get(id).error_code,'audio_quality');
 const total=restarted.summary(owner).periods.total;
 assert.deepEqual(total,{nanoUsd:208300,requests:1,unknownRequests:0,inputTokens:168,outputTokens:383});
 const rejected=restarted.begin(owner,'extraction','openai','gpt-6-luna');restarted.finish(rejected,{rejected:true,errorCode:'provider_auth'});
 assert.equal(restarted.summary(owner).periods.total.nanoUsd,208300);
 assert.equal(restarted.summary(other).periods.total.unknownRequests,1);
 f.advance(86400000*32);assert.equal(restarted.summary(owner).periods.today.requests,0);assert.equal(restarted.summary(owner).periods.month.requests,0);
});
test('balance checkpoints deduct new OpenAI costs, including late receipts, and validate settings',()=>{
 const f=fixture(),old=f.usage.begin(owner,'sentences','openai','gpt-6-luna');f.usage.finish(old,{usage:receipt()});
 const late=f.usage.begin(owner,'speech','openai','gpt-6-luna');
 f.usage.saveSettings(owner,{manualBalanceUsd:1,expiresOn:'2026-12-07',fallbackEnabled:false});
 assert.equal(f.usage.summary(owner).balance.remainingNanoUsd,1000000000);
 assert.equal(f.usage.summary(owner).balance.unknownRequests,1);
 f.usage.finish(late,{usage:receipt()});
 const router=f.usage.begin(owner,'sentences','openrouter','openai/gpt-6-luna');f.usage.finish(router,{usage:{cost:1}});
 assert.equal(f.usage.summary(owner).balance.remainingNanoUsd,999791700);
 assert.equal(f.usage.getSettings(other).fallbackEnabled,true);
 f.advance(86400000*2);assert.equal(f.usage.summary(owner).balance.expired,true);
 for(const bad of [{manualBalanceUsd:-1},{manualBalanceUsd:1.234},{manualBalanceUsd:0.0000000001},{manualBalanceUsd:1000001},{expiresOn:'2026-02-30'},{fallbackEnabled:'yes'},{extra:true}])assert.throws(()=>f.usage.saveSettings(owner,bad));
 f.usage.saveSettings(owner,{manualBalanceUsd:null,expiresOn:null});assert.equal(f.usage.summary(owner).balance.remainingNanoUsd,null);
});
