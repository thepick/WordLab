const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(){
 const nodes=new Map(),menus=[],listeners={};const node=()=>({children:[],attributes:{},hidden:true,style:{},classList:{toggle(){}},append(...children){this.children.push(...children);},setAttribute(k,v){this.attributes[k]=v;},getAttribute(k){return this.attributes[k];},getBoundingClientRect:()=>({width:180,height:40}),focus(){this.focused=true;}});
 const document={documentElement:{clientWidth:800,clientHeight:600},createElement:node,querySelectorAll:()=>menus,addEventListener:(k,v)=>listeners[k]=v,elementFromPoint:()=>null};
 const c=vm.createContext({document,$:id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},state:{lists:[{id:'a',name:'A <long> lesson'}],library:{snapshot:{folders:[{id:'f_english',name:'English',parentId:null}]}}},console});vm.runInContext((fs.readFileSync('src/library-state.js','utf8')+'\n'+fs.readFileSync('src/library-ui.js','utf8')),c);
 return{c,nodes,menus,listeners,node,run:code=>vm.runInContext(code,c)};
}
test('blank library space targets root, folder containers retain containment, and controls are excluded',()=>{
 const h=fixture(),root=h.node(),folder=h.node();root.setAttribute('data-library-drop','');folder.setAttribute('data-library-drop','f_english');
 h.c.document.elementFromPoint=()=>({closest:s=>s==='[data-library-drop]'?root:null});assert.equal(h.run('libraryDropTarget(10,20)'),h.nodes.get('library-drop-root'));
 h.c.document.elementFromPoint=()=>({closest:s=>s==='[data-library-drop]'?folder:null});assert.equal(h.run('libraryDropTarget(10,20)'),folder);
 h.c.document.elementFromPoint=()=>({closest:s=>s==='[data-library-drop]'?root:{}});assert.equal(h.run('libraryDropTarget(10,20)'),null);
 h.c.document.elementFromPoint=()=>null;assert.equal(h.run('libraryDropTarget(10,20)'),null);
});
test('drag preview uses plain name text, follows pointer, clamps to viewport, and clears',()=>{
 const h=fixture();h.run("libraryRuntime.drag={node:{classList:{toggle(){}}},target:{type:'sets',localIds:['a']}};showLibraryDragPreview(790,590)");const preview=h.nodes.get('library-drag-preview');assert.equal(preview.hidden,false);assert.equal(h.nodes.get('library-drag-name').textContent,'A <long> lesson');assert.equal(preview.style.left,'612px');assert.equal(preview.style.top,'552px');
 h.run('showLibraryDragPreview(30,40)');assert.equal(preview.style.left,'46px');assert.equal(preview.style.top,'56px');h.run('clearLibraryDrag()');assert.equal(preview.hidden,true);
});
