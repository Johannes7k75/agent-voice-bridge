import {test} from 'node:test';import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {AudioPlayerStatus,createAudioPlayer,createAudioResource,StreamType,NoSubscriberBehavior} from '@discordjs/voice';
import {SpeechFloor} from '../src/floor.mjs';import {ReceiveGate} from '../src/voice-gate.mjs';import {Pacer,SILENCE,FRAME_BYTES} from '../src/audio.mjs';
const d=frames=>({frames});
const tone=(v=1500)=>{const b=Buffer.alloc(FRAME_BYTES);for(let i=0;i<b.length;i+=2)b.writeInt16LE(i%4?v:-v,i);return b;};
// Speaks 1 s, pauses 300 ms, speaks 1 s; one frame per 20 ms tick.
function talk(floor,remote=()=>false){
  const sent=[],spoken=[];let starts=0,stops=0,firstAt=null;
  for(let i=0;i<400;i++){const now=i*20;
    if(remote(now))floor.remoteSpeech(now);
    const speaking=i<50||(i>=65&&i<115);if(speaking)spoken.push(i);
    floor.enqueue(d(speaking?[i]:[]),now);const r=floor.next(now);
    if(r.start){starts++;firstAt??=now;}if(r.stop)stops++;
    sent.push(...r.frames.filter(f=>f!==SILENCE));
  }
  return {sent,spoken,starts,stops,firstAt};
}
test('noise from others never interrupts a running turn',()=>{const r=talk(new SpeechFloor(),now=>now>0&&now%500===0);assert.deepEqual(r.sent,r.spoken);assert.equal(r.starts,1);assert.equal(r.stops,1);});
test('continuous speech of others only delays the start, up to the cap, and loses nothing',()=>{const r=talk(new SpeechFloor({maxWaitMs:1200}),()=>true);assert.equal(r.firstAt,1200);assert.deepEqual(r.sent,r.spoken);assert.equal(r.starts,1);assert.equal(r.stops,1);});
test('a new turn waits politely for a short pause',()=>{const f=new SpeechFloor({quietMs:350});f.remoteSpeech(100);f.enqueue(d([1,2]),100);assert.deepEqual(f.next(300).frames,[]);assert.deepEqual(f.next(450),{start:true,frames:[1,2]});});
test('disabled floor starts immediately',()=>{const f=new SpeechFloor({enabled:false});f.remoteSpeech(100);f.enqueue(d([1]),101);assert.equal(f.next(101).start,true);});
test('a stream lost by the player is reopened with the next frame',()=>{const f=new SpeechFloor();f.enqueue(d([1]),0);f.next(0);f.interrupted();f.enqueue(d([2]),20);assert.deepEqual(f.next(20),{start:true,frames:[2]});});
const feed=(g,n,{from=0,loud=true,active=false}={})=>{const out=[];for(let i=0;i<n;i++)out.push(...g.next(loud?tone():SILENCE,active,from+i*20));return out;};
test('short noises are not forwarded, even repeatedly',()=>{const g=new ReceiveGate();for(let k=0;k<20;k++)assert.equal(feed(g,3,{from:k*1000}).length,0);});
test('confirmed speech keeps its first syllable',()=>{const g=new ReceiveGate();assert.equal(feed(g,10).length,10);});
test('while the assistant talks only deliberate speech gets through, complete',()=>{assert.equal(feed(new ReceiveGate(),15,{active:true}).length,0);assert.equal(feed(new ReceiveGate(),30,{active:true}).length,30);});
test('an ongoing interruption continues immediately after a short pause',()=>{const g=new ReceiveGate();feed(g,30,{active:true});assert.equal(feed(g,2,{from:1000,active:true}).length,2);assert.equal(feed(g,2,{from:9000,active:true}).length,0);});
test('a breath right after a question cannot pause the answer',()=>{const g=new ReceiveGate();assert.equal(feed(g,30).length,30);assert.equal(feed(g,3,{from:1200,active:true}).length,0);});
test('interruptions with word gaps arrive from the first loud frame',()=>{for(const packets of [true,false]){const g=new ReceiveGate(),first=tone(2000);let out=[...g.next(first,true,0)];out.push(...feed(g,14,{from:20,active:true}));if(packets)out.push(...feed(g,6,{from:300,loud:false,active:true}));out.push(...feed(g,15,{from:packets?420:550,active:true}));assert.equal(out[0],first);assert.equal(out.filter(f=>f!==SILENCE).length,30);}});
test('regular clicks stay blocked while the assistant talks',()=>{const g=new ReceiveGate();for(let k=0;k<20;k++)assert.equal(feed(g,3,{from:k*1000,active:true}).length,0);});
test('an old click is not replayed in front of real speech',()=>{const g=new ReceiveGate();feed(g,2);assert.equal(feed(g,10,{from:900}).length,10);});
test('pacer makes up for late timers but does not burst after a stall',()=>{const p=new Pacer(0);let n=0;for(let t=20.7;t<=10000;t+=20.7)n+=p.ticks(t);assert.ok(n>=498&&n<=500);assert.equal(p.ticks(60000),5);assert.equal(p.ticks(60010),0);});
test('real Discord player stays on one stream across a sentence pause with interjections',async()=>{
  const player=createAudioPlayer({behaviors:{noSubscriber:NoSubscriberBehavior.Play}}),floor=new SpeechFloor({turnMs:400});
  let source=null,starts=0,idle=0,lost=0;player.on('stateChange',(_,s)=>{if(s.status===AudioPlayerStatus.Idle){idle++;if(source)lost++;}});
  const pacer=new Pacer();let i=0;
  await new Promise(done=>{const timer=setInterval(()=>{for(let n=pacer.ticks();n>0;n--){
    i++;if(i%10===0)floor.remoteSpeech();
    floor.enqueue(d(i<30||(i>=45&&i<75)?[tone()]:[]));const r=floor.next();
    if(r.start){starts++;source=new Readable({read(){}});for(const f of r.frames)source.push(f);player.play(createAudioResource(source,{inputType:StreamType.Raw}));}
    else if(r.stop){source.push(null);source=null;}else if(source)for(const f of r.frames)source.push(f);
    if(i===140){clearInterval(timer);done();}
  }},10);});
  player.stop(true);assert.equal(starts,1);assert.equal(lost,0);assert.equal(idle,1);
});
