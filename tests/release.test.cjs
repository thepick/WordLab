const test=require('node:test');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');

test('release manifest identifies all current entry pages and their exact generated contents',()=>{
 const release=JSON.parse(fs.readFileSync('release.json','utf8'));
 assert.match(release.buildId,/^[a-f0-9]{12}$/);
 assert.deepEqual(Object.keys(release.assets),['index.html','practice/index.html','WordLab v0.2.0.html']);
 for(const [file,hash] of Object.entries(release.assets)) {
  const html=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  assert.equal(createHash('sha256').update(html).digest('hex'),hash,file);
  assert(html.includes('Build '+release.buildId));
  assert(!/id="(?:pin-entry|pin-overlay|pin-check)"/.test(html));
 }
});

test('shared build ID covers each page before insertion and ignores key order',()=>{
 const {templates,identify}=require('../scripts/entries.cjs');
 const read=file=>fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
 const icon=fs.readFileSync('favicon.ico').toString('base64');
 const base=templates(read,icon);
 assert.equal(identify(base),JSON.parse(read('release.json')).buildId);
 assert.equal(identify(base),identify(Object.fromEntries(Object.entries(base).reverse())));
 for(const kind of ['teacher','student','offline']){
  const changed=templates(file=>read(file)+(file==='src/'+kind+'-entry.js'?'\n// change':''),icon);
  assert.notEqual(identify(changed),identify(base));
  assert.equal(Object.keys(changed).filter(k=>base[k]!==changed[k]).length,1);
 }
});
