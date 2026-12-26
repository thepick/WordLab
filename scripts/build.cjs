const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const {templates,identify}=require('./entries.cjs');
const pages=templates(read,fs.readFileSync(path.join(root,'favicon.ico')).toString('base64'));
const buildId=identify(pages);
const outputs=Object.fromEntries(Object.entries(pages).map(([file,html])=>[file,html.replaceAll('@@BUILD_ID@@',buildId)]));
outputs['release.json'] = JSON.stringify({buildId,assets:Object.fromEntries(Object.entries(outputs).map(([file,content])=>
 [file,createHash('sha256').update(content).digest('hex')]))},null,2)+'\n';
for (const [file, contents] of Object.entries(outputs)) {
  const target = path.join(root, file);
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(target) || read(file) !== contents) throw Error(file + ' needs to be rebuilt');
  } else {
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, contents);
  }
}
if (process.argv.includes('--stage')) {
  const stage = path.join(root, 'worker', '.wrangler', 'site');
  const assets = [...Object.keys(outputs), 'site.webmanifest', 'favicon.ico',
    ...fs.readdirSync(root).filter(file => /^(?:favicon-|apple-touch-icon|android-chrome-).*\.png$/.test(file))];
  for (const file of assets) {
    const target = path.join(stage, file);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(path.join(root, file), target);
  }
  const stagedAudio = path.join(stage, 'demo-audio');
  fs.rmSync(stagedAudio, {recursive: true, force: true});
  fs.cpSync(path.join(root, 'demo-audio'), stagedAudio, {recursive: true});
}
