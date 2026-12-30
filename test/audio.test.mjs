import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import prism from 'prism-media';
import {generateDependencyReport} from '@discordjs/voice';
import {Frames,Mixer,mix,FRAME_BYTES,SILENCE} from '../src/audio.mjs';
import {config} from '../src/config.mjs';
const frame=value=>{const b=Buffer.alloc(FRAME_BYTES);for(let i=0;i<b.length;i+=2)b.writeInt16LE(value,i);return b;};
test('arbitrary chunks become ordered 20ms frames',()=>{
 const f=new Frames(4),a=frame(200),b=frame(-600);const both=Buffer.concat([a,b]);
 for(let i=0;i<both.length;i+=113)f.push(both.subarray(i,i+113));
 assert.deepEqual(f.shift(),a);assert.deepEqual(f.shift(),b);assert.equal(f.shift(),undefined);
});
test('bounded queues drop old frames instead of accumulating latency',()=>{
 const f=new Frames(2);f.push(Buffer.concat([frame(1),frame(2),frame(3)]));assert.equal(f.dropped,1);assert.equal(f.shift().readInt16LE(),2);assert.equal(f.shift().readInt16LE(),3);
});
test('mixer includes both people and other bot, excludes itself and outsiders',()=>{
 const m=new Mixer(new Set(['user1','user2','bot2','bot1']),'bot1');
 assert.equal(m.push('bot1',frame(20000)),false);assert.equal(m.push('outside',frame(20000)),false);
 assert.equal(m.push('user1',frame(1000)),true);assert.equal(m.push('user2',frame(1000)),true);assert.equal(m.push('bot2',frame(1000)),true);
 assert.equal(m.next().readInt16LE(),1732);assert.deepEqual(m.next(),SILENCE);
 m.push('bot2',frame(3000));m.remove('bot2');assert.deepEqual(m.next(),SILENCE);
});
test('mixing never wraps signed PCM',()=>{
 assert.equal(mix([frame(32767),frame(32767)]).readInt16LE(),32767);
 assert.equal(mix([frame(-32768),frame(-32768)]).readInt16LE(),-32768);
});
test('requires explicit consent, IDs, and both selected audio devices',()=>{
 const env={DISCORD_BOT_TOKEN:'test-only',DISCORD_GUILD_ID:'123456789012345678',DISCORD_CHANNEL_ID:'223456789012345678',ALLOWED_USER_IDS:'323456789012345678,423456789012345678',CONSENT_CONFIRMED:'yes',AUDIO_BACKEND:'pulse',CAPTURE_DEVICE:'dot_bridge_out.monitor',PLAYBACK_DEVICE:'dot_bridge_in'};
 assert.equal(config(env).allowed.size,2);
 for(const field of ['CONSENT_CONFIRMED','ALLOWED_USER_IDS','CAPTURE_DEVICE','PLAYBACK_DEVICE','DISCORD_BOT_TOKEN','DISCORD_CHANNEL_ID'])assert.throws(()=>config({...env,[field]:''}));
});
test('installed voice runtime includes DAVE and Opus codecs; PCM roundtrip works',async()=>{
 const report=generateDependencyReport();assert.match(report,/@snazzah\/davey: \d/);assert.match(report,/opusscript: \d/);
 const encoder=new prism.opus.Encoder({rate:48000,channels:2,frameSize:960});
 const decoder=new prism.opus.Decoder({rate:48000,channels:2,frameSize:960});
 // Synthetic arithmetic samples only for checking the codec. Not a recording.
 const pcm=Buffer.alloc(FRAME_BYTES);for(let i=0;i<960;i++){const value=(i%64)*150-4800;pcm.writeInt16LE(value,i*4);pcm.writeInt16LE(value,i*4+2);}
 const chunks=[];decoder.on('data',d=>chunks.push(d));encoder.pipe(decoder);encoder.end(pcm);await once(decoder,'end');
 assert.equal(Buffer.concat(chunks).length,FRAME_BYTES);
});
