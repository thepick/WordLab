const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

function blockers(words) {
 const element=tag=>({tag,children:[],dataset:{},hidden:false,textContent:'',append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];},
  contains(node){return this===node||this.children.some(child=>child.contains(node));},
  querySelectorAll(){return this.children.flatMap(child=>[child,...child.querySelectorAll()]).filter(child=>child.dataset.blockerKey);},focus(){context.document.activeElement=this;}});
 const host=element('div'),list={id:'fixture'},state={};
 const context=vm.createContext({document:{createElement:element},$:id=>id==='ai-publish-blockers'?host:{value:'spelling'},
  state,sharing:{list,records:words},teacherAction:fn=>fn,isVocabularyDraft:()=>false,
  workspaceSpellingState:()=>({label:'Ready'}),revealWorkspaceWord:async(word,audio)=>{context.revealed={word,audio};},renderSharing(){context.refreshed=true;}});
 const source=fs.readFileSync('src/teacher.js','utf8');
 vm.runInContext(source.slice(source.indexOf('function renderSharingBlockers('),source.indexOf('function resetStudentLinkCopy(')),context);
 vm.runInContext('renderSharingBlockers({approved:[],drafts:[]},"spelling")',context);
 return {host,context};
}

test('large blocker groups show a short preview while retaining every guarded word action',async()=>{
 const h=blockers(Array.from({length:200},(_,i)=>({word:'term '+(i+1)})));
 const line=h.host.children[0],more=h.host.children[1];
 assert.match(line.children[0].textContent,/200/);
 assert.equal(line.children.filter(node=>node.tag==='a').length,5);
 assert.equal(more.tag,'details');
 assert.match(more.children[0].textContent,/195/);
 const remaining=more.children[1].children;
 assert.equal(remaining.length,195);
 await remaining[194].onclick();
 assert.equal(h.context.revealed.word,'term 200');
 assert.equal(h.context.revealed.audio,true);
 h.context.sharing.list={id:'another-set'};
 await assert.rejects(remaining[194].onclick(),/set changed/);
});

test('short and resolved blocker groups do not create redundant disclosures or stale actions',async()=>{
 const h=blockers([{word:'solid'}]);
 assert.equal(h.host.children.length,1);
 const link=h.host.children[0].children.find(node=>node.tag==='a');
 h.context.sharing.records[0].spelling={sentence:'A solid keeps its shape.'};
 await link.onclick();
 assert.equal(h.context.refreshed,true);
 assert.equal(h.context.revealed,undefined);
 const empty=blockers([]);
 assert.equal(empty.host.hidden,true);
});

test('background blocker refresh preserves expanded groups and keyboard focus',()=>{
 const h=blockers(Array.from({length:8},(_,i)=>({word:'term '+i})));
 const more=h.host.children[1];more.open=true;more.ontoggle?.();
 const active=more.children[1].children[2];h.context.document.activeElement=active;
 vm.runInContext('renderSharingBlockers({approved:[],drafts:[]},"spelling")',h.context);
 assert.equal(h.host.children[1],more,'unchanged polling must retain the existing DOM');
 h.context.sharing.records.shift();
 vm.runInContext('renderSharingBlockers({approved:[],drafts:[]},"spelling")',h.context);
 assert.equal(h.host.children[1].open,true);
 assert.equal(h.context.document.activeElement.textContent,'term 7');
 assert(h.host.contains(h.context.document.activeElement));
});
