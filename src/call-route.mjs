import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
export async function readGraph(){const r=await exec('pw-dump',[],{timeout:3000,maxBuffer:16*1024*1024});return JSON.parse(r.stdout);}
const props=x=>x?.info?.props||{};
const ofType=(data,t)=>data.filter(x=>x.type?.endsWith(`:${t}`));
export function selectCall(data){
 const nodes=ofType(data,'Node');
 const outs=nodes.filter(n=>props(n)['application.process.binary']==='ChatGPT'&&props(n)['media.name']==='pipetron Playback'&&props(n)['media.class']==='Stream/Output/Audio'&&n.info?.state==='running');
 const ins=nodes.filter(n=>props(n)['application.process.binary']==='ChatGPT'&&props(n)['application.name']==='Chromium input'&&props(n)['media.name']==='RecordStream'&&props(n)['media.class']==='Stream/Input/Audio'&&n.info?.state==='running');
 if(outs.length!==1||ins.length!==1)return null;
 return {out:outs[0].id,input:ins[0].id,outSerial:props(outs[0])['object.serial'],inputSerial:props(ins[0])['object.serial']};
}
function one(list,description){if(list.length!==1)throw Error('Nicht eindeutig: '+description);return list[0];}
export function planRoute(data,call){
 const nodes=ofType(data,'Node'),ports=ofType(data,'Port'),links=ofType(data,'Link');
 const named=name=>one(nodes.filter(n=>props(n)['node.name']===name),name).id;
 const input=named('dot_bridge_in'),output=named('dot_bridge_out');
 const p=(n,dir,ch)=>one(ports.filter(x=>String(props(x)['node.id'])===String(n)&&props(x)['port.direction']===dir&&props(x)['audio.channel']===ch),`${n} ${dir} ${ch}`).id;
 const desired=[];for(const c of ['FL','FR'])desired.push([p(call.out,'out',c),p(output,'in',c)],[p(input,'out',c),p(call.input,'in',c)]);
 const key=x=>x.join(':');const wanted=new Set(desired.map(key));const existing=links.map(x=>[x.info['output-port-id'],x.info['input-port-id']]);const originals=[];
 for(const x of links){const info=x.info, a=info['output-node-id'],b=info['input-node-id'];const pair=[info['output-port-id'],info['input-port-id']];if(wanted.has(key(pair)))continue;
  if(b===call.input){originals.push(pair);continue;}
  if(a===call.out){const target=nodes.find(n=>n.id===b);if(props(target)['node.name']==='PulseAudio Volume Control')continue;
    if(props(target)['media.class']!=='Audio/Sink')throw Error('Zusätzlicher Abgriff des Dot-Ausgangs erkannt. Bildschirm-Audiofreigabe ausschalten.');
    // Capture/mix passthrough with a name other than a normal sink is deliberately not removed.
    if(/nativecast|capture|screen/i.test(String(props(target)['node.name'])))throw Error('Audiofreigabe erkannt. Bitte ausschalten.');
    originals.push(pair);
  }
 }
 const present=new Set(existing.map(key));const portSerials=Object.fromEntries(ports.map(p=>[p.id,props(p)['object.serial']]));return {desired,originals,add:desired.filter(x=>!present.has(key(x))),portSerials};
}
export function validateRoute(data,call,plan){
 const current=selectCall(data);if(!current||current.outSerial!==call.outSerial||current.inputSerial!==call.inputSerial)return false;
 let fresh;try{fresh=planRoute(data,current);}catch{return false;}
 return fresh.add.length===0&&fresh.originals.length===0&&fresh.desired.every(x=>plan.desired.some(y=>y.join(':')===x.join(':')));
}
const command=(pair,remove)=>exec('pw-link',[remove?'-d':'-L',...pair.map(String)],{timeout:3000});
export async function applyRoute(plan){for(const pair of plan.originals)await command(pair,true);for(const pair of plan.add)await command(pair,false);}
export async function restoreRoute(plan){
 const data=await readGraph();const ids=new Map(ofType(data,'Port').map(p=>[p.id,props(p)['object.serial']]));const same=p=>p.every(id=>ids.has(id)&&plan.portSerials[id]!=null&&ids.get(id)===plan.portSerials[id]);const active=new Set(ofType(data,'Link').map(l=>`${l.info['output-port-id']}:${l.info['input-port-id']}`));
 for(const p of plan.add)if(same(p)&&active.has(p.join(':')))try{await command(p,true);}catch{}
 // Never create a link to a removed port (e.g. ended call).
 for(const p of plan.originals)if(same(p)&&!active.has(p.join(':')))try{await command(p,false);}catch{}
}
