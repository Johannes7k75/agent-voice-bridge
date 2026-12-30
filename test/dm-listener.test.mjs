import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {listen,waitForMessages} from '../src/dm-listener.mjs';

// check() answers with the given results in turn, afterwards always "nothing new".
function setup(results,options={}){
  const s={checks:0,closed:0};
  const check=async()=>{s.checks++;const r=results.shift();if(r instanceof Error)throw r;return r??false;};
  s.done=waitForMessages({check,startListener:h=>{Object.assign(s,h);return async()=>{s.closed++;};},timeoutMs:5000,...options});
  return s;
}
const soon=()=>new Promise(r=>setTimeout(r,20));
const temporary=()=>Object.assign(Error('weg'),{temporary:true});

test('messages from before the start end the wait at once',async()=>{
  const s=setup([true]);assert.equal(await s.done,true);assert.equal(s.checks,1);assert.equal(s.closed,1);
});
test('the listener wakes the wait without polling',async()=>{
  const s=setup([false,true]);await soon();assert.equal(s.checks,1);s.onSignal();assert.equal(await s.done,true);assert.equal(s.checks,2);
});
test('a signal during a check is not lost',async()=>{
  let signal,checks=0;
  const check=async()=>{if(++checks===1){signal();return false;}return true;};
  assert.equal(await waitForMessages({check,startListener:h=>{signal=h.onSignal;return async()=>{};},timeoutMs:5000}),true);assert.equal(checks,2);
});
test('a signal for a message another session took keeps waiting',async()=>{
  const s=setup([false,false,true]);await soon();s.onSignal();await soon();assert.equal(s.closed,0);s.onSignal();assert.equal(await s.done,true);
});
test('without a listener it looks regularly, and the safety look works with one',async()=>{
  const lost=setup([false,false,true],{retryMs:10});await soon();assert.equal(lost.checks,1);lost.onLost();assert.equal(await lost.done,true);
  assert.equal(await setup([false,true],{safetyMs:10}).done,true);
});
test('timeout, short outages and permanent errors',async()=>{
  const none=setup([],{timeoutMs:30});assert.equal(await none.done,false);assert.equal(none.closed,1);
  assert.equal(await setup([temporary(),true],{retryMs:10}).done,true);
  await assert.rejects(setup([temporary(),temporary(),temporary(),temporary(),temporary(),temporary()],{retryMs:10,timeoutMs:35}).done,/weg/);
  const denied=setup([Error('401')]);await assert.rejects(denied.done,/401/);assert.equal(denied.closed,1);
});
test('the listener reports only direct messages from people, reconnects and its end',async()=>{
  const client=new EventEmitter();let signals=0,lost=0,destroyed=0;
  client.login=async()=>{};client.destroy=async()=>{destroyed++;};
  const close=listen('token',{onSignal:()=>signals++,onLost:()=>lost++},client);
  const message=(guild,bot)=>({inGuild:()=>guild,author:{bot}});
  client.emit('messageCreate',message(true,false));client.emit('messageCreate',message(false,true));assert.equal(signals,0);
  client.emit('messageCreate',message(false,false));client.emit('shardReady');client.emit('shardResume');assert.equal(signals,3);
  client.emit('error',Error('x'));assert.equal(lost,0);client.emit('invalidated');assert.equal(lost,1);
  await close();client.emit('invalidated');assert.equal(lost,1);assert.equal(destroyed,1);
  const failing=new EventEmitter();failing.login=async()=>{throw Error('x');};let gone=0;listen('token',{onSignal(){},onLost:()=>gone++},failing);await soon();assert.equal(gone,1);
});
