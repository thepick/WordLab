const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function harness(){const nodes=new Map();const node=tag=>({tagName:tag,attributes:{},style:{},getBoundingClientRect:()=>({width:180,height:40}),children:[],hidden:false,disabled:false,value:'',textContent:'',classList:{add(){},toggle(){}},append(...x){this.children.push(...x);},replaceChildren(...x){this.children=x;this.textContent='';},setAttribute(name,value){this.attributes[name]=value;},getAttribute(name){return this.attributes[name];},closest(selector){return selector==='[data-library-drop]'?this:null;},setPointerCapture(){},hasPointerCapture(){return false;},addEventListener(){},focus(){},add(){},showModal(){this.open=true;},close(){this.open=false;}});const c=vm.createContext({Library:require('../src/library.js'),Dictation:require('../src/dictation.js'),console,entryPage:'offline',sharedReview:null,ai:{role:'offline',token:'',root:''},state:{lists:[{id:'a',name:'Lesson 1'},{id:'b',name:'Lesson 1'}]},listId:'',document:{documentElement:{clientWidth:1000,clientHeight:800},createElement:node,elementFromPoint:()=>null},$:id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},save:()=>true,status(){},renderSetup(){},leaveTeacherSetWorkspace:async()=>true});vm.runInContext((fs.readFileSync('src/library-state.js','utf8')+'\n'+fs.readFileSync('src/library-ui.js','utf8')),c);vm.runInContext("state.library=emptyLibraryState();state.library.snapshot={v:1,folders:[{id:'f_class',parentId:null,name:'IP5/9 English'},{id:'f_unit',parentId:'f_class',name:'Unit 4'}],placements:{a:'f_unit'}}",c);return{c,nodes,run:x=>vm.runInContext(x,c)};}
test('folder projection, virtual views, duplicate lesson paths and search retain destination',()=>{const h=harness();assert.equal(h.run('typeof libraryViewRows'),'function');h.run("libraryRuntime.folderId='f_unit'");assert.equal(h.run('libraryViewRows().lists.length'),1);h.run("libraryRuntime.query='Lesson'");assert.equal(h.run('libraryViewRows().lists.length'),2);assert.equal(h.run('libraryDestination()'),'f_unit');assert.equal(h.run("libraryLabel(state.lists[0])"),'IP5/9 English › Unit 4 › Lesson 1');h.run("libraryRuntime.view='unfiled';libraryRuntime.query=''");assert.equal(h.run('libraryViewRows().lists[0].id'),'b');});
test('empty folder rendering does not choose an unrelated set; bulk selection is independent',()=>{const h=harness();assert.equal(h.run('typeof libraryViewRows'),'function');h.run("libraryRuntime.folderId='f_class';renderLibrary()");assert.equal(h.run('listId'),'');h.run("libraryRuntime.checkedLocalIds.add('a');renderLibrary()");assert.equal(h.run('state.settings'),undefined);assert.equal(h.nodes.get('library-browser').hidden,false);});
test('blocked workspace exit preserves selected set',async()=>{const h=harness();h.run("listId='a';leaveTeacherSetWorkspace=async()=>false");assert.equal(await h.run("selectLibrarySet('b')"),false);assert.equal(h.run('listId'),'a');});

test('opening a library set enters preparation only after the existing exit guard succeeds',async()=>{
 const h=harness();h.run("entryPage='teacher';ai.role='teacher';ai.token='fixture';opened=[];showTeacherTools=async view=>opened.push(view)");
 await h.run("selectLibrarySet('b',true)");
 assert.equal(h.run('listId'),'b');assert.equal(h.run('opened.join()'),'workspace');
 h.run("leaveTeacherSetWorkspace=async()=>false");
 assert.equal(await h.run("selectLibrarySet('a',true)"),false);
 assert.equal(h.run('listId'),'b');assert.equal(h.run('opened.length'),1);
});
test('unfiled prototype-named pack IDs render as root sets',()=>{const h=harness();h.run("state.lists=[{id:'local-constructor',packId:'constructor',name:'Constructor set'},{id:'local-string',packId:'toString',name:'String set'}];state.library.snapshot=Library.empty();");assert.equal(h.run('libraryLabel(state.lists[0])'),'Constructor set');assert.equal(h.run('libraryViewRows().lists.length'),2);h.run('renderLibrary()');});
test('reset clears visible account search and private library DOM',()=>{const h=harness();h.run("$('library-search').value='private learner';$('library-items').textContent='Private folder';resetLibraryRuntime()");assert.equal(h.nodes.get('library-search').value,'');assert.equal(h.nodes.get('library-items').textContent,'');});

function teacher(h){h.run("entryPage='teacher';ai.role='teacher';ai.token='fixture';libraryRuntime.ready=true;state.library.authority='server';window={addEventListener(){}};showTeacherTools=async()=>{};initLibraryUI()");}
function descendants(node){return [node,...node.children.flatMap(descendants)];}
test('teacher tree keeps nested membership and search ancestor context without changing expansion',()=>{
 const h=harness();teacher(h);
 assert.equal(h.run('libraryTreeRows().folders[0].children.folders[0].folder.id'),'f_unit');
 assert.equal(h.run('libraryTreeRows().folders[0].expanded'),false);
 h.run("libraryRuntime.query='Lesson';libraryRuntime.expandedFolderIds.add('f_unit')");
 assert.equal(h.run('libraryTreeRows().folders[0].expanded'),true);
 assert.equal(h.run('libraryTreeRows().folders[0].children.folders[0].children.lists[0].id'),'a');
 h.run("libraryRuntime.query='Unit 4'");assert.equal(h.run('libraryTreeRows().folders[0].children.folders[0].folder.id'),'f_unit');assert.equal(h.run('libraryTreeRows().lists.length'),0);
 h.run("libraryRuntime.query='missing'");assert.equal(h.run('libraryTreeRows().folders.length'),0);
 h.run("libraryRuntime.query='' ");assert.equal(h.run('libraryTreeRows().folders[0].expanded'),false);
 assert.equal(h.run("libraryRuntime.expandedFolderIds.has('f_unit')"),true);
});
test('teacher folder toggle changes destination and selection controls are opt in',()=>{
 const h=harness();teacher(h);h.run('renderLibrary()');
 let rows=descendants(h.nodes.get('library-items'));
 assert.equal(rows.filter(n=>n.type==='checkbox').length,0);
 const folder=rows.find(n=>n.className==='library-folder-toggle');folder.onclick();
 assert.equal(h.run('libraryDestination()'),'f_class');assert.equal(h.run("libraryRuntime.expandedFolderIds.has('f_class')"),true);
 h.nodes.get('library-select-sets').onclick();
 assert.equal(h.nodes.get('library-select-sets').attributes['aria-pressed'],'true');
 assert.equal(descendants(h.nodes.get('library-items')).filter(n=>n.type==='checkbox').length,1);
 h.run("libraryRuntime.checkedLocalIds.add('b')");h.nodes.get('library-select-sets').onclick();
 assert.equal(h.run('libraryRuntime.checkedLocalIds.size'),0);
 h.run("navigateLibrary('f_unit')");assert.equal(h.run("libraryRuntime.expandedFolderIds.has('f_unit')"),true);
 h.run('resetLibraryRuntime()');assert.equal(h.run('libraryRuntime.selecting'),false);assert.equal(h.run('libraryRuntime.expandedFolderIds.size'),0);
});
test('teacher management views retain all-set and unfiled browsing with quiet selection controls',()=>{
 const h=harness();teacher(h);h.run("navigateLibrary(null,'all')");
 assert.equal(h.run('libraryTreeRows().lists.length'),2);assert.equal(h.run('libraryTreeRows().folders.length'),0);
 assert.equal(descendants(h.nodes.get('library-items')).filter(n=>n.type==='checkbox').length,0);
 h.run("navigateLibrary(null,'unfiled')");assert.equal(h.run('libraryTreeRows().lists[0].id'),'b');assert.equal(h.run('libraryTreeRows().folders.length'),0);
});
test('All sets distinguishes duplicate names with their folder paths',()=>{
 const h=harness();teacher(h);h.run("navigateLibrary(null,'all')");
 const paths=descendants(h.nodes.get('library-items')).filter(node=>node.className==='hint library-path').map(node=>node.textContent);
 assert.deepEqual(paths,['IP5/9 English › Unit 4 › Lesson 1','Lesson 1']);
 h.run("navigateLibrary()");assert.equal(descendants(h.nodes.get('library-items')).filter(node=>node.className==='hint library-path').length,0);
});
test('tree set opening expands ancestors only after a successful owner scoped exit',async()=>{
 const h=harness();teacher(h);h.run("libraryRuntime.expandedFolderIds.add('f_class');libraryRuntime.expandedFolderIds.add('f_unit');renderLibrary();leaveTeacherSetWorkspace=async()=>false");
 let button=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost' && n.children.some(child=>child.textContent==='Lesson 1'));
 h.run('libraryRuntime.expandedFolderIds.clear()');await button.onclick();assert.equal(h.run('libraryRuntime.expandedFolderIds.size'),0);assert.equal(h.run('listId'),'');
 h.run('leaveTeacherSetWorkspace=async()=>true');await button.onclick();assert.equal(h.run('listId'),'a');assert.equal(h.run("libraryRuntime.expandedFolderIds.has('f_unit')"),true);
 h.run("leaveTeacherSetWorkspace=async()=>{resetLibraryRuntime();ai.token='other';return true}");await button.onclick();assert.equal(h.run('libraryRuntime.expandedFolderIds.size'),0);
});

test('truncated folder names retain their full name as a title',()=>{
 const h=harness();teacher(h);h.run('renderLibrary()');
 const folder=descendants(h.nodes.get('library-items')).find(node=>node.className==='library-folder-toggle');
 assert.equal(folder.title,'IP5/9 English');
 assert.equal(folder.attributes['aria-label'],'Expand IP5/9 English');
});

test('New subfolder targets its folder, saves into an empty parent and reveals the child',async()=>{
 const h=harness();teacher(h);h.run("newListId=()=> 'child';renderLibrary();saveTeacherLibrary=async operation=>{state.library.snapshot=Library.apply(state.library.snapshot,operation);return true;}");
 h.run("libraryRuntime.folderId='f_class';renderLibrary()");h.nodes.get('library-new-subfolder').onclick();
 assert.equal(h.run('libraryRuntime.folderDraft.parentId'),'f_class');assert.equal(h.nodes.get('library-folder-parent').textContent,'Location: IP5/9 English');
 h.nodes.get('library-folder-name').value='New unit';await h.nodes.get('library-folder-form').onsubmit({preventDefault(){}});
 assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_child').parentId"),'f_class');assert.equal(h.run("libraryRuntime.expandedFolderIds.has('f_class')"),true);
 h.run("openLibraryFolder(null,'f_child');newListId=()=> 'grandchild'");h.nodes.get('library-folder-name').value='Lesson group';await h.nodes.get('library-folder-form').onsubmit({preventDefault(){}});
 assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_grandchild').parentId"),'f_child');
});

test('Rename folder shows its actual parent instead of the selected destination',()=>{
 const h=harness();h.run("libraryRuntime.folderId='f_unit';openLibraryFolder('f_class')");assert.equal(h.nodes.get('library-folder-parent').textContent,'Location: My sets');
});

test('direct sets precede subfolders inside their own folder, while root folders stay first',()=>{
 const h=harness();teacher(h);h.run("state.library.snapshot.placements.a='f_class';libraryRuntime.expandedFolderIds.add('f_class');renderLibrary()");
 const root=h.nodes.get('library-items'),folder=root.children[0],children=folder.children[1];assert.match(folder.className,/library-tree-folder/);assert.match(children.children[0].className,/library-tree-set/);assert.match(children.children[1].className,/library-tree-folder/);
});
function dragFixture(){const h=harness();teacher(h);h.run("state.lists.forEach(l=>l.remoteVersion=1);saveTeacherLibrary=async operation=>{state.library.snapshot=Library.apply(state.library.snapshot,operation);return true;};renderLibrary()");return h;}
function pointer(x=0,y=0){return {button:0,isPrimary:true,pointerType:'mouse',pointerId:1,clientX:x,clientY:y,preventDefault(){this.prevented=true;},stopPropagation(){}};}
function startDrag(source){source.onpointerdown(pointer());source.onpointermove(pointer(10));}
async function drop(h,source,target){h.c.document.elementFromPoint=()=>target;source.onpointermove(pointer(20));await source.onpointerup(pointer(20));}
test('drag set to folder and root reuses private moves and expands destination',async()=>{
 const h=dragFixture();let source=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');startDrag(source);
 let folder=descendants(h.nodes.get('library-items')).find(n=>n.className?.includes('library-folder-row'));await drop(h,source,folder);assert.equal(h.run('state.library.snapshot.placements.b'),'f_class');assert.equal(h.run("libraryRuntime.expandedFolderIds.has('f_class')"),true);
 source=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');startDrag(source);await drop(h,source,h.nodes.get('library-drop-root'));assert.equal(h.run('state.library.snapshot.placements.b'),undefined);assert.equal(h.run('libraryRuntime.drag'),null);
});
test('folder drag rejects cycles, accepts new parent, and preserves child sets',async()=>{
 const h=dragFixture();h.run("libraryRuntime.expandedFolderIds.add('f_class');renderLibrary()");let folders=descendants(h.nodes.get('library-items')).filter(n=>n.className==='library-folder-toggle');startDrag(folders[0]);
 let targets=descendants(h.nodes.get('library-items')).filter(n=>n.className?.includes('library-folder-row'));await drop(h,folders[0],targets[1]);assert.equal(h.run('state.library.snapshot.folders[0].parentId'),null);
 startDrag(folders[1]);await drop(h,folders[1],h.nodes.get('library-drop-root'));assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_unit').parentId"),null);assert.equal(h.run('state.library.snapshot.placements.a'),'f_unit');
});
test('drag rejects unsaved sets, external input, busy state, stale revision and changed account',async()=>{
 for(const change of ["state.lists[1].remoteVersion=0","libraryRuntime.busy=1","state.library.revision=12","ai.token='other'"]){
  const h=dragFixture(),source=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost'),target=descendants(h.nodes.get('library-items')).find(n=>n.className?.includes('library-folder-row'));startDrag(source);h.run(change);await drop(h,source,target);assert.equal(h.run('state.library.snapshot.placements.b'),undefined,change);
 }
 const h=dragFixture(),source=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');await source.onpointerup(pointer());assert.equal(h.run('state.library.snapshot.placements.b'),undefined);
});
test('pointer threshold, touch scrolling, cancellation and click suppression preserve normal opening',async()=>{
 const h=dragFixture(),source=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');
 source.onpointerdown({...pointer(),pointerType:'touch'});assert.equal(h.run('libraryRuntime.drag == null'),true);
 source.onpointerdown(pointer());source.onpointermove(pointer(3));assert.equal(h.run('libraryRuntime.drag.started'),false);await source.onpointerup(pointer(3));assert.equal(h.run('listId'),'');await source.onclick({detail:1});assert.equal(h.run('listId'),'b');
 h.run("listId='' ");startDrag(source);source.onpointercancel(pointer());assert.equal(h.run('libraryRuntime.drag'),null);assert.equal(h.nodes.get('library-drop-root').hidden,true);await source.onclick({detail:1,preventDefault(){}});assert.equal(h.run('listId'),'');await source.onclick({detail:0});assert.equal(h.run('listId'),'b');
});

test('Escape and lost capture cancel a drag; release rechecks its current destination',async()=>{
 for(const method of ['onlostpointercapture','onkeydown']){
  const h=dragFixture(),source=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');startDrag(source);source[method]({...pointer(),key:'Escape'});assert.equal(h.run('libraryRuntime.drag'),null);assert.equal(h.nodes.get('library-drop-root').hidden,true);
 }
 const h=dragFixture(),source=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost'),target=descendants(h.nodes.get('library-items')).find(n=>n.className?.includes('library-folder-row'));
 startDrag(source);h.c.document.elementFromPoint=()=>target;source.onpointermove(pointer(20));h.c.document.elementFromPoint=()=>null;await source.onpointerup(pointer(30));assert.equal(h.run('state.library.snapshot.placements.b'),undefined);
});

test('row controls are absent and Library actions targets the selected folder and set',()=>{
 const h=harness();teacher(h);h.run("libraryRuntime.folderId='f_class';listId='b';renderLibrary()");assert.equal(descendants(h.nodes.get('library-items')).filter(n=>n.className==='library-actions').length,0);
 h.nodes.get('library-rename-folder').onclick();assert.equal(h.run('libraryRuntime.folderDraft.id'),'f_class');h.nodes.get('library-move-folder').onclick();assert.equal(h.run('libraryRuntime.moveTarget.id'),'f_class');
 h.nodes.get('library-move-selected').onclick();assert.equal(h.run('libraryRuntime.moveTarget.localIds[0]'),'b');assert.equal(h.nodes.get('library-delete-folder').disabled,true);
});
test('right-click deletion captures its own target, rejects a changed account, and protects nonempty folders',async()=>{
 const h=harness();teacher(h);h.run("deleted=[];deleteLibrarySelection=async ids=>{deleted.push(...ids)};renderLibrary()");let button=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');button.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});assert.equal(h.nodes.get('library-context-menu').hidden,false);await h.nodes.get('library-context-delete').onclick();assert.equal(h.run("deleted.join(',')"),'b');
 button.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});h.run("ai.token='other'");await h.nodes.get('library-context-delete').onclick();assert.equal(h.run('deleted.length'),1);
 h.run("ai.token='fixture'");const folder=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-folder-toggle');folder.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});assert.equal(h.nodes.get('library-context-delete').disabled,true);
});

test('context mutations are unavailable until private library organization is ready',async()=>{
 const h=harness();teacher(h);h.run('renderLibrary()');const button=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');h.run('libraryRuntime.ready=false');button.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});assert.equal(h.run('libraryRuntime.context'),null);
 h.run("libraryRuntime.ready=true;state.library.authority='restored'");button.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});assert.equal(h.run('libraryRuntime.context'),null);
});

test('context Rename and Move use the clicked set and respect workspace exit guards',async()=>{
 const h=harness();teacher(h);h.run("opened=[];openListEditor=(list,renameOnly)=>opened.push([list.id,renameOnly]);renderLibrary()");const set=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-item-name ghost');
 set.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});assert.equal(h.nodes.get('library-context-new-subfolder').hidden,true);await h.nodes.get('library-context-move').onclick();assert.equal(h.run('libraryRuntime.moveTarget.localIds[0]'),'b');
 h.run('leaveTeacherSetWorkspace=async()=>false');set.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});await h.nodes.get('library-context-rename').onclick();assert.equal(h.run('opened.length'),0);
 h.run('leaveTeacherSetWorkspace=async()=>true');set.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});await h.nodes.get('library-context-rename').onclick();assert.equal(h.run("JSON.stringify(opened)"),'[["b",true]]');
});
test('folder context Rename, Move and New subfolder use the clicked folder rather than selected destination',async()=>{
 const h=harness();teacher(h);h.run("libraryRuntime.folderId='f_unit';renderLibrary()");const folder=descendants(h.nodes.get('library-items')).find(n=>n.className==='library-folder-toggle');
 const open=()=>folder.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});open();assert.equal(h.nodes.get('library-context-new-subfolder').hidden,false);await h.nodes.get('library-context-new-subfolder').onclick();assert.equal(h.run('libraryRuntime.folderDraft.parentId'),'f_class');
 open();await h.nodes.get('library-context-rename').onclick();assert.equal(h.run('libraryRuntime.folderDraft.id'),'f_class');open();await h.nodes.get('library-context-move').onclick();assert.equal(h.run('libraryRuntime.moveTarget.id'),'f_class');
});

test('folder edge drops reorder siblings, center drops still nest, and cross-parent edges reject',async()=>{
 for(const y of [102,119]){
  const h=dragFixture();h.run("state.library.snapshot.folders.push({id:'f_tj',parentId:null,name:'TJ IP4/9'});renderLibrary()");const source=descendants(h.nodes.get('library-items')).find(n=>n.title==='TJ IP4/9'),target=descendants(h.nodes.get('library-items')).find(n=>n.className?.includes('library-folder-row'));
  target.closest=selector=>['[data-library-drop]','.library-folder-row'].includes(selector)?target:null;target.getBoundingClientRect=()=>({top:100,bottom:138,height:38});startDrag(source);h.c.document.elementFromPoint=()=>target;source.onpointermove(pointer(20,y));await source.onpointerup(pointer(20,y));
  if(y===102){assert.equal(h.run("libraryTreeRows().folders[0].folder.id"),'f_tj');assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_tj').parentId"),null);}else assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_tj').parentId"),'f_class');
 }
 const h=dragFixture();h.run("state.library.snapshot.folders.push({id:'f_tj',parentId:null,name:'TJ'});libraryRuntime.expandedFolderIds.add('f_class');renderLibrary()");const source=descendants(h.nodes.get('library-items')).find(n=>n.title==='Unit 4'),target=descendants(h.nodes.get('library-items')).find(n=>n.className?.includes('library-folder-row') && n.children.some(child=>child.title==='TJ'));target.closest=selector=>['[data-library-drop]','.library-folder-row'].includes(selector)?target:null;target.getBoundingClientRect=()=>({top:100,bottom:138,height:38});startDrag(source);h.c.document.elementFromPoint=()=>target;source.onpointermove(pointer(20,102));await source.onpointerup(pointer(20,102));assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_unit').parentId"),'f_class');
});
test('folder color context targets its folder, persists, resets, and rejects a changed account',async()=>{
 const h=dragFixture();h.run("libraryRuntime.folderId='f_unit';renderLibrary()");const folder=descendants(h.nodes.get('library-items')).find(n=>n.title==='IP5/9 English');const open=()=>folder.oncontextmenu({clientX:20,clientY:30,preventDefault(){}});
 open();assert.equal(h.nodes.get('library-context-color').hidden,false);await h.nodes.get('library-context-color').onclick();assert.equal(h.run('libraryRuntime.colorDraft.id'),'f_class');h.nodes.get('library-color-value').value='#aa33ff';await h.nodes.get('library-color-form').onsubmit({preventDefault(){}});assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_class').color"),'#aa33ff');
 open();await h.nodes.get('library-context-color').onclick();await h.nodes.get('library-color-reset').onclick();assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_class').color"),undefined);
 open();await h.nodes.get('library-context-color').onclick();h.run("ai.token='other'");h.nodes.get('library-color-value').value='#000000';await h.nodes.get('library-color-form').onsubmit({preventDefault(){}});assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_class').color"),undefined);
});

test('cross-parent center drops still nest while busy drags cannot reorder',async()=>{
 const h=dragFixture();h.run("state.library.snapshot.folders.push({id:'f_tj',parentId:null,name:'TJ'});libraryRuntime.expandedFolderIds.add('f_class');renderLibrary()");const source=descendants(h.nodes.get('library-items')).find(n=>n.title==='Unit 4'),target=descendants(h.nodes.get('library-items')).find(n=>n.className?.includes('library-folder-row') && n.children.some(child=>child.title==='TJ'));target.closest=selector=>['[data-library-drop]','.library-folder-row'].includes(selector)?target:null;target.getBoundingClientRect=()=>({top:100,bottom:138,height:38});startDrag(source);h.c.document.elementFromPoint=()=>target;source.onpointermove(pointer(20,119));await source.onpointerup(pointer(20,119));assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_unit').parentId"),'f_tj');
 startDrag(source);h.run('libraryRuntime.busy=1');assert.equal(h.run('libraryReorderAt(20,102,libraryRuntime.drag)'),null);assert.equal(h.run("libraryDropAllowed('f_tj',libraryRuntime.drag)"),false);
});
test('invalid folder color surfaces validation without writing to the service',async()=>{
 const h=harness();teacher(h);h.run("state.library.revision=0;openLibraryFolderColor('f_class');service=()=>{throw Error('Unexpected service write')}");await h.run("saveLibraryFolderColor('#fff')");assert.match(h.nodes.get('library-color-error').textContent,/valid folder color/i);assert.equal(h.run("state.library.snapshot.folders.find(f=>f.id==='f_class').color"),undefined);
});

test('set drag reorders canonical IDs within a folder, persists projection and supports keyboard ordering',async()=>{
 const h=dragFixture();h.run("state.lists[0].packId='server-a';delete state.library.snapshot.placements.a;state.library.snapshot.placements['server-a']='f_unit';state.library.snapshot.placements.b='f_unit';libraryRuntime.expandedFolderIds.add('f_class');libraryRuntime.expandedFolderIds.add('f_unit');renderLibrary()");
 const all=descendants(h.nodes.get('library-items')),sourceRow=all.find(n=>n.attributes?.['data-library-set-id']==='b'),target=all.find(n=>n.attributes?.['data-library-set-id']==='server-a'),source=sourceRow.children.find(n=>n.className==='library-item-name ghost');target.closest=selector=>['[data-library-drop]','.library-tree-set'].includes(selector)?target:null;target.getBoundingClientRect=()=>({top:100,bottom:138,height:38});startDrag(source);h.c.document.elementFromPoint=()=>target;source.onpointermove(pointer(20,102));await source.onpointerup(pointer(20,102));assert.equal(h.run("state.library.snapshot.setOrder.join(',')"),'b,server-a');assert.equal(h.run("libraryOrderedSets('f_unit').map(l=>l.id).join(',')"),'b,a');assert.equal(h.run("state.library.snapshot.placements.b"),'f_unit');
 await h.run("shiftLibrarySet('b',1)");assert.equal(h.run("libraryOrderedSets('f_unit').map(l=>l.id).join(',')"),'a,b');h.run("libraryRuntime.view='all'");assert.equal(h.run("libraryTreeRows().lists.map(l=>l.id).join(',')"),'a,b');
});

test('session restoration can propagate library authorization failures without changing normal reload behavior',async()=>{
 const h=harness();h.run("entryPage='teacher';ai={role:'teacher',token:'issued',root:'https://wordlab.test'}");h.c.service=async()=>{throw Object.assign(Error('Revoked'),{status:401})};assert.equal(await h.run('loadTeacherLibrary()'),null);await assert.rejects(h.run('loadTeacherLibrary({rejectAuth:true})'),error=>error.status===401);
});
