// Turns an audio attachment into text on this computer. The audio is deleted afterwards.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const exec=promisify(execFile),MAX_BYTES=25e6,HOSTS=['cdn.discordapp.com','media.discordapp.net'];

// quiet-run keeps the work away from a running game; without it the program runs normally.
async function run(program,args,timeout){
  const options={timeout,maxBuffer:4*1024*1024};
  try{return await exec('quiet-run',[program,...args],options);}
  catch(e){if(e.code!=='ENOENT')throw e;}
  return exec(program,args,options);
}

export async function transcribe(file,{fetch=globalThis.fetch,runProgram=run}={}){
  const url=new URL(file.url);
  if(url.protocol!=='https:'||!HOSTS.includes(url.hostname))throw Error('Die Audiodatei liegt nicht bei Discord.');
  if(file.size>MAX_BYTES)throw Error('Die Audiodatei ist größer als 25 MB.');
  const dir=await mkdtemp(join(tmpdir(),'dot-voice-bridge-dm-'));
  try{
    const input=join(dir,'input'),wav=join(dir,'input.wav');
    const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000)}).catch(()=>null);
    if(!response?.ok)throw Error('Die Audiodatei konnte nicht geladen werden.');
    await writeFile(input,Buffer.from(await response.arrayBuffer()));
    await runProgram('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','file','-i',input,'-vn','-ar','16000','-ac','1',wav],60000)
      .catch(()=>{throw Error('ffmpeg konnte die Audiodatei nicht umwandeln.');});
    const {stdout}=await runProgram('handy',['--transcribe-file',wav,'--json'],180000)
      .catch(()=>{throw Error('handy konnte die Audiodatei nicht in Text umwandeln.');});
    let text;try{text=JSON.parse(stdout).text;}catch{}
    if(typeof text!=='string')throw Error('handy hat keinen Text geliefert.');
    return text.trim();
  }finally{await rm(dir,{recursive:true,force:true});}
}
