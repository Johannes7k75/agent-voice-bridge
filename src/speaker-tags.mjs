import {spawnSync} from 'node:child_process';
import {Frames,FRAME_BYTES,SILENCE} from './audio.mjs';

// Labels are generated locally from explicitly configured, short names, never Discord messages.
export function parseLabels(value='',allowed=new Set()){
  const map=new Map();
  for(const entry of value.split(',').filter(Boolean)){
    const [id,...rest]=entry.trim().split(':');const name=rest.join(':').trim();
    if(!allowed.has(id)||!name||name.length>24||!/^\p{L}[\p{L}\p{M}\p{N} ._-]*$/u.test(name))throw Error('SPEAKER_LABELS enthält eine ungültige Zuordnung.');
    map.set(id,name);
  }
  return map;
}
export function labelFor(id,labels){return labels.get(id)||`Teilnehmer ${id.slice(-4)}`;}
export function synthLabels(allowed,labels){
  const result=new Map();
  for(const id of allowed){
    const phrase=`${labelFor(id,labels)} spricht.`;
    const wav=spawnSync('espeak-ng',['-v','de','-s','245','--stdout',phrase],{maxBuffer:2*1024*1024,timeout:5000});
    if(wav.error||wav.status!==0)throw Error('Lokale Sprecheransage benötigt espeak-ng.');
    const pcm=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-i','pipe:0','-f','s16le','-ar','48000','-ac','2','pipe:1'],{input:wav.stdout,maxBuffer:2*1024*1024,timeout:5000});
    if(pcm.error||pcm.status!==0)throw Error('Sprecheransage konnte nicht in PCM umgewandelt werden.');
    const frames=[];for(let i=0;i<pcm.stdout.length;i+=FRAME_BYTES){const f=Buffer.alloc(FRAME_BYTES);pcm.stdout.copy(f,0,i,Math.min(i+FRAME_BYTES,pcm.stdout.length));frames.push(f);}
    if(!frames.length||frames.length>100)throw Error('Sprecheransage zu lang.');result.set(id,frames);
  }
  return result;
}

// One speaker at a time, so spoken labels cannot be mixed into another person's voice.
// A finite per-person buffer buys time for the label; old speech is dropped rather than delayed indefinitely.
export class TaggedMixer{
  #queues=new Map();#speaker=null;#last=null;#label=[];#empty=0;#run=0;
  constructor(allowed,self,labels,onChange=()=>{}){this.allowed=allowed;this.self=self;this.labels=labels;this.onChange=onChange;}
  accepts(id){return id!==this.self&&this.allowed.has(id);}
  push(id,chunk){if(!this.accepts(id))return false;if(!this.#queues.has(id))this.#queues.set(id,new Frames(100));this.#queues.get(id).push(chunk);return true;}
  remove(id){this.#queues.delete(id);if(this.#speaker===id){this.#speaker=null;this.#label=[];this.#empty=0;}}
  clear(){this.#queues.clear();this.#speaker=null;this.#last=null;this.#label=[];this.#empty=0;this.#run=0;}
  next(){
    if(this.#label.length)return this.#label.shift();
    const waiting=[...this.#queues].find(([id,q])=>q.length&&id!==this.#speaker);
    if(this.#speaker){const q=this.#queues.get(this.#speaker),f=q?.shift();if(f){this.#empty=0;this.#run++;if(!waiting||this.#run<250)return f; // fairness for continuous overlaps
      // End this run after five seconds if another speaker has queued data.
      this.#speaker=null;this.#run=0; // the consumed frame is deliberately dropped at a speaker boundary
    }else if(++this.#empty<5)return SILENCE;else{this.#speaker=null;this.#run=0;}}
    const ready=waiting||[...this.#queues].find(([,q])=>q.length);
    if(!ready)return SILENCE;
    this.#speaker=ready[0];this.#empty=0;this.#run=0;
    if(this.#last!==this.#speaker){this.#last=this.#speaker;this.#label=[...(this.labels.get(this.#speaker)||[])];this.onChange(this.#speaker);if(this.#label.length)return this.#label.shift();}
    return ready[1].shift()||SILENCE;
  }
}
