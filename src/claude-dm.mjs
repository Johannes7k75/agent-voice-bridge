// Lets Claude read direct messages to its bot and answer the sender with a status.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseArgs,parseEnv} from 'node:util';
import {dmConfig,discordApi,DmState,DirectMessages} from './direct-messages.mjs';
import {transcribe} from './voice-message.mjs';

const POLL_MS=20000,USAGE=`Aufruf: node src/claude-dm.mjs BEFEHL
  check                          neue Direktnachrichten ausgeben, eine JSON-Zeile je Nachricht
  wait [--timeout MINUTEN]       warten, bis eine neue Nachricht da ist (Standard: 60)
  status ID started [TEXT]       dem Absender „Ich arbeite jetzt dran.“ antworten
  status ID update TEXT          Zwischenstand oder Rückfrage senden
  status ID done [TEXT]          „Fertig.“ antworten
  status ID failed [TEXT]        „Hat nicht geklappt.“ antworten`;
const file=name=>fileURLToPath(new URL(`../${name}`,import.meta.url));
const print=message=>new Promise((done,fail)=>process.stdout.write(`${JSON.stringify(message)}\n`,e=>e?fail(e):done()));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function wait(dm,minutes){
  const deadline=Date.now()+minutes*60000;let problem=null,printed=0;
  for(;;){
    try{await dm.check(async m=>{await print(m);printed++;});problem=null;}
    catch(e){if(!e.temporary)throw e;problem=e;} // Short outages must not end the wait.
    if(printed)return;
    if(Date.now()+POLL_MS>deadline)break;
    await sleep(POLL_MS);
  }
  if(problem)throw problem;
  console.error('Keine neuen Direktnachrichten.');
}

try{
  const {values,positionals:[command,...rest]}=parseArgs({allowPositionals:true,options:{timeout:{type:'string',default:'60'},help:{type:'boolean',short:'h'}}});
  const minutes=Number(values.timeout);
  const valid=command==='status'?rest.length>=2:['check','wait'].includes(command)&&!rest.length;
  if(values.help)console.log(USAGE);
  else if(!valid){console.error(USAGE);process.exitCode=2;}
  else if(!(minutes>0&&minutes<=1440))throw Error('--timeout muss zwischen 0 und 1440 Minuten liegen.');
  else{
    const cfg=dmConfig(parseEnv(readFileSync(file('.env.claude'),'utf8')));
    const dm=new DirectMessages({cfg,call:discordApi(cfg.token),state:new DmState(file('.dm-state.json')),transcribe});
    if(command==='check'){if(!await dm.check(print))console.error('Keine neuen Direktnachrichten.');}
    else if(command==='wait')await wait(dm,minutes);
    else{const sent=await dm.status(rest[0],rest[1],rest.slice(2).join(' '));console.log(`An ${sent.to} gesendet: ${sent.content}`);}
  }
}catch(e){console.error('Direktnachrichten:',e.message);process.exitCode=1;}
