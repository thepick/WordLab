const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const page=require('../scripts/entries.cjs').markup(file=>fs.readFileSync(file,'utf8'),'teacher');

test('Terms and Audio precede Share and Copy sits beside the generated student link',()=>{
 assert(page.indexOf('id="workspace-words-editor"')<page.indexOf('id="workspace-audio-list"'));
 assert(page.indexOf('id="workspace-audio-list"')<page.indexOf('id="workspace-share-slot"'));
 assert.match(page,/<div class="student-link-buttons">[\s\S]*?id="ai-share"[\s\S]*?Copy link[\s\S]*?id="ai-qr"[\s\S]*?QR code[\s\S]*?<\/div>/);
 assert(page.includes('Current student link'));assert(page.includes('Updating keeps the same link.'));
 assert(!page.includes('More drafting options for this set'));
 assert(!page.includes('Vocabulary reuse'));assert(!page.includes('id="ai-publish-cache"'));
 const teacher=fs.readFileSync('src/teacher.js','utf8');
 for(const id of ['ai-dialect','ai-esl','ai-distractors','ai-explanations','ai-reuse','ai-only-missing','ai-publish-cache']){
  assert(!page.includes('id="'+id+'"'));assert(!teacher.includes("$('"+id+"')"));
 }
});

test('the normal workspace keeps word editing and practice rules in named disclosures',()=>{
 assert(/<details id="workspace-words-editor"/.test(page));
 assert(/<details id="shared-practice-options"/.test(page));
 assert(/<details id="vocab-more-actions"/.test(page));
 assert(!/<form id="teacher-keys-form"[\s\S]*?id="teacher-reload-sets"[\s\S]*?<\/form>/.test(page));
 assert(/id="tools-recovery"/.test(page));
});

test('student example sentences remain part of ordinary vocabulary review',()=>{
 assert(page.indexOf('id="vocab-examples"')<page.indexOf('id="vocab-advanced"'));
 assert(/id="vocab-review-content"/.test(page));
 assert(/id="vocab-word-next"/.test(page));
});

test('full vocabulary generation is optional while spelling preparation is in Audio',()=>{
 const optional=page.slice(page.indexOf('id="workspace-vocabulary"'),page.indexOf('id="workspace-audio"'));
 assert(optional.includes('id="workspace-generation-slot"'));
 assert(page.indexOf('id="workspace-prepare-spelling"')<page.indexOf('id="workspace-audio-list"'));
 assert.equal((page.match(/id="ai-generate"/g)||[]).length,1);
 assert.match(page,/id="ai-generate">Generate vocabulary<\/button>/);
});

test('Import Set stays inside the app content container',()=>{
 const panel=page.indexOf('<section id="terms-import-panel"');
 assert.equal([...page.matchAll(/id="terms-import-panel"/g)].length,1);
 assert(panel>page.indexOf('<main>'));
 assert(panel<page.indexOf('</main>'),'Import Set must share the app content width and header spacing');
});

test('workspace navigation switches Terms and Audio while sharing remains directly accessible',()=>{
 const nav=page.match(/<nav class="workspace-sections"[^>]*>(.*?)<\/nav>/)[1];assert(nav.includes('workspace-nav-terms'));assert(nav.includes('workspace-nav-audio'));assert(nav.includes('workspace-nav-share'));assert(page.includes('<aside class="workspace-share" aria-labelledby="teacher-publishing-title">'));
 assert.match(page,/id="ai-share-label">Copy link<\/span>/);assert.match(page,/id="ai-copy-status" class="sr" role="status"/);
});

test('workspace cleanup keeps one export, direct vocabulary actions, and task-focused audio copy',()=>{
 const workspace=page.slice(page.indexOf('<section id="prepare-share-screen"'),page.indexOf('<section id="practice-screen"'));
 assert(!page.includes('workspace-export-images'));assert(workspace.includes('id="workspace-export-set"'));
 assert.match(page,/<div class="workspace-approval-bar">[\s\S]*?id="workspace-edit-vocabulary"[\s\S]*?id="workspace-approve-all"[\s\S]*?<\/div>/);
 const vocabulary=page.slice(page.indexOf('<details id="workspace-vocabulary"'),page.indexOf('<aside class="workspace-share"'));assert(!vocabulary.includes('More review actions'));
 assert.match(page,/<p class="audio-subtitle">Word → sentence → word<\/p>/);
 assert.match(page,/<details id="workspace-audio-details"><summary>Recording details<\/summary><p class="hint">New direct recordings use Marin; backup uses Alloy\.<\/p><div id="workspace-audio-slot">/);
 for(const file of ['src/media.js','src/set-transfer.js'])assert(!fs.readFileSync(file,'utf8').includes('workspace-export-images'));
});

test('usage panel shares the named dialog heading and picture saving starts hidden',()=>{
 assert.match(page,/<section id="teacher-usage"[^>]*aria-labelledby="teacher-title"/);assert(!page.includes('id="teacher-usage-title"'));assert.match(page,/id="shared-images-offline"[^>]*hidden/);
});

test('word grouping controls appear only when there is another group',()=>{
 const vm=require('node:vm'),app=fs.readFileSync('src/app.js','utf8').replace('// BUILD:SETUP',()=>fs.readFileSync('src/setup.js','utf8'));const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id)};
 const c=vm.createContext({$:get,selectedList:()=>c.list,selectedWords:()=>c.chosen,updateCoachSetup(){}});
 vm.runInContext(app.slice(app.indexOf('function selectedGroup('),app.indexOf('function selectedWords(')),c);vm.runInContext(app.slice(app.indexOf('function countSelected('),app.indexOf('function loadSettings(')),c);
 for(const n of [0,1,20,21,40]){c.list={words:Array.from({length:n},(_,i)=>'word'+i)};c.chosen=c.list.words.slice(0,20);vm.runInContext('countSelected()',c);assert.equal(get('select-next-group').hidden,n<=20,String(n));assert.equal(get('group-status').hidden,n<=20,String(n));if(n<=20)assert.equal(get('group-status').textContent,'');else{assert.match(get('group-status').textContent,/Group 1 of 2/);assert.equal(get('select-next-group').textContent,'Next 20');}}
});
