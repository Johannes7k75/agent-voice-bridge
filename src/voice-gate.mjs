import {FRAME_BYTES} from './audio.mjs';
export function pcmRms(frame){
  if(frame.length!==FRAME_BYTES)throw Error('Ungültiger PCM-Frame');
  let energy=0;for(let i=0;i<frame.length;i+=2){const n=frame.readInt16LE(i);energy+=n*n;}
  return Math.sqrt(energy/(frame.length/2));
}
// Simple level-based voice activation for the clean, virtual Dot output.
// A short pre-roll preserves the first consonant, and a release window keeps tiny pauses intact.
export class VoiceGate{
  constructor({threshold=80,attack=2,release=10,preRoll=4}={}){
    this.threshold=threshold;this.attack=attack;this.release=release;this.preRoll=preRoll;
    this.active=false;this.loud=0;this.quiet=0;this.buffer=[];
  }
  next(frame){
    const loud=pcmRms(frame)>=this.threshold;
    if(!this.active){
      this.buffer.push(frame);if(this.buffer.length>this.preRoll)this.buffer.shift();
      this.loud=loud?this.loud+1:0;
      if(this.loud<this.attack)return {start:false,stop:false,frames:[]};
      this.active=true;this.quiet=0;const frames=this.buffer;this.buffer=[];
      return {start:true,stop:false,frames};
    }
    this.quiet=loud?0:this.quiet+1;
    if(this.quiet>=this.release){this.active=false;this.quiet=0;this.loud=0;this.buffer=[];return {start:false,stop:true,frames:[]};}
    return {start:false,stop:false,frames:[frame]};
  }
}
// Gate for one Discord participant. Breathing, clicks and coughs must not reach the
// assistant (its own turn-taking would pause it), so enough loud frames are needed first.
// While the assistant talks a longer, deliberate interruption is required. Loud frames are
// counted in a sliding window, since natural speech has gaps between words. Buffered
// frames are released on confirmation, so the beginning is kept.
// Time-based, because Discord sends no packets at all while a participant is silent.
export class ReceiveGate{
  constructor({threshold=35,confirmMs=100,bargeInMs=400,release=7,preRoll=2,gapMs=200,talkMs=1500}={}){
    Object.assign(this,{threshold,release,preRoll,gapMs,talkMs});
    this.confirm={need:Math.ceil(confirmMs/20),windowMs:confirmMs*2.5};
    this.bargeIn={need:Math.ceil(bargeInMs/20),windowMs:Math.min(1200,bargeInMs*3)};
    // Released speech must fit into the mixer queues (at most 60 frames).
    this.keepMs=1200;this.joinMs=500;
    this.active=false;this.quiet=0;this.buffer=[];this.lastFrame=-Infinity;this.lastSpeech=-Infinity;this.interrupting=false;
  }
  next(frame,assistantActive=false,now=Date.now()){
    if(this.active&&now-this.lastFrame>this.gapMs)this.active=false;
    this.lastFrame=now;
    const loud=pcmRms(frame)>=this.threshold;
    if(this.active){
      this.quiet=loud?0:this.quiet+1;
      if(this.quiet>=this.release){this.active=false;return [];}
      if(loud){this.lastSpeech=now;if(assistantActive)this.interrupting=true;}
      return [frame];
    }
    this.buffer.push({frame,loud,now});
    this.buffer=this.buffer.filter(x=>now-x.now<this.keepMs).slice(-60);
    if(!loud)return [];
    // Somebody already talking need not prove it again after every short pause. Once the
    // assistant answers, that only holds for people who are actually interrupting it.
    const ongoing=now-this.lastSpeech<this.talkMs&&(!assistantActive||this.interrupting);
    const rule=assistantActive?this.bargeIn:this.confirm;
    if(!ongoing&&this.buffer.filter(x=>x.loud&&now-x.now<rule.windowMs).length<rule.need)return [];
    // Release this utterance only, not an unrelated earlier noise.
    let first=this.buffer.length-1;
    for(let i=first-1;i>=0&&this.buffer[first].now-this.buffer[i].now<=this.joinMs;i--)if(this.buffer[i].loud)first=i;
    const begin=this.buffer[first].now-(this.preRoll+1)*20;
    const frames=this.buffer.filter((x,i)=>i>=first||(i>=first-this.preRoll&&x.now>=begin)).map(x=>x.frame);
    this.buffer=[];this.active=true;this.quiet=0;this.lastSpeech=now;this.interrupting=assistantActive;
    return frames;
  }
}
