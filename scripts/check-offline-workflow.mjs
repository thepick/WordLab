import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=resolve(process.argv[2]||'.');
const html=join(root,'WordLab v0.2.0.html');
readFileSync(html);
const fileUrl=pathToFileURL(html).href;
const blocked=[];
const browser=await chromium.launch({headless:true});

async function freshPage({blockStorage=false,blockSpeech=false}={}){
 const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
 if(blockStorage||blockSpeech)await context.addInitScript(({blockStorage,blockSpeech})=>{
  if(blockStorage)Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new DOMException('Storage blocked by offline regression fixture','SecurityError');}});
  if(blockSpeech)Object.defineProperty(window,'speechSynthesis',{configurable:true,get(){return undefined;}});
 },{blockStorage,blockSpeech});
 const page=await context.newPage();
 page.setDefaultTimeout(10000);
 page.on('pageerror',error=>{throw error;});
 await context.route('**/*',route=>{
  if(route.request().url().startsWith('file:'))return route.continue();
  blocked.push(route.request().url());return route.abort();
 });
 return {context,page};
}

async function createSet(page,name,words){
 await page.click('#new-list');
 await page.fill('#create-list-name',name);
 await page.fill('#create-list-words',words.join('\n'));
 await page.click('#save-list-draft');
 await page.waitForSelector('#create-list-dialog',{state:'hidden'});
}

try{
 const formal=await freshPage();
 await formal.page.goto(fileUrl+'?selftest=1');
 await formal.page.waitForFunction(()=>['passed','failed'].includes(document.body.dataset.selftest));
 const formalText=await formal.page.locator('body').innerText();
 const formalStatus=await formal.page.locator('body').getAttribute('data-selftest');
 const selftest=formalText.match(/\b\d+\/\d+ checks passed\b/)?.[0];
 const formalFailures=formalText.split('\n').filter(line=>line.startsWith('✗ '));
 assert.ok(selftest,'Built-in formal test count was not shown');
 await formal.context.close();

 const run=await freshPage();
 const page=run.page;
 await page.goto(fileUrl);
 assert.equal(await page.locator('body').getAttribute('data-entry'),'offline');
 await page.waitForSelector('#setup-screen:not([hidden])');
 await createSet(page,'Offline regression fixture',['copper','liquid','vapor','condense','evaporate','solid']);
 await page.click('#edit-list');
 await page.fill('#create-list-name','Offline regression fixture edited');
 await page.fill('#create-list-words','copper\nliquid\nvapor\ncondense\nevaporate\nsolid\nmixture');
 await page.click('#save-list-draft');
 await page.waitForSelector('#create-list-dialog',{state:'hidden'});
 const original=await page.evaluate(()=>{
  const s=JSON.parse(localStorage.getItem('spell.state'));
  return {words:s.lists[0].words,name:s.lists[0].name};
 });
 assert.equal(original.words.length,7);
 assert.equal(original.name,'Offline regression fixture edited');
 let shuffled=false;
 for(let attempt=0;attempt<5&&!shuffled;attempt++){
  await page.click('#shuffle-words');
  await page.waitForFunction(()=>!document.querySelector('#shuffle-undo').hidden);
  const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('spell.state')).lists[0].words);
  shuffled=after.some((word,index)=>word!==original.words[index]);
  if(!shuffled)await page.click('#shuffle-undo');
 }
 assert.ok(shuffled,'Shuffle did not change order after five attempts');
 await page.click('#shuffle-undo');
 await page.waitForFunction(()=>document.querySelector('#shuffle-undo').hidden);
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('spell.state')).lists[0].words),original.words);
 await page.click('#start-session');
 await page.waitForSelector('#practice-screen:not([hidden])');
 await page.click('#pause-button');
 await page.waitForSelector('#pause-overlay[open]');
 await page.reload();
 await page.waitForSelector('#resume-screen:not([hidden])');
 const savedBeforeResume=await page.evaluate(()=>JSON.parse(localStorage.getItem('spell.state')).session);
 assert.equal(savedBeforeResume.phase,'paused');
 await page.click('#resume-button');
 await page.waitForSelector('#practice-screen:not([hidden])');
 assert.equal(await page.locator('#list-name-practice').innerText(),'Offline regression fixture edited');
 await page.click('#pause-button');
 await page.waitForSelector('#pause-overlay[open]');
 await page.click('#back-setup');
 await page.waitForSelector('#setup-screen:not([hidden])');
 await page.click('#open-tools');
 await page.waitForSelector('#tools-dialog[open]');
 const downloadWait=page.waitForEvent('download');
 await page.click('#export-json');
 const download=await downloadWait;
 const exportPath=await download.path();
 assert.ok(exportPath,'Backup export did not produce a file');
 const exported=readFileSync(exportPath);
 const exportFormat=exported.subarray(0,2).toString()==='PK'?'ZIP':'JSON';
 if(exportFormat==='JSON'){
  const backup=JSON.parse(exported.toString('utf8'));
  assert.equal(backup.kind,'spellingcoach-backup');
  assert.equal(backup.v,1);
  assert.deepEqual(backup.state.lists[0].words,original.words);
 }
 const clean=await freshPage();
 await clean.page.goto(fileUrl);
 await clean.page.click('#open-tools');
 clean.page.once('dialog',dialog=>dialog.accept());
 await clean.page.setInputFiles('#json-file',{name:download.suggestedFilename(),mimeType:'application/zip',buffer:exported});
 await clean.page.waitForSelector('#tools-dialog',{state:'hidden'});
 const saved=()=>clean.page.evaluate(()=>JSON.parse(localStorage.getItem('spell.state')).lists);
 assert.deepEqual((await saved())[0].words,original.words);
 await clean.page.click('#open-tools');
 const legacy={v:1,lists:[{id:'legacy',name:'Older list',words:['Moon','sun'],defs:{Moon:'A satellite.'}}]};
 const loadLegacy=async value=>clean.page.setInputFiles('#json-file',{name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
 let warning='';
 clean.page.once('dialog',async dialog=>{warning=dialog.message();await dialog.dismiss();});
 await loadLegacy({...legacy,unknownField:true});
 await clean.page.waitForFunction(()=>!document.querySelector('#json-file').value);
 assert.match(warning,/unknownField/);assert.equal((await saved()).length,1);
 await loadLegacy(legacy);
 await clean.page.waitForFunction(()=>document.querySelector('#backup-status').textContent.includes('Imported 1'));
 const older=(await saved()).find(list=>list.name==='Older list');
 assert.deepEqual(older.words,legacy.lists[0].words);assert.deepEqual(older.defs,legacy.lists[0].defs);
 await clean.context.close();
 await run.context.close();

 const storage=await freshPage({blockStorage:true});
 await storage.page.goto(fileUrl);
 await storage.page.waitForSelector('#storage-warning:not([hidden])');
 await createSet(storage.page,'Storage blocked fixture',['paper','pencil']);
 assert.ok((await storage.page.locator('#list-select').innerText()).includes('Storage blocked fixture'));
 await storage.page.click('#start-session');
 await storage.page.waitForSelector('#practice-screen:not([hidden])');
 await storage.context.close();

 const speech=await freshPage({blockSpeech:true});
 await speech.page.goto(fileUrl);
 await createSet(speech.page,'Speech blocked fixture',['paper','pencil']);
 await speech.page.click('#start-session');
 await speech.page.waitForSelector('#practice-screen:not([hidden])');
 await speech.page.waitForFunction(()=>document.querySelector('#feedback').textContent.includes('Audio is unavailable'));
 const speechCheck={fallbackMessage:(await speech.page.locator('#feedback').innerText()).trim(),answerEnabled:await speech.page.locator('#answer-input').isEnabled()};
 assert.equal(speechCheck.answerEnabled,false,'Spelling answers require an audible prompt');
 await speech.context.close();

 assert.deepEqual(blocked,[],'Browser attempted a network request during the file-based offline checks');
 const report={result:formalStatus==='passed'?'PASS':'FAIL',selftest,formalFailures,journey:['file URL open','set create/edit','shuffle/undo','practice start/pause','reload/resume','clean-profile backup round trip','unknown field warning and cancellation','legacy JSON capitalization and definitions'],exportFormat,storageBlocked:'warning shown and in-memory set remained usable',deviceSpeechBlocked:speechCheck,networkRequests:blocked.length};
 console.log(JSON.stringify(report,null,2));
 assert.equal(formalStatus,'passed','Built-in formal self-test failed');
}finally{
 await browser.close();
}
