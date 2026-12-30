// Claude Desktop only: no browser or generic Chromium stream matching.
const props=x=>x?.info?.props||{};
const ofType=(data,t)=>data.filter(x=>x.type?.endsWith(`:${t}`));
export const CLAUDE_OUT='claude_bridge_out',CLAUDE_IN='claude_bridge_in';
const pairKey=p=>p.join(':');
export function claudeNodes(data){
 const clients=new Map(ofType(data,'Client').map(c=>[c.id,props(c)]));
 return ofType(data,'Node').filter(n=>{
  const p=props(n),client=clients.get(Number(p['client.id']));
  const binary=p['application.process.binary']||client?.['application.process.binary'];
  return binary==='claude-desktop'&&['Stream/Output/Audio','Stream/Input/Audio'].includes(p['media.class']);
 });
}
export function selectClaudeCall(data){
 const ns=claudeNodes(data).filter(n=>n.info?.state==='running');
 const outs=ns.filter(n=>props(n)['media.class']==='Stream/Output/Audio'&&props(n)['media.name']==='Playback');
 const ins=ns.filter(n=>props(n)['media.class']==='Stream/Input/Audio'&&props(n)['media.name']==='RecordStream');
 if(ns.length!==2||outs.length!==1||ins.length!==1)return null;
 const outSerial=props(outs[0])['object.serial'],inputSerial=props(ins[0])['object.serial'];
 if(outSerial==null||inputSerial==null)return null;
 return {out:outs[0].id,input:ins[0].id,outSerial,inputSerial};
}
function one(list,label){if(list.length!==1)throw Error('Nicht eindeutig: '+label);return list[0];}
export function planClaudeRoute(data,call){
 const nodes=ofType(data,'Node'),ports=ofType(data,'Port'),links=ofType(data,'Link');
 const named=name=>one(nodes.filter(n=>props(n)['node.name']===name&&props(n)['media.class']==='Audio/Sink'),name).id;
 const output=named(CLAUDE_OUT),input=named(CLAUDE_IN);
 function channels(id,dir){
   const ps=ports.filter(x=>String(props(x)['node.id'])===String(id)&&props(x)['port.direction']===dir);
   const map=new Map(ps.map(p=>[props(p)['audio.channel'],p.id]));
   if(ps.length===2&&map.has('FL')&&map.has('FR'))return [map.get('FL'),map.get('FR')];
   if(ps.length===1&&map.has('MONO'))return [map.get('MONO')];
   throw Error('Unbekannte Audiokanäle bei Node '+id+' ('+[...map.keys()].join(',')+'). Kein Routing geändert.');
 }
 const appOut=channels(call.out,'out'),appIn=channels(call.input,'in'),outPorts=channels(output,'in'),inPorts=channels(input,'out');
 if(outPorts.length!==2||inPorts.length!==2)throw Error('Claude-Bridge-Geräte müssen Stereo sein.');
 const desired=outPorts.map((p,i)=>[appOut[i]??appOut[0],p]);
 // Chromium sometimes opens one mono microphone channel; left channel suffices for the voice mix.
 desired.push(...appIn.map((p,i)=>[inPorts[i],p]));
 const wanted=new Set(desired.map(pairKey)),existing=new Set(),originals=[];
 for(const x of links){
   const l=x.info,a=l['output-node-id'],b=l['input-node-id'],pair=[l['output-port-id'],l['input-port-id']],key=pairKey(pair);
   existing.add(key);if(wanted.has(key))continue;
   const from=props(nodes.find(n=>n.id===a)),to=props(nodes.find(n=>n.id===b));
   const meter=to['node.name']==='PulseAudio Volume Control';
   if(a===call.out){if(meter)continue;if(to['media.class']!=='Audio/Sink'||/nativecast|capture|screen|dot_bridge|claude_bridge/i.test(String(to['node.name'])))throw Error('Claude-Ausgang wird zusätzlich abgegriffen: '+(to['node.name']||b)+'. Audiofreigabe ausschließen.');originals.push(pair);continue;}
   if(b===call.input){if(!String(from['media.class']).match(/^Audio\/(Source|Sink)(?:$|\/)/)||/dot_bridge|claude_bridge|nativecast/i.test(String(from['node.name'])))throw Error('Unerwartete Claude-Mikrofonquelle: '+(from['node.name']||a));originals.push(pair);continue;}
   // Only the shared Bridge audio processes (one instance) may touch these isolated devices.
   if(a===output&&!meter&&to['node.name']!=='dot_voice_bridge_capture')throw Error('Zusätzlicher Abgriff von Claude_Output.');
   if(b===output)throw Error('Fremdes Audio an Claude_Output.');
   if(a===input&&!meter)throw Error('Zusätzlicher Abgriff von Claude_Microphone.');
   if(b===input&&from['node.name']!=='dot_voice_bridge_playback')throw Error('Fremdes Audio an Claude_Microphone.');
 }
 return {desired,originals,add:desired.filter(p=>!existing.has(pairKey(p))),portSerials:Object.fromEntries(ports.map(p=>[p.id,props(p)['object.serial']]))};
}
export function validateClaudeRoute(data,call,plan){
 const ns=claudeNodes(data);
 // WebRTC playback may go idle during silence, but the original microphone must remain active.
 const out=ns.find(n=>n.id===call.out&&props(n)['object.serial']===call.outSerial&&props(n)['media.class']==='Stream/Output/Audio');
 const input=ns.find(n=>n.id===call.input&&props(n)['object.serial']===call.inputSerial&&props(n)['media.class']==='Stream/Input/Audio'&&n.info?.state==='running');
 if(!out||!input||ns.some(n=>n.id!==out.id&&n.id!==input.id&&n.info?.state==='running'))return false;
 try{const fresh=planClaudeRoute(data,call);return fresh.add.length===0&&fresh.originals.length===0&&fresh.desired.length===plan.desired.length&&fresh.desired.every(p=>plan.desired.some(q=>pairKey(p)===pairKey(q)));}catch{return false;}
}
