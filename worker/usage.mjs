import {ApiError} from './validation.mjs';

export const PRICING_DATE='2026-12-06';
export const PRICING_URL='https://developers.openai.com/api/docs/pricing';
const count=n=>Number.isSafeInteger(n)&&n>=0;
const ownerOf=identity=>identity?.role==='teacher'&&identity.teacherId?identity.teacherId:'operator';
const empty=()=>({nanoUsd:0,requests:0,unknownRequests:0,inputTokens:0,outputTokens:0});

// Rates are integer nanodollars per token; receipts without enough billing detail remain unknown.
export function estimateCost(model,usage,provider='openai') {
 const router=provider==='openrouter';
 const input=usage?.input_tokens===undefined&&router?usage?.prompt_tokens:usage?.input_tokens;
 const output=usage?.output_tokens===undefined&&router?usage?.completion_tokens:usage?.output_tokens;
 const aliasesMatch=!router||((usage?.prompt_tokens===undefined||usage.prompt_tokens===input)&&(usage?.completion_tokens===undefined||usage.completion_tokens===output));
 const tokens=aliasesMatch&&count(input)&&count(output)&&(usage.total_tokens===undefined||usage.total_tokens===input+output);
 const result={nanoUsd:null,inputTokens:tokens?input:null,outputTokens:tokens?output:null,costSource:'unknown'};
 if(!usage||typeof usage!=='object')return result;
 if(provider==='openrouter'&&Object.hasOwn(usage,'cost')) {
  const cost=usage.cost;
  if(typeof cost==='number'&&Number.isFinite(cost)&&cost>=0&&Number.isSafeInteger(Math.round(cost*1e9)))return {...result,nanoUsd:Math.round(cost*1e9),costSource:'reported'};
  return result;
 }
 if(!tokens||!['openai','openrouter'].includes(provider))return result;
 let nano;
 if(model==='gpt-6-luna'||provider==='openrouter'&&model==='openai/gpt-6-luna') {
  const detail=usage.input_tokens_details,cached=detail?.cached_tokens,written=detail?.cache_write_tokens;
  if(!count(cached)||!count(written)||cached+written>input)return result;
  const writes=detail.cache_write_tokens_details;
  const short=writes?.ttl_30m_tokens??(written===0?0:undefined),long=writes?.ttl_12h_tokens??(written===0?0:undefined);
  if(!count(short)||!count(long)||short+long!==written)return result;
  const rates=input>272000?[200,750,20,250,500]:[100,500,10,125,250];
  nano=(input-cached-written)*rates[0]+output*rates[1]+cached*rates[2]+short*rates[3]+long*rates[4];
 } else if(model==='gpt-realtime-2.1-mini') {
  const detail=usage.input_token_details,out=usage.output_token_details,cached=detail?.cached_tokens;
  if(!count(cached)||cached>input||!detail||!out)return result;
  const types=['text','audio','image'],inCounts=types.map(type=>detail[type+'_tokens']??(type==='image'?0:undefined));
  const cacheCounts=types.map(type=>detail.cached_tokens_details?.[type+'_tokens']??(cached===0?0:undefined));
  if(!inCounts.every(count)||!cacheCounts.every(count)||inCounts.reduce((a,b)=>a+b,0)!==input||cacheCounts.reduce((a,b)=>a+b,0)!==cached||cacheCounts.some((n,i)=>n>inCounts[i]))return result;
  if(!count(out.text_tokens)||!count(out.audio_tokens)||out.text_tokens+out.audio_tokens!==output||(out.image_tokens??0)!==0)return result;
  nano=inCounts.reduce((sum,n,i)=>sum+(n-cacheCounts[i])*[600,10000,800][i]+cacheCounts[i]*[60,300,80][i],0)+out.text_tokens*2400+out.audio_tokens*20000;
 }
 if(!count(nano))return result;
 return {...result,nanoUsd:nano,costSource:'estimated'};
}

export class UsageTracker {
 constructor(s) {
  this.s=s;
  s.sql.exec('CREATE TABLE IF NOT EXISTS ai_usage (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, feature TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, created INTEGER NOT NULL, finished INTEGER, nano_usd INTEGER, input_tokens INTEGER, output_tokens INTEGER, cost_source TEXT NOT NULL, error_code TEXT)');
  s.sql.exec('CREATE INDEX IF NOT EXISTS ai_usage_owner ON ai_usage(owner,created)');
  s.sql.exec('CREATE TABLE IF NOT EXISTS ai_usage_settings (owner TEXT PRIMARY KEY, value TEXT NOT NULL)');
  s.sql.exec('CREATE TABLE IF NOT EXISTS ai_usage_meta (id INTEGER PRIMARY KEY, started INTEGER NOT NULL)');
  s.sql.exec('INSERT OR IGNORE INTO ai_usage_meta VALUES (1,?)',s.now());
 }
 begin(identity,feature,provider,model) {
  if(!['openai','openrouter'].includes(provider)||![feature,model].every(value=>typeof value==='string'&&/^[a-zA-Z0-9_./:-]{1,100}$/.test(value)))throw new Error('Invalid usage metadata');
  const id=crypto.randomUUID();
  this.s.sql.exec('INSERT INTO ai_usage (id,owner,feature,provider,model,created,cost_source) VALUES (?,?,?,?,?,?,?)',id,ownerOf(identity),feature,provider,model,this.s.now(),'unknown');
  return id;
 }
 finish(id,{usage,errorCode,rejected=false}={}) {
  const row=this.s.one('SELECT * FROM ai_usage WHERE id = ?',id);
  const safeError=typeof errorCode==='string'&&/^[a-zA-Z0-9_:-]{1,80}$/.test(errorCode)?errorCode:null;
  if(!row)return;
  if(row.finished!==null) {
   if(safeError)this.s.sql.exec('UPDATE ai_usage SET error_code=? WHERE id=? AND error_code IS NULL',safeError,id);
   return;
  }
  const cost=rejected?{nanoUsd:0,inputTokens:0,outputTokens:0,costSource:'rejected'}:estimateCost(row.model,usage,row.provider);
  this.s.sql.exec('UPDATE ai_usage SET finished=?,nano_usd=?,input_tokens=?,output_tokens=?,cost_source=?,error_code=? WHERE id=? AND finished IS NULL',this.s.now(),cost.nanoUsd,cost.inputTokens,cost.outputTokens,cost.costSource,safeError,id);
 }
 stored(identity) {return JSON.parse(this.s.one('SELECT value FROM ai_usage_settings WHERE owner=?',ownerOf(identity))?.value??'{}');}
 getSettings(identity) {
  const saved=this.stored(identity);
  return {fallbackEnabled:saved.fallbackEnabled??true,manualBalanceUsd:saved.manualBalanceUsd??null,expiresOn:saved.expiresOn??null};
 }
 saveSettings(identity,input) {
  const valid=input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(key=>['fallbackEnabled','manualBalanceUsd','expiresOn'].includes(key));
  const bad=()=>{throw new ApiError(400,'invalid_input','Enter a valid balance, expiration date, or fallback setting.');};
  if(!valid)bad();
  if(Object.hasOwn(input,'fallbackEnabled')&&typeof input.fallbackEnabled!=='boolean')bad();
  if(Object.hasOwn(input,'manualBalanceUsd')&&input.manualBalanceUsd!==null) {
   const n=input.manualBalanceUsd;
   if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>1000000||Number(n.toFixed(2))!==n)bad();
  }
  if(Object.hasOwn(input,'expiresOn')&&input.expiresOn!==null) {
   const date=input.expiresOn;
   if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)bad();
  }
  const owner=ownerOf(identity),saved={...this.stored(identity),...input};
  if(Object.hasOwn(input,'manualBalanceUsd')) {
   const rows=this.s.rows('SELECT * FROM ai_usage WHERE owner=? AND provider=?',owner,'openai');
   saved.checkpointAt=this.s.now();saved.baselineNanoUsd=rows.reduce((sum,row)=>sum+(row.nano_usd??0),0);
   saved.checkpointSeq=this.s.one('SELECT MAX(seq) AS seq FROM ai_usage')?.seq??0;
   saved.pendingIds=rows.filter(row=>row.finished===null).map(row=>row.id);
  }
  this.s.sql.exec('INSERT INTO ai_usage_settings VALUES (?,?) ON CONFLICT(owner) DO UPDATE SET value=excluded.value',owner,JSON.stringify(saved));
  return this.getSettings(identity);
 }
 summary(identity) {
  const owner=ownerOf(identity),rows=this.s.rows('SELECT * FROM ai_usage WHERE owner=? ORDER BY seq',owner),now=new Date(this.s.now());
  const today=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()),month=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1);
  const periods={today:empty(),month:empty(),total:empty()},byFeature=Object.create(null),byProvider=Object.create(null);
  const add=(target,row)=>{target.requests++;target.nanoUsd+=row.nano_usd??0;target.unknownRequests+=row.nano_usd===null?1:0;target.inputTokens+=row.input_tokens??0;target.outputTokens+=row.output_tokens??0;};
  for(const row of rows) {
   add(periods.total,row);if(row.created>=today)add(periods.today,row);if(row.created>=month)add(periods.month,row);
   add(byFeature[row.feature]??=empty(),row);add(byProvider[row.provider]??=empty(),row);
  }
  const saved=this.stored(identity),settings=this.getSettings(identity),direct=rows.filter(row=>row.provider==='openai');
  const newKnown=direct.reduce((sum,row)=>sum+(row.nano_usd??0),0)-(saved.baselineNanoUsd??0);
  const unknown=direct.filter(row=>row.nano_usd===null&&(row.seq>(saved.checkpointSeq??0)||(saved.pendingIds??[]).includes(row.id))).length;
  return {startedAt:this.s.one('SELECT started FROM ai_usage_meta WHERE id=1').started,pricingDate:PRICING_DATE,pricingUrl:PRICING_URL,periods,byFeature,byProvider,settings,
   balance:{manualBalanceUsd:settings.manualBalanceUsd,checkpointAt:saved.checkpointAt??null,remainingNanoUsd:settings.manualBalanceUsd===null?null:Math.max(0,Math.round(settings.manualBalanceUsd*1e9)-newKnown),unknownRequests:unknown,upperBound:true,expiresOn:settings.expiresOn,expired:!!settings.expiresOn&&this.s.now()>=Date.parse(settings.expiresOn+'T00:00:00Z')}};
 }
}
