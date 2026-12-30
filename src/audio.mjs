// Discord PCM: stereo, 48 kHz, signed 16-bit little endian, 20 ms frames.
export const FRAME_BYTES = 3840;
export const SILENCE = Buffer.alloc(FRAME_BYTES);
export class Frames {
  #pending=Buffer.alloc(0); #queue=[];
  constructor(limit=8) { this.limit=limit; this.dropped=0; }
  push(chunk) {
    const data=Buffer.concat([this.#pending,chunk]);
    let offset=0;
    for(;offset+FRAME_BYTES<=data.length;offset+=FRAME_BYTES){
      this.#queue.push(Buffer.from(data.subarray(offset,offset+FRAME_BYTES)));
      if(this.#queue.length>this.limit){this.#queue.shift();this.dropped++;}
    }
    this.#pending=Buffer.from(data.subarray(offset));
  }
  shift(){return this.#queue.shift();}
  clear(){this.#queue=[];this.#pending=Buffer.alloc(0);}
  get length(){return this.#queue.length;}
}
export function mix(frames) {
  if(!frames.length)return SILENCE;
  if(frames.length===1)return frames[0];
  const out=Buffer.allocUnsafe(FRAME_BYTES), gain=1/Math.sqrt(frames.length);
  for(let i=0;i<FRAME_BYTES;i+=2){
    let value=0; for(const frame of frames)value+=frame.readInt16LE(i);
    out.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(value*gain))),i);
  }
  return out;
}
export class Mixer {
  #speakers=new Map();
  constructor(allowed,self,limit=8){this.allowed=allowed;this.self=self;this.limit=limit;}
  accepts(id){return id!==this.self&&this.allowed.has(id);}
  push(id,chunk){if(!this.accepts(id))return false;if(!this.#speakers.has(id))this.#speakers.set(id,new Frames(this.limit));this.#speakers.get(id).push(chunk);return true;}
  remove(id){this.#speakers.delete(id);}
  clear(){this.#speakers.clear();}
  next(){return mix([...this.#speakers.values()].map(queue=>queue.shift()).filter(Boolean));}
}
// setInterval(20) fires slightly late and slowly loses frames. Count due frames instead.
export class Pacer {
  constructor(now=performance.now(),period=20,maxCatchUp=5){this.due=now+period;this.period=period;this.maxCatchUp=maxCatchUp;}
  ticks(now=performance.now()){
    let n=0;while(now>=this.due&&n<this.maxCatchUp){n++;this.due+=this.period;}
    if(now>=this.due)this.due=now+this.period; // After a long stall, skip instead of bursting.
    return n;
  }
}
