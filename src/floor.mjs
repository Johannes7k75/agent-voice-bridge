import {SILENCE} from './audio.mjs';
// Cooperative turn-taking. Another participant can briefly delay the START of an
// assistant turn, but a running turn is never cut: pausing and resuming mid-word is
// what sounded like stuttering. On a real interruption the assistant app stops itself.
export class SpeechFloor {
  constructor({quietMs=350,maxWaitMs=1200,turnMs=900,activeMs=250,prebuffer=4,maxFrames=300,enabled=true}={}){
    Object.assign(this,{quietMs,maxWaitMs,turnMs,activeMs,prebuffer,maxFrames,enabled});this.dropped=0;this.clear();
  }
  remoteSpeech(now=Date.now()){if(this.enabled)this.lastRemote=now;}
  enqueue(decision,now=Date.now()){
    if(!decision.frames.length)return;
    this.lastLocal=now;this.queue.push(...decision.frames);
    // Safety bound only: the capped wait keeps the queue far below this limit.
    const excess=this.queue.length-this.maxFrames;if(excess>0){this.queue.splice(0,excess);this.dropped+=excess;}
  }
  // True while the assistant app itself is producing sound (including tiny pauses).
  assistantActive(now=Date.now()){return now-this.lastLocal<this.activeMs;}
  next(now=Date.now()){
    if(this.transmitting){
      const frame=this.queue.shift();
      if(frame){this.lastFrame=now;return {frames:[frame]};}
      // Bridge pauses between sentences with silence, so the turn stays one Discord stream.
      if(now-this.lastFrame<this.turnMs)return {frames:[SILENCE]};
      this.transmitting=false;return {stop:true,frames:[]};
    }
    if(!this.queue.length)return {frames:[]};
    this.waitingSince??=now;
    const busy=this.enabled&&now-this.lastRemote<this.quietMs;
    if(busy&&now-this.waitingSince<this.maxWaitMs)return {frames:[]};
    this.waitingSince=null;this.transmitting=true;this.lastFrame=now;
    return {start:true,frames:this.queue.splice(0,this.prebuffer)};
  }
  // The Discord player ended unexpectedly: the next queued frame opens a new stream.
  interrupted(){this.transmitting=false;this.waitingSince=null;}
  clear(){this.queue=[];this.transmitting=false;this.waitingSince=null;this.lastRemote=-Infinity;this.lastLocal=-Infinity;this.lastFrame=-Infinity;}
}
