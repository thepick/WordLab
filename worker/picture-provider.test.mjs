import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePicture,PICTURE_MODELS,normalizePicture} from './picture-provider.mjs';
import {decodeImage} from './vendor/image-decode.mjs';
import {inflateSync,deflateSync} from 'node:zlib';
const entry={word:'fraction',definition:'A number representing equal parts of a whole.',readingLevel:5};
const plan={status:'ready',meaning:'Equal parts of one whole',kind:'diagram',scene:'One bar divided into four equal parts, three shaded.',alt:'A bar with three of four equal sections shaded.',diagram:{type:'fraction',numerator:3,denominator:4}};
const review={approved:true,meaningCorrect:true,ageAppropriate:true,noAnswerLeakage:true,quantityCorrect:true,sentenceAligned:true,visibleText:'',message:'Checked.'};
const reply=value=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}],usage:{cost:0.001}});
function fixture(values){const calls=[],stages=[],usage=[];return {calls,stages,usage,args:{entry,key:'test-secret',fetcher:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return values.shift()();},onStage:async s=>stages.push(s),onUsage:u=>usage.push(u)}};}
test('missing definition clarifies without spending',async()=>{const f=fixture([]);const r=await generatePicture({...f.args,entry:{word:'bank'}});assert.equal(r.status,'needs_clarification');assert.equal(f.calls.length,0);});
test('fraction raster is exact, independently reviewed, bounded and hashed',async()=>{const f=fixture([()=>reply(plan),()=>reply(review)]),r=await generatePicture(f.args);assert.equal(r.status,'candidate');assert.deepEqual(f.stages,['planning','reviewing']);assert.equal(f.calls[1].body.model,PICTURE_MODELS.reviewer);assert.equal(f.usage.length,2);assert.deepEqual(decodeImage(r.bytes,r.image.type),{width:r.image.width,height:r.image.height});assert.equal(r.image.hash,r.image.id);assert.ok(r.bytes.length<1048576);assert.ok(f.calls[1].body.messages[1].content.some(c=>c.type==='image_url'));assert.equal(r.plan.intended_sense,plan.meaning);assert.equal(r.plan.scene_description,r.plan.scene);assert.equal(r.plan.study_only,false);});
test('planner clarification and unsafe diagram stop before render',async()=>{for(const p of [{status:'needs_clarification',message:'Which meaning?'},{...plan,diagram:{type:'fraction',numerator:9,denominator:4}}]){const f=fixture([()=>reply(p)]);assert.notEqual((await generatePicture(f.args)).status,'candidate');assert.equal(f.calls.length,1);}});
test('alt cannot reveal target or regular inflections',async()=>{for(const alt of ['A fraction appears.','FRACTIONS on a board.']){const f=fixture([()=>reply({...plan,kind:'illustration',diagram:undefined,alt})]);assert.equal((await generatePicture(f.args)).status,'rejected');assert.equal(f.calls.length,1);}});
test('inflection guard covers doubled consonants and s-ending stems',async()=>{for(const [word,alt] of [['run','A running child.'],['glass','Several glasses.'],['study','She studies.']]){const f=fixture([()=>reply({...plan,kind:'illustration',diagram:undefined,alt})]);assert.equal((await generatePicture({...f.args,entry:{...entry,word}})).status,'rejected');assert.equal(f.calls.length,1);}});
test('failed vision never exposes image bytes',async()=>{const f=fixture([()=>reply(plan),()=>reply({...review,noAnswerLeakage:false})]),r=await generatePicture(f.args);assert.equal(r.status,'rejected');assert.equal(r.bytes,undefined);});
test('visible headings reject even an otherwise all-true review',async()=>{const f=fixture([()=>reply(plan),()=>reply({...review,visibleText:'BEFORE AFTER'})]),r=await generatePicture(f.args);assert.equal(r.status,'rejected');assert.equal(r.bytes,undefined);});
test('review must explicitly report its visible text inspection',async()=>{const f=fixture([()=>reply(plan),()=>reply({...review,visibleText:undefined})]);await assert.rejects(generatePicture(f.args),e=>e.code==='picture_invalid');});
test('saved sentence reaches planner and reviewer; sentence mismatch rejects',async()=>{
 const example='Lina colored a fraction of the flag.',f=fixture([()=>reply(plan),()=>reply({...review,sentenceAligned:false})]),r=await generatePicture({...f.args,entry:{...entry,example},feedback:'x'.repeat(1000)});
 assert.equal(r.status,'rejected');assert.equal(r.bytes,undefined);assert.equal(JSON.parse(f.calls[0].body.messages[1].content).entry.example,example);assert.equal(JSON.parse(f.calls[1].body.messages[1].content[0].text).entry.example,example);
});
test('network and server ambiguity is sanitized, never retried',async()=>{for(const make of [()=>{throw Error('test-secret');},()=>new Response('test-secret',{status:503})]){const f=fixture([make]);await assert.rejects(generatePicture(f.args),e=>e.code==='picture_uncertain'&&!e.message.includes('test-secret'));assert.equal(f.calls.length,1);}});
test('known provider rejection is distinct',async()=>{const f=fixture([()=>Response.json({error:{code:'credit_balance_exhausted'}},{status:402})]);await assert.rejects(generatePicture(f.args),e=>e.rejected===true&&e.code==='provider_credits');});
test('callback guard prevents dispatch',async()=>{const f=fixture([]);await assert.rejects(generatePicture({...f.args,onStage:async()=>{throw Error('cancelled');}}),/cancelled/);assert.equal(f.calls.length,0);});
test('bounded response and malformed JSON stop safely',async()=>{for(const make of [()=>new Response('x'.repeat(70000)),()=>reply({...plan,alt:'x'.repeat(301)})]){const f=fixture([make]);await assert.rejects(generatePicture(f.args),e=>['picture_uncertain','picture_invalid'].includes(e.code));}});
test('normalization rejects executable markup',async()=>{await assert.rejects(normalizePicture(new TextEncoder().encode('<svg></svg>'),'image/svg+xml'));});
function pixels(bytes){const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),parts=[];for(let at=8;at+12<=bytes.length;){const n=v.getUint32(at);if(v.getUint32(at+4)===0x49444154)parts.push(bytes.subarray(at+8,at+8+n));at+=n+12;}return inflateSync(Buffer.concat(parts));}
test('fraction and comparison diagram pixels match the declared quantities',async()=>{
 for(const diagram of [{type:'fraction',numerator:3,denominator:4},{type:'comparison',left:3,right:7,relation:'less'}]){
  const f=fixture([()=>reply({...plan,diagram}),()=>reply(review)]),r=await generatePicture(f.args),raw=pixels(r.bytes),stride=512*3+1;
  const blue=(x,y)=>raw[y*stride+1+x*3]===35;
  if(diagram.type==='fraction'){assert.deepEqual([88,200,312,424].map(x=>blue(x,150)),[true,true,true,false]);}
  else{assert.equal(Array.from({length:10},(_,i)=>blue(40+i*44,60)).filter(Boolean).length,3);assert.equal(Array.from({length:10},(_,i)=>blue(40+i*44,190)).filter(Boolean).length,7);}
 }
});
test('illustration uses exact API then normalizes pixels before vision dispatch',async()=>{
 const seed=fixture([()=>reply(plan),()=>reply(review)]),png=(await generatePicture(seed.args)).bytes;
 const f=fixture([()=>reply({...plan,kind:'illustration',diagram:undefined}),()=>Response.json({data:[{b64_json:Buffer.from(png).toString('base64')}]}),()=>reply(review)]),r=await generatePicture(f.args);
 assert.equal(r.status,'candidate');assert.deepEqual(f.stages,['planning','rendering','reviewing']);assert.equal(f.calls[1].url,'https://api.openai.com/v1/images/generations');assert.equal(f.calls[1].body.provider,undefined);assert.equal(f.calls[1].body.size,'1024x1024');assert.equal(f.calls[1].body.quality,'medium');assert.equal(f.calls[1].body.output_format,'png');assert.equal(f.calls[1].body.response_format,undefined);assert.equal(f.calls[1].body.n,1);assert.equal(r.image.type,'image/png');assert.deepEqual(pixels(r.bytes),pixels(png));
});

test('direct OpenAI transport uses supported chat controls and credentials',async()=>{
 const f=fixture([()=>reply(plan),()=>reply(review)]);await generatePicture({...f.args,fetcher:async(url,options)=>{assert.equal(url,'https://api.openai.com/v1/chat/completions');assert.equal(options.headers.Authorization,'Bearer test-secret');const body=JSON.parse(options.body);assert.equal(body.reasoning_effort,'low');assert.equal(body.max_completion_tokens,6000);assert.equal(body.provider,undefined);assert.equal(body.model,'gpt-6.2-sol');return f.calls.length++?reply(review):reply(plan);}});
});
test('only verified direct credit exhaustion falls back once, without replaying planning',async()=>{
 for(const [status,error,allowed] of [[429,{code:'insufficient_quota'},true],[402,{code:'credit_balance_exhausted'},true],[429,{code:'rate_limit_exceeded'},false],[401,{code:'invalid_api_key'},false],[500,{code:'insufficient_quota'},false],[429,{code:'project_spend_limit_exceeded',type:'insufficient_quota'},false]]){
  let router=false;const f=fixture([()=>reply(plan),()=>Response.json({error},{status}),()=>reply(review)]);
  const task=generatePicture({...f.args,getTarget:()=>({provider:router?'openrouter':'openai',key:'test-secret'}),onCreditExhausted:()=>{router=true;return true;}});
  if(allowed){assert.equal((await task).status,'candidate');assert.equal(f.calls.length,3);assert.equal(f.calls[2].url,'https://openrouter.ai/api/v1/chat/completions');assert.equal(f.calls[2].body.model,'openai/gpt-6.2-sol');assert.deepEqual(f.calls[2].body.provider.only,['openai']);}
  else {await assert.rejects(task);assert.equal(f.calls.length,2);assert.equal(router,false);}
 }
});
test('rendering fallback keeps completed plan, uses OpenAI images through Router and separates receipts',async()=>{
 const seed=fixture([()=>reply(plan),()=>reply(review)]),png=(await generatePicture(seed.args)).bytes;
 let router=false;const f=fixture([()=>reply({...plan,kind:'illustration',diagram:undefined}),()=>Response.json({error:{code:'insufficient_quota'}},{status:429}),()=>Response.json({data:[{b64_json:Buffer.from(png).toString('base64')}]}),()=>reply(review)]);
 const result=await generatePicture({...f.args,getTarget:()=>({provider:router?'openrouter':'openai',key:router?'router-secret':'direct-secret'}),onCreditExhausted:()=>{router=true;return true;}});
 assert.equal(result.status,'candidate');assert.deepEqual(f.stages,['planning','rendering','rendering','reviewing']);assert.equal(f.calls[2].url,'https://openrouter.ai/api/v1/images');assert.equal(f.calls[2].body.model,'openai/gpt-image-2.5-flare');assert.equal(f.calls[2].body.aspect_ratio,'1:1');assert.equal(f.calls[2].body.size,undefined);assert.deepEqual(f.calls[2].body.provider.only,['openai']);assert.equal(f.usage[1].rejected,true);assert.equal(f.usage[1].provider,'openai');
});
test('equivalent fractions preserve equal whole lengths and exact shading',async()=>{
 const diagram={type:'fraction_equivalence',numeratorA:1,denominatorA:2,numeratorB:2,denominatorB:4},f=fixture([()=>reply({...plan,diagram}),()=>reply(review)]),r=await generatePicture(f.args);
 assert.equal(r.status,'candidate');const raw=pixels(r.bytes),blue=(x,y)=>raw[y*(512*3+1)+1+x*3]===35;
 assert.deepEqual([88,200,312,424].map(x=>blue(x,80)),[true,true,false,false]);assert.deepEqual([88,200,312,424].map(x=>blue(x,220)),[true,true,false,false]);
 const bad=fixture([()=>reply({...plan,diagram:{...diagram,numeratorB:3}})]);assert.equal((await generatePicture(bad.args)).status,'rejected');assert.equal(bad.calls.length,1);
});
function pngFixture(width,height,rgba){
 const crc=data=>{let c=0xffffffff;for(const b of data){c^=b;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}return(c^0xffffffff)>>>0;};
 const chunk=(name,data)=>{const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(name,4);b.set(data,8);b.writeUInt32BE(crc(b.subarray(4,-4)),b.length-4);return b;};
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 const rows=Buffer.alloc(height*(width*4+1));for(let y=0;y<height;y++)for(let x=0;x<width;x++)rows.set(rgba(x,y),y*(width*4+1)+1+x*4);
 return new Uint8Array(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('tEXt',Buffer.from('ignored metadata')),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}
test('normalizes large RGBA PNG to RGB, composites transparency, strips metadata',async()=>{
 const input=pngFixture(2048,4,()=>[10,20,30,0]),r=await normalizePicture(input,'image/png');assert.equal(r.width,512);assert.equal(r.height,1);assert.equal(r.bytes[25],2);assert.ok(r.bytes.length<1048576);assert.ok(!Buffer.from(r.bytes).includes(Buffer.from('ignored metadata')));assert.ok([...pixels(r.bytes).subarray(1)].every(c=>c===255));
});
test('PNG CRC corruption and oversized dimensions are rejected before review',async()=>{
 const bytes=pngFixture(4,4,()=>[5,20,30,255]);bytes[35]^=1;await assert.rejects(normalizePicture(bytes,'image/png'),e=>e.code==='picture_invalid');
 const wide=pngFixture(4097,1,()=>[0,0,0,255]);await assert.rejects(normalizePicture(wide,'image/png'),e=>e.code==='picture_invalid');
});
test('PNG decode rejects images above the four-megapixel memory bound',async()=>{
 const tooManyPixels=pngFixture(2049,2048,()=>[0,0,0,255]);await assert.rejects(normalizePicture(tooManyPixels,'image/png'),e=>e.code==='picture_invalid');
});
test('private review evidence may exceed alt length while remaining bounded',async()=>{
 const f=fixture([()=>reply(plan),()=>reply({...review,message:'Evidence. '.repeat(100)})]),r=await generatePicture(f.args);assert.equal(r.status,'candidate');assert.equal(r.review.message.length,999);
});
test('diagram scene and alt match deterministic geometry despite planner circles',async()=>{
 const f=fixture([()=>reply({...plan,scene:'Two circles divided into sectors.',alt:'Two circles with colored sectors.',diagram:{type:'fraction_equivalence',numeratorA:1,denominatorA:2,numeratorB:2,denominatorB:4}}),()=>reply(review)]),r=await generatePicture(f.args);
 assert.equal(r.status,'candidate');assert.match(r.plan.alt,/bars/);assert.doesNotMatch(r.plan.alt,/circles/);assert.match(r.plan.alt,/1 of 2/);assert.match(r.plan.alt,/2 of 4/);assert.equal(r.plan.scene_description,r.plan.scene);assert.match(r.plan.scene,/bars/);
});
