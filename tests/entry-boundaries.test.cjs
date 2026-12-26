const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const child=require('node:child_process');
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'wordlab-entry-'));
test('trial builds a student player without authoring or generation controls', t=>{
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 child.execFileSync(process.execPath,['scripts/build.cjs','--spelling-trial',dir]);
 const html=file=>fs.readFileSync(path.join(dir,file),'utf8');
 const student=html('practice/index.html'),teacher=html('index.html');
 for(const item of ['id="teacher-secret"','id="teacher-dialog"','id="prepare-share-screen"','id="create-list-dialog"','id="library-browser"','id="terms-import-panel"','/teacher/','initTeacher(','initPicturesUI(','autosaveTeacherSet(','openTermImport(','/admin/dictation','initWordListUpload(']){
  assert.ok(teacher.includes(item),item+' missing from teacher');
  assert.ok(!student.includes(item),item+' present on student');
 }
 for(const item of ['id="shared-start"','id="answer-input"','openSharedReview()','playPublishedRecording('])assert.ok(student.includes(item),item);
});
