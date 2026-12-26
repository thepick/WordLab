const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function harness(stored=null){
 const events={},handle={attributes:{},setAttribute(k,v){this.attributes[k]=v;},setPointerCapture(){},releasePointerCapture(){}},sidebar={getBoundingClientRect:()=>({width:Number(styles['--library-width']?.replace('px','')||280),left:0})},styles={},storage=new Map(stored===null?[]:[['wordlab.library-width',String(stored)]]);
 const c=vm.createContext({entryPage:'teacher',document:{documentElement:{clientWidth:1440,style:{setProperty:(k,v)=>styles[k]=v}},body:{classList:{toggle(){}}}},$:id=>id==='library-resizer'?handle:sidebar,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},addEventListener:(k,v)=>events[k]=v});
 vm.runInContext((fs.readFileSync('src/library-state.js','utf8')+'\n'+fs.readFileSync('src/library-ui.js','utf8')),c);vm.runInContext('initLibraryResize()',c);
 return {c,handle,styles,storage,events,key(key){let prevented=false;handle.onkeydown({key,preventDefault(){prevented=true;}});return prevented;}};
}
test('sidebar resizing supports keys, bounds, persistence and responsive restoration',()=>{
 const h=harness();assert.equal(h.styles['--library-width'],'280px');assert.equal(h.key('ArrowRight'),true);assert.equal(h.styles['--library-width'],'300px');assert.equal(h.key('Tab'),false);
 h.key('End');assert.equal(h.styles['--library-width'],'560px');assert.equal(h.storage.get('wordlab.library-width'),'560');
 h.c.document.documentElement.clientWidth=1000;h.events.resize();assert.equal(h.styles['--library-width'],'520px');assert.equal(h.handle.attributes['aria-valuemax'],'520');assert.equal(h.storage.get('wordlab.library-width'),'560');
 h.c.document.documentElement.clientWidth=1440;h.events.resize();assert.equal(h.styles['--library-width'],'560px');h.key('Home');assert.equal(h.styles['--library-width'],'220px');
});
test('sidebar drag tracks movement and ends on cancellation; invalid stored widths fall back',()=>{
 const h=harness('broken');h.handle.onpointerdown({button:0,pointerId:1,clientX:280,preventDefault(){}});h.handle.onpointermove({pointerId:1,clientX:400});assert.equal(h.styles['--library-width'],'400px');h.handle.onpointercancel({pointerId:1});h.handle.onpointermove({pointerId:1,clientX:500});assert.equal(h.styles['--library-width'],'400px');
});
