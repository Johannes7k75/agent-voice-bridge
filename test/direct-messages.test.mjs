import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {dmConfig,discordApi,DmState,DirectMessages} from '../src/direct-messages.mjs';
import {transcribe} from '../src/voice-message.mjs';

const ANNA='111111111111111111',BEN='222222222222222222',BOT='999999999999999999';
const env={DISCORD_BOT_TOKEN:'secret-token',ALLOWED_USER_IDS:`${ANNA},${BEN}`,SPEAKER_LABELS:`${ANNA}:Anna,${BEN}:Ben`,DM_TASK_USER_IDS:ANNA};
const message=(id,user,content='',more={})=>({id:String(id),type:0,author:{id:user,bot:user===BOT},timestamp:'2026-12-30T20:00:00Z',content,attachments:[],...more});

// A small stand-in for Discord with one channel per person.
function setup(t,{environment=env,transcriber=async()=>'Gesprochener Text'}={}){
  const dir=mkdtempSync(join(tmpdir(),'dm-test-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const channels={[`c${ANNA}`]:[],[`c${BEN}`]:[]},sent=[],path=join(dir,'state.json');
  const call=async(method,url,body)=>{
    if(url==='/users/@me/channels')return {id:`c${body.recipient_id}`};
    const [,channel,query]=url.match(/^\/channels\/(\w+)\/messages(?:\?(.*))?$/);
    if(method==='POST'){sent.push({channel,...body});return {};}
    const {limit,after}=Object.fromEntries(new URLSearchParams(query));
    const sorted=[...channels[channel]].sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1);
    return (after===undefined?sorted.slice(-limit):sorted.filter(m=>BigInt(m.id)>BigInt(after)).slice(0,limit)).reverse();
  };
  const open=()=>new DirectMessages({cfg:dmConfig(environment),call,state:new DmState(path),transcribe:transcriber});
  const read=async(dm=open())=>{const got=[];const count=await dm.check(m=>{got.push(m);});assert.equal(count,got.length);return got;};
  return {anna:channels[`c${ANNA}`],ben:channels[`c${BEN}`],sent,path,open,read};
}

test('each message is delivered once, also after a restart',async t=>{
  const s=setup(t);s.anna.push(message(1,ANNA,'Hallo'));s.ben.push(message(2,BEN,'Hi'));
  assert.deepEqual((await s.read()).map(m=>[m.from,m.text,m.mayAssignWork]),[['Anna','Hallo',true],['Ben','Hi',false]]);
  assert.deepEqual(await s.read(),[]);
  s.anna.push(message(3,ANNA,'Neu'));
  assert.deepEqual((await s.read()).map(m=>m.text),['Neu']);
});
test('the first look starts after the last bot message and does not replay old ones later',async t=>{
  const s=setup(t);s.anna.push(message(1,ANNA,'alt'),message(2,BOT,'Antwort'));s.ben.push(message(3,BEN,'alt'),message(4,BOT,'Antwort'),message(5,BEN,'offen'));
  assert.deepEqual((await s.read()).map(m=>m.text),['offen']);
  assert.deepEqual(await s.read(),[]);
});
test('more than one page arrives completely, in order and without bot messages',async t=>{
  const s=setup(t);await s.read();
  for(let i=1;i<=250;i++)s.anna.push(message(i,i%50?ANNA:BOT,String(i)));
  const got=(await s.read()).map(m=>Number(m.text));
  assert.equal(got.length,245);assert.deepEqual(got,[...got].sort((a,b)=>a-b));assert.deepEqual(await s.read(),[]);
});
test('a message whose delivery failed comes again',async t=>{
  const s=setup(t);s.anna.push(message(1,ANNA,'eins'),message(2,ANNA,'zwei'));
  await assert.rejects(s.open().check(m=>{if(m.text==='zwei')throw Error('kaputt');}));
  assert.deepEqual((await s.read()).map(m=>m.text),['zwei']);
});
test('parallel sessions do not get the same message',async t=>{
  const s=setup(t);s.anna.push(message(1,ANNA,'Auftrag'));
  const got=await Promise.all([s.read(),s.read(),s.read()]);assert.equal(got.flat().length,1);
});
test('the lock of a dead process is removed',async t=>{
  const s=setup(t);const dead=spawnSync(process.execPath,['-e','']).pid;writeFileSync(`${s.path}.lock`,String(dead));
  assert.deepEqual(await s.read(),[]);assert.equal(existsSync(`${s.path}.lock`),false);
});
test('status answers the sender of the message, once per state',async t=>{
  const s=setup(t);s.anna.push(message(1,ANNA,'Setz den Plan um'));await s.read();const dm=s.open();
  assert.deepEqual(await dm.status('1','started'),{to:'Anna',content:'Ich arbeite jetzt dran.'});
  await assert.rejects(s.open().status('1','started'),/schon/);
  await dm.status('1','update','Halb fertig.');await dm.status('1','done','Alle Tests laufen.');
  await assert.rejects(dm.status('1','failed'),/schon/);await assert.rejects(dm.status('1','started'),/schon/);
  assert.deepEqual(s.sent.map(m=>m.content),['Ich arbeite jetzt dran.','Halb fertig.','Fertig. Alle Tests laufen.']);
  for(const m of s.sent){assert.equal(m.channel,`c${ANNA}`);assert.equal(m.message_reference.message_id,'1');assert.deepEqual(m.allowed_mentions,{parse:[]});}
});
test('nothing is sent to unlisted people, for unknown messages or with invalid text',async t=>{
  const s=setup(t);s.anna.push(message(1,ANNA,'a'));s.ben.push(message(2,BEN,'Setz den Plan um'));await s.read();const dm=s.open();
  await assert.rejects(dm.status('2','started'),/Ben steht nicht/);
  await assert.rejects(dm.status('77','started'),/nicht mit check/);await assert.rejects(dm.status('constructor','started'),/nicht mit check/);
  await assert.rejects(async()=>dm.status('1','update'),/Text/);await assert.rejects(async()=>dm.status('1','done','x'.repeat(2000)),/zu lang/);
  await assert.rejects(async()=>dm.status('1','toString'),/Status/);
  assert.equal(s.sent.length,0);
});
test('without DM_TASK_USER_IDS nobody may assign work',async t=>{
  const s=setup(t,{environment:{...env,DM_TASK_USER_IDS:''}});s.anna.push(message(1,ANNA,'a'));
  assert.equal((await s.read())[0].mayAssignWork,false);await assert.rejects(s.open().status('1','started'),/steht nicht/);
});
test('configuration rejects unknown people and a missing token',()=>{
  assert.throws(()=>dmConfig({...env,DM_TASK_USER_IDS:'333333333333333333'}),/DM_TASK_USER_IDS/);
  assert.throws(()=>dmConfig({...env,DISCORD_BOT_TOKEN:'REPLACE_ME'}),/TOKEN/);
  assert.throws(()=>dmConfig({...env,SPEAKER_LABELS:''}),/SPEAKER_LABELS/);
});
test('attachments, voice text and forwarded messages are kept apart from the own text',async t=>{
  const s=setup(t,{transcriber:async f=>{if(f.filename==='bad.ogg')throw Error('geht nicht');return 'Gesprochen';}});
  const file=(filename,content_type)=>({filename,content_type,size:5,url:`https://cdn.discordapp.com/${filename}`});
  s.anna.push(message(1,ANNA,'',{attachments:[file('v.ogg','audio/ogg'),file('bad.ogg','audio/ogg'),file('a.png','image/png')]}));
  s.anna.push(message(2,ANNA,'',{message_snapshots:[{message:{content:'fremd',attachments:[]}}]}));
  const [voice,forwarded]=await s.read();
  assert.equal(voice.attachments[0].transcript,'Gesprochen');assert.equal(voice.attachments[1].transcriptError,'geht nicht');
  assert.deepEqual(voice.attachments[2],{name:'a.png',type:'image/png',bytes:5,url:'https://cdn.discordapp.com/a.png'});
  assert.equal(forwarded.text,'');assert.deepEqual(forwarded.forwarded,['fremd']);
});
test('the state file holds no message text and is private',async t=>{
  const s=setup(t);s.anna.push(message(1,ANNA,'geheim'));await s.read();
  assert.equal(readFileSync(s.path,'utf8').includes('geheim'),false);
});

const reply=(status,data)=>({ok:status<300,status,json:async()=>data});
test('Discord calls: rate limit waits, reading repeats, sending never does',async()=>{
  const api=answers=>{let calls=0;const waits=[];return {call:discordApi('secret-token',{pause:async ms=>{waits.push(ms);},fetch:async()=>{const a=answers[Math.min(calls++,answers.length-1)];if(a instanceof Error)throw a;return a;}}),waits,calls:()=>calls};};
  const limited=api([reply(429,{retry_after:2}),reply(200,{id:'1'})]);assert.deepEqual(await limited.call('POST','/x',{}),{id:'1'});assert.deepEqual(limited.waits,[2500]);
  const flaky=api([Error('weg'),reply(502,{}),reply(200,[])]);assert.deepEqual(await flaky.call('GET','/x'),[]);
  const lost=api([Error('secret-token')]);await assert.rejects(lost.call('POST','/x',{}),e=>e.temporary&&!e.message.includes('secret'));assert.equal(lost.calls(),1);
  const denied=api([reply(401,{message:'Unauthorized'})]);await assert.rejects(denied.call('GET','/x'),e=>!e.temporary&&/401/.test(e.message));assert.equal(denied.calls(),1);
});
test('voice messages: only small files from Discord, temporary audio is deleted',async()=>{
  const file={url:'https://cdn.discordapp.com/v.ogg',size:4};let dir;const programs=[];
  const fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(4)});
  const runProgram=async(program,args)=>{programs.push(program);if(program==='handy')dir=join(args[1],'..');return {stdout:JSON.stringify({text:' Hallo Claude '})};};
  assert.equal(await transcribe(file,{fetch,runProgram}),'Hallo Claude');assert.deepEqual(programs,['ffmpeg','handy']);assert.equal(existsSync(dir),false);
  await assert.rejects(transcribe({...file,url:'https://example.com/v.ogg'},{fetch,runProgram}),/Discord/);
  await assert.rejects(transcribe({...file,size:26e6},{fetch,runProgram}),/25 MB/);
  await assert.rejects(transcribe(file,{fetch,runProgram:async()=>{throw Error('x');}}),/ffmpeg/);
});
