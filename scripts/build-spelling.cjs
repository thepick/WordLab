// Stage A only. Strip explicitly marked authoring sections from the player.
const fs = require('node:fs');
const path = require('node:path');
module.exports = function buildSpelling({root,read,dir,teacher,sources}) {
 const target=path.resolve(dir);
 if (target===root || !path.relative(root,target).startsWith('..')) throw Error('Choose an output directory outside WordLab.');
 const shared=['media-model','spelling','vocabulary','media','practice-order','learning',
  'generation-settings','library','library-ui','state','set-storage','dictation','coach','dictation-ui',
  'service-client','set-transfer','shared-review'];
 const player=file=>read(file).replace(/^\/\/ @author\n[\s\S]*?^\/\/ @end$/gm,'')
  .replace(/<!-- @author -->[\s\S]*?<!-- @end -->/g,'');
 const code=player('src/app.js')
  .replace('// BUILD:MODULES',()=>shared.map(name=>player('src/'+name+'.js')).join('\n')+
   "\nconst ai={root:ONLINE_CONFIG,role:'',token:''},restoringTeacherSets=false;\n"+
   "const service=createServiceClient({root:ONLINE_CONFIG,getToken:()=>'',fetch});")
  .replace('// BUILD:STARTUP\nrenderSetup();warning();openSharedReview();',()=>read('src/student-entry.js'));
 if(code.includes('BUILD:STARTUP')||code.includes('// @author'))throw Error('Incomplete student build');
 new Function(code);
 const html=player('src/page.html').replace('<!-- BUILD:STYLE -->',()=>read('src/styles.css'))
  .replace('<!-- BUILD:SCRIPT -->',()=>code).replace('@@BUILD_ID@@','local-stage-a')
  .replace('@@BRAND_ICON@@',()=>fs.readFileSync(path.join(root,'favicon.ico')).toString('base64'))
  .replace('<body>','<body data-entry="student">')
  .replace(/(<link rel="(?:icon|apple-touch-icon|manifest)"[^\n]*?href=")/g,'$1../');
 fs.mkdirSync(path.join(target,'practice'),{recursive:true});
 fs.writeFileSync(path.join(target,'index.html'),teacher);
 fs.writeFileSync(path.join(target,'practice/index.html'),html);
 fs.writeFileSync(path.join(target,'entries.json'),JSON.stringify({teacher:[...sources,'teacher-entry'],student:[...shared,'student-entry'],base:['app','page.html','styles.css']},null,2));
 for(const name of ['favicon.ico','site.webmanifest'])fs.copyFileSync(path.join(root,name),path.join(target,name));
};
