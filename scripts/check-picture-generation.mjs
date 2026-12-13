// Explicit paid pilot; never run as part of node --test or deployment.
import {generatePicture,PICTURE_MODELS} from '../worker/picture-provider.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
if(!process.argv.includes('--paid') || !process.env.OPENROUTER_API_KEY)throw Error('The paid picture pilot requires --paid and a local OPENROUTER_API_KEY.');
const output=process.env.WORDLAB_CHECK_OUTPUT;if(!output)throw Error('Set WORDLAB_CHECK_OUTPUT to a private pilot output directory.');
await mkdir(output,{recursive:true});
const entries=[
 {word:'microscope',definition:'An instrument that makes very small objects look larger so their details can be seen.',partOfSpeech:'noun',example:'We used a microscope to examine the leaf.',context:'Grade 5 science: observing the structure of plants.',readingLevel:5},
 {word:'cooperation',definition:'Working together toward a shared goal.',partOfSpeech:'noun',example:'The group showed cooperation while building the model.',context:'Grade 6 social studies: working together in a community.',readingLevel:6},
 {word:'equivalent fractions',definition:'Fractions that represent the same amount of equal-sized wholes.',partOfSpeech:'phrase',example:'One half and two fourths are equivalent fractions.',context:'Grade 5 mathematics. Show one half and two fourths of equal-sized wholes.',readingLevel:5},
 {word:'resilience',definition:'The ability to recover and keep trying after difficulty.',partOfSpeech:'noun',example:'',context:'Grade 6 personal and social learning: responding to setbacks.',readingLevel:6}
].filter(entry=>!process.env.WORDLAB_PILOT_WORD || entry.word===process.env.WORDLAB_PILOT_WORD);
const report={models:PICTURE_MODELS,started:new Date().toISOString(),results:[]};
const reportPath=path.join(output,'pilot-'+report.started.replaceAll(':','-')+'.json');
for(const entry of entries){
 const started=Date.now(),usage=[],responses=[];console.log('Testing '+entry.word);
 try{
  const result=await generatePicture({entry,key:process.env.OPENROUTER_API_KEY,feedback:process.env.WORDLAB_PILOT_FEEDBACK || '',fetcher:async(url,init)=>{
   const response=await fetch(url,init);
   if(url.endsWith('/chat/completions')){try{const result=await response.clone().json();responses.push({model:result.model,choices:result.choices});await writeFile(path.join(output,entry.word.replaceAll(' ','-')+'-text-responses.json'),JSON.stringify(responses,null,2));}catch{}}
   return response;
  },onStage:async stage=>console.log(entry.word+': '+stage),onUsage:async receipt=>usage.push(receipt)});
  const {bytes,...details}=result;if(bytes)await writeFile(path.join(output,entry.word.replaceAll(' ','-')+'.'+(result.image.type==='image/png'?'png':'jpg')),bytes);
  report.results.push({word:entry.word,elapsedMs:Date.now()-started,...details,usage});console.log(entry.word+': '+result.status);
 }catch(error){report.results.push({word:entry.word,elapsedMs:Date.now()-started,status:'error',code:error.code || 'unknown',usage});console.log(entry.word+': failed ('+(error.code || 'unknown')+')');}
 await writeFile(path.join(output,'pilot.json'),JSON.stringify(report,null,2));
 await writeFile(reportPath,JSON.stringify(report,null,2));
}
if(report.results.some(r=>r.status!=='candidate'))process.exitCode=1;
