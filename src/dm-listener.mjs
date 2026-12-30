// Tells when a direct message may have arrived. Reading stays with DirectMessages.check(),
// so messages from before the start are found too and none is delivered twice.
import {Client,Events,GatewayIntentBits,Partials} from 'discord.js';

// Calls onSignal for each direct message and after every (re)connect, onLost when the listener is gone for good.
export function listen(token,{onSignal,onLost},client=new Client({intents:[GatewayIntentBits.DirectMessages],partials:[Partials.Channel]})){
  let closed=false;
  const lost=()=>{if(!closed)onLost();};
  client.on(Events.MessageCreate,message=>{if(!message.inGuild()&&!message.author.bot)onSignal();});
  client.on(Events.ShardReady,()=>onSignal());client.on(Events.ShardResume,()=>onSignal());
  client.on(Events.Error,()=>{}); // discord.js reconnects by itself.
  client.on(Events.Invalidated,lost);
  client.login(token).catch(lost);
  return async()=>{closed=true;await client.destroy();};
}

// Resolves with true as soon as check() has delivered messages, with false after timeoutMs.
export async function waitForMessages({check,startListener,timeoutMs,safetyMs=300000,retryMs=20000}){
  const deadline=Date.now()+timeoutMs;let wake=()=>{},signalled=false,listening=true,problem;
  const close=startListener({
    onSignal:()=>{signalled=true;wake();},
    onLost:()=>{listening=false;signalled=true;wake();}, // From now on look regularly instead.
  });
  try{
    for(;;){
      signalled=false;problem=null;
      try{if(await check())return true;}
      catch(e){if(!e.temporary)throw e;problem=e;} // Short outages must not end the wait.
      const left=deadline-Date.now();
      if(left<=0)break;
      if(signalled&&!problem)continue;
      const pause=Math.min(left,listening&&!problem?safetyMs:retryMs);
      await new Promise(done=>{const timer=setTimeout(done,pause);wake=()=>{clearTimeout(timer);done();};});
      wake=()=>{};
    }
  }finally{await close();}
  if(problem)throw problem;
  return false;
}
