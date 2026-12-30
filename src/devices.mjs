import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function pulseList(kind){const {stdout}=await exec('pactl',['-f','json','list',kind],{timeout:2000,maxBuffer:4*1024*1024});return JSON.parse(stdout);}
async function pulseRoute(proc,kind,device){
 const incoming=kind==='source-outputs',field=incoming?'source':'sink';
 const [streams,devices]=await Promise.all([pulseList(kind),pulseList(incoming?'sources':'sinks')]);
 const stream=streams.find(x=>String(x.properties?.['application.process.id'])===String(proc.pid));
 const target=devices.find(x=>x.name===device);
 if(!target)throw new Error('Zielgerät fehlt: '+device);
 if(!stream)return null;
 return {id:stream.index,correct:String(stream[field])===String(target.index),move:incoming?'move-source-output':'move-sink-input'};
}
import {fileURLToPath} from 'node:url';
async function nativeRoutes(inputName,outputName,captureSink,playbackSink){
  const {stdout}=await exec('pw-dump',[],{timeout:2000,maxBuffer:16*1024*1024});
  const graph=JSON.parse(stdout);const nodes=new Map(graph.filter(x=>x.type?.endsWith(':Node')).map(x=>[x.id,x.info?.props?.['node.name']]));
  const inputLinks=[],outputLinks=[];
  for(const x of graph){if(!x.type?.endsWith(':Link'))continue;const a=nodes.get(x.info?.['output-node-id']),b=nodes.get(x.info?.['input-node-id']);if(b===inputName)inputLinks.push(a);if(a===outputName)outputLinks.push(b);}
  // pavucontrol's read-only level meter is permitted, additional capture/mixer/physical routes are not.
  return inputLinks.length>=2&&inputLinks.every(n=>n===captureSink)&&outputLinks.filter(n=>n===playbackSink).length>=2&&outputLinks.every(n=>n===playbackSink||n==='PulseAudio Volume Control');
}
// Nativecast identifies Discord audio by app/node identity. Give the bridge's
// own Discord playback a stable, truthful label so it is excluded by default.
export const NATIVE_PLAYBACK_APP='Discord Dot Voice Bridge';
export function nativeStreamProperties(name,extra={}){
  return JSON.stringify({'node.name':name,'node.dont-reconnect':true,'node.dont-move':true,...extra});
}
const helper=fileURLToPath(new URL('../scripts/audio_windows.py',import.meta.url));
export function devices(cfg,onFailure){
  const procs=[];let closing=false,guard,guardBusy=false;
  function proc(command,args,stdio){const p=spawn(command,args,{stdio,windowsHide:true});procs.push(p);p.on('error',()=>{if(!closing)onFailure(`Audioprozess konnte nicht gestartet werden: ${command}`);});p.on('exit',(code)=>{if(!closing)onFailure(`Audioprozess beendet (${code ?? 'Signal'}): ${command}`);});p.stderr?.on('data',d=>process.stderr.write(`[Audio] ${d}`));return p;}
  let input,output;
  if(cfg.backend==='pulse'){
    const common=['--raw','--rate=48000','--channels=2','--format=s16le','--latency-msec=40'];
    input=proc('parec',[...common,'--client-name=DotVoiceBridge','--stream-name=DotVoiceBridge-Capture','--property=application.name=DotVoiceBridgeCapture',`--device=${cfg.input}`],['ignore','pipe','pipe']);
    output=proc('pacat',['--playback',...common,'--client-name=DotVoiceBridge','--stream-name=DotVoiceBridge-Playback','--property=application.name=DotVoiceBridgePlayback',`--device=${cfg.output}`],['pipe','ignore','pipe']);
  }else if(cfg.backend==='pipewire'){
    const common=['--raw','--rate=48000','--channels=2','--format=s16','--latency=40ms'];
    const target=cfg.input.replace(/\.monitor$/,'');
    input=proc('pw-cat',[...common,'--record','--target',target,'--properties',nativeStreamProperties('dot_voice_bridge_capture',{'stream.capture.sink':true}),'-'],['ignore','pipe','pipe']);
    output=proc('pw-cat',[...common,'--playback','--target',cfg.output,'--properties',nativeStreamProperties('dot_voice_bridge_playback',{'application.name':NATIVE_PLAYBACK_APP,'node.description':NATIVE_PLAYBACK_APP}),'-'],['pipe','ignore','pipe']);
  }else{
    input=proc(cfg.python,[helper,'capture',cfg.input],['ignore','pipe','pipe']);
    output=proc(cfg.python,[helper,'playback',cfg.output],['pipe','ignore','pipe']);
  }
  output.stdin.on('error',()=>{if(!closing)onFailure('Audiowiedergabe unterbrochen.');});
  const routes=()=>Promise.all([pulseRoute(input,'source-outputs',cfg.input),pulseRoute(output,'sink-inputs',cfg.output)]);
  const ready=cfg.backend==='pipewire'?(async()=>{
    let stable=0;
    const check=()=>nativeRoutes('dot_voice_bridge_capture','dot_voice_bridge_playback',cfg.input.replace(/\.monitor$/,''),cfg.output);
    for(let i=0;i<30&&!closing;i++){
      if(await check()){if(++stable>=3){console.log('Audio-Routing verifiziert: direkte PipeWire-Links korrekt.');guard=setInterval(async()=>{if(closing||guardBusy)return;guardBusy=true;try{if(!await check())onFailure('PipeWire-Routing umgeleitet oder zusätzlich abgegriffen; Bridge gestoppt.');}catch{onFailure('PipeWire-Routing nicht überprüfbar; Bridge gestoppt.');}finally{guardBusy=false;}},250);return;}}else stable=0;
      await sleep(250);
    }
    throw new Error('Direkte PipeWire-Verbindung nicht sicher bestätigt.');
  })():cfg.backend!=='pulse'?Promise.resolve():(async()=>{
    // Do not forward audio until both actual PipeWire stream targets are verified.
    let stable=0;
    for(let i=0;i<30&&!closing;i++){
      const checks=await routes();
      if(checks.every(r=>r?.correct)){stable++;if(stable>=3){
        console.log('Audio-Routing verifiziert: beide virtuellen Geräte korrekt.');
        guard=setInterval(async()=>{if(closing||guardBusy)return;guardBusy=true;try{const current=await routes();if(!current.every(r=>r?.correct))onFailure('Audio-Routing wurde umgeleitet; Bridge zur Sicherheit gestoppt.');}catch{onFailure('Audio-Routing nicht mehr überprüfbar; Bridge gestoppt.');}finally{guardBusy=false;}},250);
        return;
      }}else{
        stable=0;
        for(let n=0;n<checks.length;n++){const r=checks[n];if(r&&!r.correct)await exec('pactl',[r.move,String(r.id),n===0?cfg.input:cfg.output],{timeout:2000});}
      }
      await sleep(250);
    }
    throw new Error('Virtuelle Audio-Zuordnung konnte nicht sicher bestätigt werden.');
  })();
  return {capture:input.stdout,playback:output.stdin,ready,close(){closing=true;clearInterval(guard);for(const p of procs){p.stdin?.destroy();p.kill();}}};
}
