const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture(){
 const storage=new Map(),nodes=new Map(),calls=[],root='http://127.0.0.1:8765';const c=vm.createContext({console,URL,URLSearchParams,Date,GenerationSettings:require('../src/generation-settings.js'),entryPage:'teacher',location:{hostname:'127.0.0.1',origin:root,hash:'',search:''},KEY:'signed-out',state:{lists:[]},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},$:id=>{if(!nodes.has(id))nodes.set(id,{checked:true,hidden:false,disabled:false,textContent:'',value:''});return nodes.get(id);},document:{body:{dataset:{entry:'teacher'}}},calls,status:message=>calls.push(message)});vm.runInContext(fs.readFileSync('src/service-client.js','utf8'),c);for(const dep of ['set-workspace','set-storage','private-storage','sharing','generation'])vm.runInContext(fs.readFileSync('src/'+dep+'.js','utf8'),c);
 vm.runInContext(fs.readFileSync('src/teacher.js','utf8'),c);vm.runInContext("resetTeacherWorkspace=()=>calls.push('reset');loadTeacherWorkspace=async()=>{calls.push('private:'+ai.teacher.id);state={lists:[],teacherId:ai.teacher.id}};restoreTeacherSets=async()=>calls.push('sets');loadTeacherPreferences=async()=>calls.push('prefs');loadTeacherLibrary=async()=>calls.push('library');restoreTeacherGeneration=async()=>{};renderTeacherProfile=p=>{ai.teacher=p.teacher;calls.push('profile')};refreshTeacher=()=>{};showTeacherEntry=()=>{}",c);
 c.service=async(path,options)=>{calls.push(path);return {teacher:{id:'teacher-a',name:'Teacher'},config:{}};};
 return{c,storage,nodes,calls,root,run:code=>vm.runInContext(code,c),record(){return{v:1,root,token:'issued-session',expiresAt:Date.now()+7200000};},seed(value){storage.set('wordlab.teacher-session.v1',JSON.stringify(value));}};
}
test('remembering stores only the issued expiring session and supports opt-out',()=>{
 const h=fixture();h.c.response={token:'issued-session',expiresAt:Date.now()+7200000};assert.equal(h.run("rememberTeacherSession(response,'http://127.0.0.1:8765')"),true);const record=JSON.parse(h.storage.get('wordlab.teacher-session.v1'));assert.deepEqual(Object.keys(record).sort(),['expiresAt','root','token','v']);h.nodes.get('teacher-remember').checked=false;h.run("rememberTeacherSession(response,'http://127.0.0.1:8765')");assert.equal(h.storage.size,0);
});
test('restoration validates fresh identity before loading its private cache',async()=>{
 const h=fixture();h.seed(h.record());assert.equal(await h.run('restoreTeacherSession()'),true);assert.equal(h.run('ai.teacher.id'),'teacher-a');assert.equal(h.run('state.teacherId'),'teacher-a');assert(h.calls.indexOf('/teacher/profile')<h.calls.indexOf('private:teacher-a'));assert.equal(h.run('ai.role'),'teacher');assert.equal(JSON.stringify(h.c.state).includes('issued-session'),false);
});
test('expired, foreign-origin and malformed saved sessions are discarded without a request',async()=>{
 for(const change of [r=>({...r,expiresAt:0}),r=>({...r,root:'https://evil.test'}),r=>({...r,v:2}),r=>({...r,token:'bad\nheader'})]){const h=fixture();h.seed(change(h.record()));assert.equal(await h.run('restoreTeacherSession()'),false);assert.equal(h.calls.includes('/teacher/profile'),false);assert.equal(h.storage.size,0);}
});
test('auth failures clear remembered access; temporary failures retain it without loading cached data',async()=>{
 for(const code of [401,403,500,0]){const h=fixture();h.seed(h.record());h.c.service=async()=>{throw Object.assign(Error('Unavailable'),{status:code});};assert.equal(await h.run('restoreTeacherSession()'),false);assert.equal(h.storage.size,code===401||code===403?0:1);assert.equal(h.calls.some(v=>v.startsWith('private:')),false);assert.equal(h.run('ai.token'),'');}
});
test('sign-out during verification prevents a late reply from restoring access',async()=>{
 const h=fixture();h.seed(h.record());let resolve;h.c.service=()=>new Promise(r=>resolve=r);const task=h.run('restoreTeacherSession()');h.run('++teacherLoginRequest;forgetTeacherSession()');resolve({teacher:{id:'teacher-a'},config:{}});assert.equal(await task,false);assert.equal(h.storage.size,0);assert.equal(h.run('ai.token'),'');assert.equal(h.calls.some(v=>v.startsWith('private:')),false);
});

test('storage failures do not claim the session was remembered',()=>{const h=fixture();h.c.localStorage.setItem=()=>{throw Error('Blocked')};h.c.response={token:'issued-session',expiresAt:Date.now()+7200000};assert.equal(h.run("rememberTeacherSession(response,'http://127.0.0.1:8765')"),false);});

test('authorization failures at every verified restoration phase invalidate remembered access',async()=>{
 for(const phase of ['restoreTeacherSets','loadTeacherPreferences','loadTeacherLibrary','restoreTeacherGeneration'])for(const status of [401,403]){const h=fixture();h.seed(h.record());h.run("$('teacher-logout').click=()=>{++teacherLoginRequest;ai.token='';ai.role='offline'}");h.c.authStatus=status;h.run(phase+"=async()=>{throw Object.assign(Error('Revoked'),{status:authStatus})}");assert.equal(await h.run('restoreTeacherSession()'),false,phase);assert.equal(h.storage.size,0,phase);assert.equal(h.run('ai.token'),'',phase);}
});
