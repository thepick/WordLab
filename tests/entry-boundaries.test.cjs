const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
test('normal build separates practice from authoring and preserves offline tools',()=>{
 const html=file=>fs.readFileSync(file,'utf8');
 const offline=html('WordLab v0.2.0.html');
 for(const id of ['create-list-dialog','terms-import-panel','practice-screen','learning-screen','library-browser','set-export-dialog']){
  assert.ok(offline.includes('id="'+id+'"'),id);
 }
 const student=html('practice/index.html'),teacher=html('index.html');
 for(const item of ['id="teacher-secret"','id="teacher-dialog"','id="prepare-share-screen"','id="create-list-dialog"','id="library-browser"','id="terms-import-panel"','/teacher/','initTeacher(','initPicturesUI(','autosaveTeacherSet(','openTermImport(','/admin/dictation','initWordListUpload(']){
  assert.ok(teacher.includes(item),item+' missing from teacher');
  assert.ok(!student.includes(item),item+' present on student');
 }
 for(const item of ['id="shared-start"','id="answer-input"','openSharedReview()','playPublishedRecording('])assert.ok(student.includes(item),item);
});
