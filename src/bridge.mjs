import { Client, Events, GatewayIntentBits, ChannelType } from 'discord.js';
import { joinVoiceChannel, entersState, VoiceConnectionStatus, createAudioPlayer, AudioPlayerStatus, createAudioResource, StreamType, EndBehaviorType, NoSubscriberBehavior } from '@discordjs/voice';
import { Readable } from 'node:stream';
import prism from 'prism-media';
import {config} from './config.mjs';
import {Frames,Mixer,Pacer,SILENCE,FRAME_BYTES} from './audio.mjs';
import {devices} from './devices.mjs';
import {TaggedMixer,synthLabels,labelFor} from './speaker-tags.mjs';
import {VoiceGate,ReceiveGate} from './voice-gate.mjs';
import {SpeechFloor} from './floor.mjs';

let cfg;try{cfg=config();}catch(e){console.error(e.message);process.exit(1);}
const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildVoiceStates]});
let voice,player,audio,timer,statsTimer,receiveTimer,mixer,source,closing=false,framesSent=0,framesReceived=0;
const receiveStats=new Map();
const floor=new SpeechFloor({quietMs:cfg.floorHoldMs,maxWaitMs:cfg.floorMaxWaitMs,turnMs:cfg.floorTurnMs,enabled:cfg.floorEnabled});
const capture=new Frames(8),subscriptions=new Map();
function stop(reason,code=0){
  if(closing)return;closing=true; console.log(`Bridge beendet: ${reason}`);
  clearInterval(timer);clearInterval(statsTimer);clearInterval(receiveTimer);capture.clear();mixer?.clear();floor.clear();
  for(const entry of subscriptions.values()){entry.stream.destroy();entry.decoder.destroy();}subscriptions.clear();
  player?.stop(true);source?.destroy();audio?.close();
  if(voice&&voice.state.status!==VoiceConnectionStatus.Destroyed)voice.destroy();client.destroy();process.exitCode=code;
}
process.on('SIGINT',()=>stop('Strg+C'));process.on('SIGTERM',()=>stop('Signal'));
client.on('error',()=>stop('Discord-Verbindung fehlgeschlagen.',1));
client.on(Events.VoiceStateUpdate,(from,to)=>{
  if(!voice||closing)return;
  const id=to.id;
  if(id===client.user.id&&to.channelId!==cfg.channel){stop('Bot hat den vereinbarten Sprachkanal verlassen.',1);return;}
  if(to.channelId===cfg.channel&&id!==client.user.id&&!cfg.allowed.has(id)){stop('Nicht freigegebener Teilnehmer im Sprachkanal. Audio gestoppt.',1);return;}
  if(from.channelId===cfg.channel&&to.channelId!==cfg.channel){mixer?.remove(id);const sub=subscriptions.get(id);if(sub){sub.stream.destroy();sub.decoder.destroy();subscriptions.delete(id);}}
});
client.once(Events.ClientReady,async()=>{
  try{
    const channel=await client.channels.fetch(cfg.channel);
    if(!channel||channel.type!==ChannelType.GuildVoice||channel.guildId!==cfg.guild)throw new Error('Nur der ausdrücklich konfigurierte normale Sprachkanal ist erlaubt.');
    const me=client.user.id;
    if([...channel.members.keys()].some(id=>id!==me&&!cfg.allowed.has(id)))throw new Error('Nicht freigegebene Teilnehmer im Sprachkanal.');
    mixer=cfg.speakerTags?new TaggedMixer(cfg.allowed,me,synthLabels(cfg.allowed,cfg.speakerLabels),id=>console.log(`Sprecherwechsel: ${labelFor(id,cfg.speakerLabels)} (${id})`)):new Mixer(cfg.allowed,me,60); // Room for speech held back until it was confirmed.
    voice=joinVoiceChannel({channelId:channel.id,guildId:channel.guildId,adapterCreator:channel.guild.voiceAdapterCreator,selfDeaf:false,selfMute:false});
    voice.on('error',()=>stop('Discord-Sprachverbindung fehlgeschlagen.',1));
    await entersState(voice,VoiceConnectionStatus.Ready,30000);
    if(closing)return;
    if([...channel.members.keys()].some(id=>id!==me&&!cfg.allowed.has(id)))throw new Error('Nicht freigegebener Teilnehmer ist beigetreten.');
    voice.on(VoiceConnectionStatus.Disconnected,()=>stop('Sprachverbindung getrennt; bewusst kein unbeaufsichtigter Reconnect.',1));
    audio=devices(cfg,reason=>stop(reason,1));
    let audioReady=false;
    audio.capture.on('data',chunk=>{if(!closing&&audioReady)capture.push(chunk);});
    audio.capture.on('error',()=>stop('Audioaufnahme unterbrochen.',1));
    await audio.ready;
    if(closing)return;
    capture.clear();audioReady=true;
    const receive=voice.receiver;
    function subscribeSpeaker(id){
      if(closing||!mixer.accepts(id)||subscriptions.has(id)||!channel.members.has(id))return;
      try{
        // Subscribe even if the participant was already speaking when we joined.
        // Older peer bridges can send continuous silence without a new speaking event.
        const stream=receive.subscribe(id,{end:{behavior:EndBehaviorType.Manual}});
        const decoder=new prism.opus.Decoder({rate:48000,channels:2,frameSize:960});
        const gate=new ReceiveGate({bargeInMs:cfg.bargeInMs});
        const entry={stream,decoder};subscriptions.set(id,entry);
        const stats=receiveStats.get(id)||{decode:0,voice:0,errors:0};receiveStats.set(id,stats);
        let closed=false;
        function cleanup(error=false){if(closed)return;closed=true;if(error)stats.errors++;if(subscriptions.get(id)===entry)subscriptions.delete(id);stream.unpipe(decoder);stream.destroy();decoder.destroy();}
        stream.on('error',()=>cleanup(true));decoder.on('error',()=>cleanup(true));decoder.on('end',()=>cleanup());stream.on('close',()=>cleanup());
        decoder.on('data',pcm=>{if(closing)return;for(let off=0;off+FRAME_BYTES<=pcm.length;off+=FRAME_BYTES){
          stats.decode++;const frame=Buffer.from(pcm.subarray(off,off+FRAME_BYTES));const frames=gate.next(frame,floor.assistantActive());if(frames.length)floor.remoteSpeech();
          for(const frame of frames)if(mixer.push(id,frame)){framesReceived++;stats.voice++;}
        }});
        stream.pipe(decoder);
      }catch{const stats=receiveStats.get(id)||{decode:0,voice:0,errors:0};stats.errors++;receiveStats.set(id,stats);}
    }
    receive.speaking.on('start',subscribeSpeaker);
    function refreshReceivers(){for(const id of channel.members.keys())subscribeSpeaker(id);}
    refreshReceivers();receiveTimer=setInterval(refreshReceivers,1000);
    // No constant silent Opus stream: create a resource only for audible Dot speech.
    const gate=new VoiceGate({threshold:cfg.vadThreshold});
    player=createAudioPlayer({behaviors:{noSubscriber:NoSubscriberBehavior.Pause}});
    player.on('error',()=>stop('Discord-Audioausgabe fehlgeschlagen.',1));
    // Never keep feeding a stream the player has already given up on.
    player.on('stateChange',(_,state)=>{if(state.status===AudioPlayerStatus.Idle&&source){source=null;floor.interrupted();}});
    voice.subscribe(player);
    const pacer=new Pacer();
    function tick(){
      floor.enqueue(gate.next(capture.shift()||SILENCE));
      const decision=floor.next();
      if(decision.start){
        source?.destroy();source=new Readable({read(){},highWaterMark:FRAME_BYTES*8});
        for(const frame of decision.frames){source.push(frame);framesSent++;}
        player.play(createAudioResource(source,{inputType:StreamType.Raw}));
      }else if(decision.stop){
        source?.push(null);source=null; // EOF lets Discord's player perform its usual silence padding and go idle.
      }else if(source){
        for(const frame of decision.frames)if(source.readableLength<FRAME_BYTES*8){source.push(frame);framesSent++;}
      }
      const incoming=mixer.next();
      // Do not queue unbounded old audio if the local device cannot keep up.
      if(!audio.playback.writableNeedDrain&&audio.playback.writableLength<FRAME_BYTES*3)audio.playback.write(incoming);
    }
    timer=setInterval(()=>{for(let n=pacer.ticks();n>0&&!closing;n--)tick();},10);
    statsTimer=setInterval(()=>{console.log(`Audioframes (10s): Dot→Discord ${framesSent}, Discord→Dot ${Math.round(framesReceived)}, verworfen ${capture.dropped}, Gesprächsqueue ${floor.dropped}`);for(const [id,st] of receiveStats){console.log(`Empfang ${labelFor(id,cfg.speakerLabels)}: PCM ${st.decode}, Sprache ${st.voice}, Fehler ${st.errors}`);st.decode=0;st.voice=0;st.errors=0;}framesSent=0;framesReceived=0;capture.dropped=0;},10000);
    console.log(`Verbunden als ${client.user.username}. Nur freigegebene Teilnehmer werden weitergeleitet. Strg+C trennt den Bot.`);
  }catch(e){stop(e.message?.replaceAll(cfg.token,'[redacted]')||'Verbindung fehlgeschlagen.',1);}
});
try{await client.login(cfg.token);}catch{stop('Bot-Anmeldung fehlgeschlagen. Token und Netzwerk lokal prüfen.',1);}
