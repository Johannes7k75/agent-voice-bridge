import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {config} from './config.mjs';
import {readGraph,selectCall,planRoute,validateRoute,applyRoute,restoreRoute} from './call-route.mjs';
const exec=promisify(execFile),sleep=ms=>new Promise(r=>setTimeout(r,ms));
let child,plan,stopping=false,ready=false,finished=false;
const say=s=>console.log(s);
function stop(){stopping=true;child?.kill('SIGTERM');}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
try{
 const cfg=config();if(process.platform!=='linux'||cfg.backend!=='pipewire')throw Error('Dieser automatische Modus ist zunächst nur für die Linux-ChatGPT-App mit direktem PipeWire implementiert.');
 // Do not create a second instance when a manual or systemd bridge is still running.
 try{await exec('systemctl',['--user','is-active','--quiet','dot-voice-bridge.service']);throw Error('Bitte zuerst die bereits laufende Bridge stoppen: systemctl --user stop dot-voice-bridge');}catch(e){if(e.message?.startsWith('Bitte zuerst'))throw e;}
 const status=await exec('pgrep',['-f','(^|/)node --env-file=[.]env([.]claude)? src/bridge[.]mjs$']).catch(()=>null);if(status?.stdout.trim())throw Error('Eine manuelle Bridge läuft bereits.');
 say('Discord-Modus aktiviert: warte maximal 5 Minuten auf einen eindeutigen ChatGPT-Sprachanruf. Strg+C bricht ab.');
 const deadline=Date.now()+5*60000;let call=null,stable=0,previous=null;
 while(!stopping&&Date.now()<deadline){const candidate=selectCall(await readGraph());const key=candidate&&`${candidate.outSerial}:${candidate.inputSerial}`;if(key&&key===previous)stable++;else stable=0;previous=key;if(stable>=2){call=candidate;break;}await sleep(500);}
 if(stopping||!call){say('Kein Anruf verbunden. Discord-Modus beendet.');process.exitCode=0;}
 else{
  // Validate both actual app streams first. No Discord audio is forwarded until the call is routed.
  plan=planRoute(await readGraph(),call);await applyRoute(plan);await sleep(300);
  if(!validateRoute(await readGraph(),call,plan))throw Error('ChatGPT-Audiozuordnung hält nicht. Öffne OpenXLR und stelle nur ChatGPT auf Not Managed.');
  child=spawn(process.execPath,['--env-file=.env','src/bridge.mjs'],{stdio:['ignore','pipe','pipe']});
  let output='';child.stdout.on('data',d=>{process.stdout.write(d);output=(output+d.toString()).slice(-3000);if(output.includes('Verbunden als '))ready=true;});child.stderr.on('data',d=>process.stderr.write(d));child.on('exit',()=>{finished=true;});child.on('error',()=>{finished=true;});
  const startDeadline=Date.now()+35000;let missing=0;const end=Date.now()+2*3600000;
  while(!stopping&&!finished&&Date.now()<end){
   if(!ready&&Date.now()>startDeadline)throw Error('Discord-Bot nicht bereit.');
   const graph=await readGraph();if(!validateRoute(graph,call,plan)){if(++missing>=2){say('Anruf beendet oder Audiopfad verändert. Bot wird getrennt.');break;}}else missing=0;
   await sleep(500);
  }
 }
}catch(e){console.error('Discord-Modus:',e.message);process.exitCode=1;}
finally{if(child&&!finished){child.kill('SIGTERM');for(let i=0;i<20&&!finished;i++)await sleep(100);if(!finished)child.kill('SIGKILL');}if(plan)await restoreRoute(plan).catch(()=>{});say('Discord-Modus aus.');}
