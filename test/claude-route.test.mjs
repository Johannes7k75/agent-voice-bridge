import {test} from 'node:test';
import assert from 'node:assert/strict';
import {claudeNodes,selectClaudeCall,planClaudeRoute,validateClaudeRoute} from '../src/claude-route.mjs';
const n=(id,name,cls,binary,state='running')=>({id,type:'PipeWire:Interface:Node',info:{state,props:{'node.name':name,'media.class':cls,'media.name':cls==='Stream/Output/Audio'?'Playback':cls==='Stream/Input/Audio'?'RecordStream':'','application.process.binary':binary,'object.serial':1000+id}}});
const port=(id,node,d,c)=>({id,type:'PipeWire:Interface:Port',info:{props:{'node.id':node,'port.direction':d,'audio.channel':c,'object.serial':2000+id}}});
const link=(a,b,o,i)=>({type:'PipeWire:Interface:Link',info:{'output-node-id':a,'input-node-id':b,'output-port-id':o,'input-port-id':i}});
const nodes=[n(1,'Claude','Stream/Output/Audio','claude-desktop'),n(2,'Chromium input','Stream/Input/Audio','claude-desktop'),n(3,'claude_bridge_out','Audio/Sink'),n(4,'claude_bridge_in','Audio/Sink'),n(5,'OldSink','Audio/Sink'),n(6,'OldMic','Audio/Source'),n(7,'Discord','Stream/Output/Audio','Discord'),n(8,'Discord input','Stream/Input/Audio','Discord'),n(9,'ChatGPT','Stream/Output/Audio','ChatGPT'),n(10,'ChatGPT input','Stream/Input/Audio','ChatGPT')];
const ports=[port(10,1,'out','FL'),port(11,1,'out','FR'),port(12,2,'in','FL'),port(13,2,'in','FR'),port(14,3,'in','FL'),port(15,3,'in','FR'),port(16,4,'out','FL'),port(17,4,'out','FR'),port(18,5,'in','FL'),port(19,5,'in','FR'),port(20,6,'out','FL'),port(21,6,'out','FR')];
const original=[link(1,5,10,18),link(1,5,11,19),link(6,2,20,12),link(6,2,21,13),link(7,5,70,18),link(6,8,20,80)];
const unrelated=original.slice(4),routed=[link(1,3,10,14),link(1,3,11,15),link(4,2,16,12),link(4,2,17,13),...unrelated];
test('Claude scope excludes other apps and rejects ambiguous or inactive microphone',()=>{
 assert.equal(claudeNodes(nodes).length,2);assert.equal(selectClaudeCall(nodes).out,1);assert.equal(selectClaudeCall(nodes.slice(2)),null);assert.equal(selectClaudeCall([...nodes,n(12,'Claude 2','Stream/Input/Audio','claude-desktop')]),null);
 assert.equal(selectClaudeCall(nodes.map(x=>x.id===2?{...x,info:{...x.info,state:'idle'}}:x)),null);
});
test('only Claude streams move; active call and exact stereo isolation required',()=>{
 const before=[...nodes,...ports,...original],call=selectClaudeCall(before),plan=planClaudeRoute(before,call);
 assert.deepEqual(plan.originals,[[10,18],[11,19],[20,12],[21,13]]);assert.equal(plan.add.length,4);
 const live=[...nodes,...ports,...routed];assert.equal(validateClaudeRoute(live,call,plan),true);
 assert.equal(validateClaudeRoute([...live,n(11,'nativecast-mixer-123','Audio/Sink/Internal'),link(1,11,10,81)],call,plan),false);
 assert.equal(validateClaudeRoute([...live,link(7,3,70,14)],call,plan),false);
 assert.equal(validateClaudeRoute([...live,link(4,8,16,80)],call,plan),false);
 assert.equal(validateClaudeRoute(live.filter(x=>x.id!==2),call,plan),false);
 assert.equal(validateClaudeRoute(live.map(x=>x.id===1?{...x,info:{...x.info,state:'idle'}}:x),call,plan),true);
});
test('supports a mono Chromium microphone without changing normal audio routes',()=>{
 const mono=ports.filter(x=>x.id!==13).map(x=>x.id===12?port(12,2,'in','MONO'):x);
 const before=[...nodes,...mono,...original.filter(x=>x.info['input-port-id']!==13)],call=selectClaudeCall(before),plan=planClaudeRoute(before,call);
 assert.equal(plan.add.length,3);assert.ok(plan.desired.some(p=>p[0]===16&&p[1]===12));assert.equal(plan.desired.some(p=>p[0]===17),false);
});
test('identifies Claude from PipeWire client identity when node lacks binary',()=>{
 const client={id:99,type:'PipeWire:Interface:Client',info:{props:{'application.process.binary':'claude-desktop'}}};const node=n(1,'Claude','Stream/Output/Audio',undefined);node.info.props['client.id']=99;
 assert.equal(claudeNodes([client,node]).length,1);
});
