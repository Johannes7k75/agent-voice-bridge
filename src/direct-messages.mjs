// Direct messages to the Claude bot: read new ones, answer the sender with a status.
// Plain web requests, so it works without a voice call and next to a running bridge.
import {readFileSync,writeFileSync,renameSync,rmSync} from 'node:fs';
import {parseLabels} from './speaker-tags.mjs';

const API='https://discord.com/api/v10',PAGE=100,MAX_LENGTH=2000,KEEP_RECORDS=500;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const byId=(a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1;
const STATUS={started:'Ich arbeite jetzt dran.',update:'',done:'Fertig.',failed:'Hat nicht geklappt.'};

export function dmConfig(env){
  const token=env.DISCORD_BOT_TOKEN?.trim();if(!token||token==='REPLACE_ME')throw Error('DISCORD_BOT_TOKEN fehlt in .env.claude.');
  const list=key=>(env[key]||'').split(',').map(s=>s.trim()).filter(Boolean);
  const people=parseLabels(env.SPEAKER_LABELS||'',new Set(list('ALLOWED_USER_IDS')));
  if(!people.size)throw Error('SPEAKER_LABELS muss die Personen enthalten, deren Direktnachrichten gelesen werden.');
  // Its own list on purpose: being allowed in the voice channel does not allow giving Claude work.
  const mayAssign=new Set(list('DM_TASK_USER_IDS'));
  if([...mayAssign].some(id=>!people.has(id)))throw Error('DM_TASK_USER_IDS darf nur IDs enthalten, die auch in SPEAKER_LABELS stehen.');
  return {token,people,mayAssign};
}

export function discordApi(token,{fetch=globalThis.fetch,pause=sleep}={}){
  // Only calls that are safe to repeat are repeated, otherwise a message could be sent twice.
  return async function call(method,path,body,{repeat=method==='GET'}={}){
    for(let attempt=1;;attempt++){
      let response,data;
      try{
        response=await fetch(API+path,{method,signal:AbortSignal.timeout(20000),headers:{Authorization:`Bot ${token}`,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
        data=await response.json();
      }catch{response=null;}
      if(response?.ok&&data)return data;
      if(response?.status===429&&attempt<=5){await pause(((data?.retry_after??5)+0.5)*1000);continue;}
      const temporary=!response||response.ok||response.status===429||response.status>=500;
      if(temporary&&repeat&&attempt<3){await pause(attempt*1000);continue;}
      const reason=response?`HTTP ${response.status}${data?.message?`, ${data.message}`:''}`:'keine Verbindung';
      throw Object.assign(Error(`Discord: ${method} nicht möglich (${reason}).`),{temporary});
    }
  };
}

// The state holds IDs only, no message text.
export class DmState{
  constructor(path){this.path=path;this.lock=`${path}.lock`;}
  read(){
    let text;try{text=readFileSync(this.path,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
    return {channels:{},cursors:{},messages:{},...(text?JSON.parse(text):{})};
  }
  write(state){
    const ids=Object.keys(state.messages).sort((a,b)=>BigInt(a)<BigInt(b)?-1:1);
    for(const id of ids.slice(0,-KEEP_RECORDS))delete state.messages[id];
    writeFileSync(`${this.path}.tmp`,JSON.stringify(state),{mode:0o600});renameSync(`${this.path}.tmp`,this.path);
  }
  // Several Claude sessions can run at once; each message must reach only one of them.
  async exclusive(work,{waitMs=300000}={}){
    const deadline=Date.now()+waitMs;
    for(;;){
      try{writeFileSync(this.lock,String(process.pid),{flag:'wx',mode:0o600});break;}
      catch(e){if(e.code!=='EEXIST')throw e;}
      if(this.#abandoned()){rmSync(this.lock,{force:true});continue;}
      if(Date.now()>deadline)throw Error('Eine andere Sitzung liest gerade Direktnachrichten und wird nicht fertig.');
      await sleep(200);
    }
    try{return await work();}finally{rmSync(this.lock,{force:true});}
  }
  #abandoned(){
    let pid;try{pid=Number(readFileSync(this.lock,'utf8'));}catch{return false;}
    if(!pid)return false; // Just being written.
    try{process.kill(pid,0);return false;}catch(e){return e.code==='ESRCH';}
  }
}

export class DirectMessages{
  constructor({cfg,call,state,transcribe}){Object.assign(this,{cfg,call,state,transcribe});}

  // Passes every new message to onMessage once, oldest first. Returns how many there were.
  check(onMessage){
    return this.state.exclusive(async()=>{
      const state=this.state.read();let count=0;
      for(const [user,name] of this.cfg.people){
        const channel=state.channels[user]??=(await this.call('POST','/users/@me/channels',{recipient_id:user},{repeat:true})).id;
        for(const message of await this.#unread(channel,state.cursors[user])){
          if(message.author.id===user&&[0,19].includes(message.type)){
            await onMessage(await this.#describe(message,user,name));count++;
            state.messages[message.id]={user,channel};
          }
          // Only after it was handed over: a crash repeats a message instead of losing it.
          state.cursors[user]=message.id;this.state.write(state);
        }
        state.cursors[user]??='0';
      }
      this.state.write(state);return count;
    });
  }

  async #unread(channel,cursor){
    if(!cursor){
      // First look: everything since the bot last wrote, older messages count as dealt with.
      const recent=(await this.call('GET',`/channels/${channel}/messages?limit=${PAGE}`)).sort(byId);
      // The bot's own message stays in, so that the cursor moves up to it.
      return recent.slice(Math.max(recent.findLastIndex(m=>m.author.bot),0));
    }
    const all=[];
    for(let after=cursor;;after=all.at(-1).id){
      const page=(await this.call('GET',`/channels/${channel}/messages?limit=${PAGE}&after=${after}`)).sort(byId);
      all.push(...page);if(page.length<PAGE)return all;
    }
  }

  async #describe(message,user,name){
    const result={id:message.id,from:name,mayAssignWork:this.cfg.mayAssign.has(user),time:message.timestamp,text:message.content||''};
    if(message.referenced_message)result.inReplyTo={from:message.referenced_message.author.id===user?name:'Bot',text:(message.referenced_message.content||'').slice(0,300)};
    const forwarded=(message.message_snapshots||[]).map(s=>s.message);
    if(forwarded.length)result.forwarded=forwarded.map(m=>m.content||'');
    result.attachments=[];
    for(const file of [message,...forwarded].flatMap(m=>m.attachments||[])){
      const entry={name:file.filename,type:file.content_type||'unbekannt',bytes:file.size,url:file.url};
      if(file.content_type?.startsWith('audio/')){
        try{entry.transcript=await this.transcribe(file);}catch(e){entry.transcriptError=e.message;}
      }
      result.attachments.push(entry);
    }
    return result;
  }

  // The recipient always comes from a message that was read, never from the caller.
  status(id,status,note=''){
    if(!Object.hasOwn(STATUS,status))throw Error(`Status muss einer von ${Object.keys(STATUS).join(', ')} sein.`);
    const content=[STATUS[status],note.trim()].filter(Boolean).join(' ');
    if(!content)throw Error('update braucht einen Text.');
    if(content.length>MAX_LENGTH)throw Error(`Der Text ist zu lang (${content.length} von höchstens ${MAX_LENGTH} Zeichen).`);
    return this.state.exclusive(async()=>{
      const state=this.state.read(),record=Object.hasOwn(state.messages,id)?state.messages[id]:null;
      if(!record)throw Error('Diese Nachricht wurde nicht mit check oder wait gelesen.');
      if(!this.cfg.mayAssign.has(record.user))throw Error(`${this.cfg.people.get(record.user)||'Diese Person'} steht nicht in DM_TASK_USER_IDS. Es wurde nichts gesendet.`);
      const finished=['done','failed'].includes(record.status);
      if(status!=='update'&&(finished||record.status===status))throw Error(`Für diese Nachricht wurde schon „${record.status}“ gemeldet. Es wurde nichts gesendet.`);
      await this.call('POST',`/channels/${record.channel}/messages`,{content,message_reference:{message_id:id,fail_if_not_exists:false},allowed_mentions:{parse:[]}});
      if(status!=='update'){record.status=status;this.state.write(state);}
      return {to:this.cfg.people.get(record.user),content};
    });
  }
}
