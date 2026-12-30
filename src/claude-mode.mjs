// Explicit, one-shot Claude Desktop mode. No audio changes in --probe.
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {config} from './config.mjs';
import {readGraph,applyRoute,restoreRoute} from './call-route.mjs';
import {claudeNodes,selectClaudeCall,planClaudeRoute,validateClaudeRoute,CLAUDE_OUT,CLAUDE_IN} from './claude-route.mjs';
const exec=promisify(execFile),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const say=s=>console.log(s);
let child,plan,stopping=false,finished=false,ready=false;
const modules=[];
function stop(){stopping=true;child?.kill('SIGTERM');}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
async function assertIdle(){
 const result=await exec('pgrep',['-f','(^|/)node (--env-file=[.]env([.]claude)? )?src/(discord-mode|claude-mode|bridge)[.]mjs$']).catch(()=>null);
 if(result?.stdout.trim().split(/\s+/).some(pid=>Number(pid)!==process.pid))throw Error('Eine andere Bridge oder ein anderer Discord-Modus läuft bereits.');
}
async function makeSinks(){
 const defaults=await Promise.all(['get-default-sink','get-default-source'].map(x=>exec('pactl',[x])));
 const graph=await readGraph();for(const n of graph){if([CLAUDE_OUT,CLAUDE_IN].includes(n.info?.props?.['node.name']))throw Error('Claude-Audiogeräte existieren bereits. Kein automatischer Eingriff.');}
 for(const [name,label] of [[CLAUDE_OUT,'Claude_Output'],[CLAUDE_IN,'Claude_Microphone']]){
  const r=await exec('pactl',['load-module','module-null-sink',`sink_name=${name}`,`sink_properties=device.description=${label}`]);
  const id=r.stdout.trim();if(!/^\d+$/.test(id))throw Error('Audiogerät konnte nicht eindeutig erstellt werden.');modules.push(id);
 }
 const now=await Promise.all(['get-default-sink','get-default-source'].map(x=>exec('pactl',[x])));
 if(now.some((r,i)=>r.stdout.trim()!==defaults[i].stdout.trim()))throw Error('Standard-Audiogerät wurde geändert; Abbruch und Rückbau der neu erstellten Geräte.');
}
try{
 if(process.platform!=='linux')throw Error('Claude-Modus ist für Claude Desktop unter Linux.');
 if(process.argv.includes('--probe')){
  const graph=await readGraph();const ns=claudeNodes(graph);
  say(`Claude Desktop Audiostreams: ${ns.length}`);
  for(const n of ns){const p=n.info.props;say(`${p['media.class']} | ${p['media.name']||'–'} | ${n.info.state}`);}
  say(selectClaudeCall(graph)?'Eindeutiger aktiver Claude-Sprachpfad erkannt.':'Noch kein eindeutiger Sprachpfad. Starte bewusst einen Claude-Sprachanruf; ggf. Claude kurz antworten lassen.');
 }else{
  const env=parseEnv(readFileSync('.env.claude','utf8'));
  if(process.env.CLAUDE_CALL_CONSENT==='yes')env.CONSENT_CONFIRMED='yes';
  if(env.CONSENT_CONFIRMED!=='yes')throw Error('Alle Teilnehmer müssen der Weiterleitung an Claude ausdrücklich zustimmen; danach CONSENT_CONFIRMED=yes setzen.');
  const cfg=config(env);if(cfg.backend!=='pipewire'||cfg.input!==`${CLAUDE_OUT}.monitor`||cfg.output!==CLAUDE_IN)throw Error('Claude-Modus verlangt die separaten Claude-Geräte.');
  await assertIdle();
  say('Claude-Modus bereit: warte maximal 5 Minuten auf Claude Desktop mit genau einem aktiven Ein- und Ausgang. Strg+C bricht ab.');
  const deadline=Date.now()+5*60000;let call=null,stable=0,previous=null;
  while(!stopping&&Date.now()<deadline){const c=selectClaudeCall(await readGraph()),key=c&&`${c.outSerial}:${c.inputSerial}`;stable=key&&key===previous?stable+1:0;previous=key;if(stable>=2){call=c;break;}await sleep(500);}
  if(!stopping&&call){
   await assertIdle();await makeSinks();await sleep(200);
   const graph=await readGraph(),current=selectClaudeCall(graph);if(!current||current.outSerial!==call.outSerial||current.inputSerial!==call.inputSerial)throw Error('Claude-Anruf hat sich geändert.');
   plan=planClaudeRoute(graph,call);if(plan.originals.length===0)throw Error('Ursprünglicher Audiopfad fehlt; sicherer Rückbau nicht möglich.');
   await applyRoute(plan);await sleep(300);
   if(!validateClaudeRoute(await readGraph(),call,plan))throw Error('Claude-Audiozuordnung hält nicht. Prüfe nur Claude in OpenXLR und Nativecast, keine globalen Geräte ändern.');
   const childEnv={...process.env,...env};
   child=spawn(process.execPath,['--env-file=.env.claude','src/bridge.mjs'],{env:childEnv,stdio:['ignore','pipe','pipe']});
   let buffer='';child.stdout.on('data',d=>{process.stdout.write(d);buffer=(buffer+d).slice(-3000);if(buffer.includes('Verbunden als '))ready=true;});child.stderr.on('data',d=>process.stderr.write(d));child.on('exit',()=>finished=true);child.on('error',()=>finished=true);
   const startDeadline=Date.now()+35000,end=Date.now()+2*3600000;
   while(!stopping&&!finished&&Date.now()<end){if(!ready&&Date.now()>startDeadline)throw Error('Discord-Bot nicht bereit.');if(!validateClaudeRoute(await readGraph(),call,plan)){say('Claude-Anruf beendet oder Audiopfad verändert. Bot wird getrennt.');break;}await sleep(250);}
  }else say('Kein Claude-Anruf verbunden.');
 }
}catch(e){console.error('Claude-Modus:',e.message);process.exitCode=1;}
finally{if(child&&!finished){child.kill('SIGTERM');for(let i=0;i<20&&!finished;i++)await sleep(100);if(!finished)child.kill('SIGKILL');}if(plan)await restoreRoute(plan).catch(()=>{});for(const id of modules.reverse())await exec('pactl',['unload-module',id]).catch(()=>{});if(!process.argv.includes('--probe'))say('Claude-Modus aus.');}
