import {parseLabels} from "./speaker-tags.mjs";
export function config(env=process.env){
  const id=(key)=>{const value=env[key]?.trim();if(!/^\d{17,20}$/.test(value||''))throw new Error(`${key} muss eine Discord-ID sein.`);return value;};
  if(env.CONSENT_CONFIRMED!=='yes')throw new Error('CONSENT_CONFIRMED=yes erst setzen, wenn alle Teilnehmer der Weiterleitung an die Dots zugestimmt haben.');
  const token=env.DISCORD_BOT_TOKEN?.trim();if(!token||token==='REPLACE_ME')throw new Error('DISCORD_BOT_TOKEN fehlt. Nur Bot-Token verwenden, niemals Nutzer-Token.');
  const allowed=new Set((env.ALLOWED_USER_IDS||'').split(',').map(s=>s.trim()).filter(Boolean));
  if(allowed.size<1||allowed.size>16||[...allowed].some(v=>!/^\d{17,20}$/.test(v)))throw new Error('ALLOWED_USER_IDS muss die explizit erlaubten Teilnehmer- und anderen Bot-IDs enthalten.');
  const backend=env.AUDIO_BACKEND|| (process.platform==='win32'?'windows':'pulse');
  if(!['pulse','pipewire','windows'].includes(backend))throw new Error('AUDIO_BACKEND muss pulse, pipewire oder windows sein.');
  const input=env.CAPTURE_DEVICE?.trim(),output=env.PLAYBACK_DEVICE?.trim();
  if(!input||!output)throw new Error('CAPTURE_DEVICE und PLAYBACK_DEVICE ausdrücklich setzen (keine Standard-Mikrofone).');
  const floorHoldMs=Number(env.FLOOR_HOLD_MS||350);if(!Number.isFinite(floorHoldMs)||floorHoldMs<100||floorHoldMs>2000)throw Error('FLOOR_HOLD_MS muss zwischen 100 und 2000 liegen.');
  const ms=(key,fallback,min,max)=>{const value=Number(env[key]||fallback);if(!Number.isFinite(value)||value<min||value>max)throw Error(`${key} muss zwischen ${min} und ${max} liegen.`);return value;};
  const floorMaxWaitMs=ms('FLOOR_MAX_WAIT_MS',1200,0,5000),floorTurnMs=ms('FLOOR_TURN_MS',900,200,3000),bargeInMs=ms('BARGE_IN_MS',400,100,2000);
  const floorEnabled=env.FLOOR_ENABLED!=='no';
  const vadThreshold=Number(env.DOT_VAD_RMS||80);if(!Number.isFinite(vadThreshold)||vadThreshold<10||vadThreshold>5000)throw Error('DOT_VAD_RMS muss zwischen 10 und 5000 liegen.');
  const speakerTags=env.SPEAKER_TAGS==='yes',speakerLabels=parseLabels(env.SPEAKER_LABELS||'',allowed);
  return {floorHoldMs,floorMaxWaitMs,floorTurnMs,bargeInMs,floorEnabled,vadThreshold,speakerTags,speakerLabels,token,guild:id('DISCORD_GUILD_ID'),channel:id('DISCORD_CHANNEL_ID'),allowed,backend,input,output,python:env.PYTHON|| (process.platform==='win32'?'.venv\\Scripts\\python.exe':'.venv/bin/python')};
}
