import express from 'express';
import helmet from 'helmet';
import twilio from 'twilio';
import { WebSocketServer } from 'ws';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBridge } from './bridge.mjs';

const root=dirname(fileURLToPath(import.meta.url));
const terminal=new Set(['completed','failed','canceled','no-answer','busy']);
const code=()=>randomBytes(32).toString('hex');
const digest=x=>createHash('sha256').update(x).digest();
const validSid=(s,prefix)=>typeof s==='string'&&s.startsWith(prefix)&&/^[a-f0-9]{32}$/i.test(s.slice(2));
const later=(cb,ms)=>setTimeout(cb,ms).unref();
const dbSession=30*86400000;

export function createRelay(env=process.env, adapters={}){
  const {TWILIO_ACCOUNT_SID:sid,TWILIO_AUTH_TOKEN:token,OPENAI_API_KEY:apiKey,DASHBOARD_PASSWORD:password}=env;
  const live=env.RELAY_MODE==='live';
  const url=(env.PUBLIC_URL||env.RENDER_EXTERNAL_URL)?.replace(/\/$/,'');
  if(live&&(!validSid(sid,'AC')||!token||!apiKey||!password||password.length<16||
      !url?.startsWith('https://')||new URL(url).origin!==url)){
    throw Error('Set an HTTPS origin, Twilio account SID and token, OpenAI key and dashboard password (minimum 16 characters).');
  }
  const client=live?(adapters.provider||twilio(sid,token,{timeout:4500,keepAlive:true})):null;
  const bridgeFactory=adapters.bridge||createBridge;
  const data=resolve(env.DATA_DIR||resolve(root,'data'));
  if(live&&!adapters.memory)mkdirSync(data,{recursive:true,mode:0o700});
  const db=new DatabaseSync(live&&!adapters.memory?resolve(data,'relay.sqlite'):':memory:');
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, data TEXT);
    CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY, created INTEGER, data TEXT);
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, expires INTEGER);
    CREATE INDEX IF NOT EXISTS date_order ON calls(created DESC);`);
  const known=db.prepare('SELECT data FROM calls WHERE id=?');
  const store=db.prepare('INSERT OR REPLACE INTO calls VALUES(?,?,?)');
  const load=id=>JSON.parse(known.get(id)?.data||'null');
  let settings=JSON.parse(db.prepare('SELECT data FROM settings WHERE id=1').get()?.data||'null')||
    {owner:env.OWNER_NAME||'the person you called',auto:true,instructions:'Take a message, confirm the important details, and ask when a callback would be convenient.'};
  const app=express(),server=createServer(app),ws=new WebSocketServer({noServer:true,maxPayload:64*1024,perMessageDeflate:false});
  const sessions=new Map(), watchers=new Set(),attempts=new Map();
  const persist=call=>{if(call.finished)savedHistory=null;store.run(call.id,call.created,JSON.stringify(call))};
  const changed=()=>{for(const w of watchers)w.write('data: update\n\n')};
  function auth(req){
    const id=req.headers.cookie?.match(/(?:^|;\s*)__Host-relay=([a-f0-9]{64})(?:;|$)/)?.[1];
    return id&&db.prepare('SELECT expires FROM sessions WHERE id=? AND expires>?').get(digest(id).toString('hex'),Date.now())?id:null;
  }
  const ping=setInterval(()=>{for(const w of watchers){if(!auth(w.req))w.end();else w.write(': keepalive\n\n')}},15000).unref();
  function visible(s){
    const c=s.call;
    return {id:c.id,from:c.from,status:c.status,connected:c.connected,accepted:s.accepted,consent:!!s.consent,last:c.messages.at(-1)?.text};
  }
  let savedHistory;
  function history(){
    if(savedHistory)return savedHistory;
    return savedHistory=db.prepare('SELECT data FROM calls ORDER BY created DESC').all().map(r=>JSON.parse(r.data))
      .filter(c=>c.finished&&c.started).map(({id,from,created,duration,recording,messages})=>({id,from,created,duration,recording,messages}));
  }
  app.disable('x-powered-by');
  app.use(helmet({contentSecurityPolicy:{directives:{'default-src':["'self'"],'script-src':["'self'"],'style-src':["'self'"],'upgrade-insecure-requests':live?[]:null}},strictTransportSecurity:live?undefined:false}));
  app.use(express.json({limit:'12kb'}),express.urlencoded({extended:false,limit:'32kb'}));
  app.get('/health',(_req,res)=>res.json({ok:true,mode:live?'live':'practice'}));
  app.get('/Relay.apk',(_req,res)=>res.download(resolve(root,'Relay.apk')));
  app.get('/favicon.ico',(_req,res)=>res.sendStatus(204));
  app.get('/Setup.html',(_req,res)=>{
    res.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    res.sendFile(resolve(root,'Setup.html'));
  });
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(req.method==='POST'&&(!req.is('application/json')||req.get('origin')!==url))
      return res.status(403).json({error:'Use the configured Relay address.'});
    next();
  });
  app.get('/api/session',(req,res)=>res.json({live,authenticated:!!auth(req)}));
  app.post('/api/login',(req,res)=>{
    if(!live)return res.sendStatus(404);
    const key=req.ip;
    let a=attempts.get(key);
    if(!a||a.until<=Date.now())attempts.set(key,a={count:0,until:Date.now()+60000});
    if(a.count>=10)return res.status(429).json({error:'Too many attempts. Try in one minute.'});
    if(typeof req.body?.password!=='string'||!timingSafeEqual(digest(req.body.password),digest(password))){
      a.count++;return res.status(401).json({error:'Check the dashboard password.'});
    }
    attempts.delete(key);
    const session=code();
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?)').run(digest(session).toString('hex'),Date.now()+dbSession);
    res.cookie('__Host-relay',session,{httpOnly:true,secure:true,sameSite:'strict',path:'/',maxAge:dbSession}).json({ok:true});
  });
  app.use('/api',(req,res,next)=>{
    req.session=auth(req);
    if(!req.session)return res.status(401).json({error:'Sign in to continue.'});
    next();
  });
  app.post('/api/logout',(req,res)=>{
    db.prepare('DELETE FROM sessions WHERE id=?').run(digest(req.session).toString('hex'));
    for(const w of watchers)if(w.req.session===req.session)w.end();
    res.clearCookie('__Host-relay',{httpOnly:true,secure:true,sameSite:'strict',path:'/'}).json({ok:true});
  });
  app.get('/api/events',(req,res)=>{
    res.set({'Content-Type':'text/event-stream','X-Accel-Buffering':'no','Cache-Control':'no-store, no-transform'});
    res.write('retry: 1200\ndata: connected\n\n');watchers.add(res);res.once('close',()=>watchers.delete(res));
  });
  app.get('/api/ring',(_req,res)=>res.json({calls:Array.from(sessions.values(),s=>({id:s.call.id,from:s.call.from,status:s.call.status}))}));
  app.get('/api/state',(_req,res)=>res.json({settings,active:Array.from(sessions.values(),visible),records:history()}));
  app.post('/api/settings',(req,res)=>{
    let {owner,instructions,auto}=req.body;
    if(typeof owner!=='string'||!owner.trim()||owner.length>50||typeof instructions!=='string'||instructions.length>1600||typeof auto!=='boolean')
      return res.status(400).json({error:'Enter your name and a short instruction.'});
    settings={owner:owner.trim(),instructions:instructions.trim(),auto};
    db.prepare('INSERT OR REPLACE INTO settings VALUES(1,?)').run(JSON.stringify(settings));changed();res.json({ok:true});
  });
  app.get('/api/audio/:id',async(req,res)=>{
    const call=load(req.params.id);
    if(!call?.finished||call.recording!=='ready'||!validSid(call.recSid,'RE'))return res.sendStatus(404);
    const headers={Authorization:'Basic '+Buffer.from(sid+':'+token).toString('base64')};
    if(/^bytes=\d+-\d*$/.test(req.get('range')||''))headers.Range=req.get('range');
    const source='https://api.twilio.com/2010-04-01/Accounts/'+sid+'/Recordings/'+call.recSid+'.mp3';
    const control=new AbortController();res.on('close',()=>control.abort());
    try{
      const response=await fetch(source,{headers,signal:AbortSignal.any([control.signal,AbortSignal.timeout(120000)])});
      if(!response.ok||!response.body)return res.sendStatus(response.status===404?404:502);
      res.status(response.status).type('audio/mpeg');
      for(const name of ['Content-Length','Content-Range','Accept-Ranges'])if(response.headers.has(name))res.set(name,response.headers.get(name));
      await pipeline(Readable.fromWeb(response.body),res);
    }catch{if(!res.headersSent&&!res.destroyed)res.sendStatus(502);else res.destroy()}
  });
  // Only the owner or a signed provider callback can change a call.
  // Keep terminal state durable so a delayed webhook cannot reopen a call.
  function save(s){persist(s.call);changed()}
  function releaseMedia(s){
    if(s.released)return;
    s.released=true;
    s.bridge?.close();
  }
  function finish(s,reason){
    const c=s.call;if(c.finished)return;
    clearTimeout(s.deadline);clearTimeout(s.retry);
    s.localClose=true;
    releaseMedia(s);
    c.finished=Date.now();c.reason=reason;c.status='ended';
    c.duration=c.duration||Math.max(0,Math.round((c.finished-(c.connected||c.started||c.finished))/1000));
    sessions.delete(c.id);save(s);
    if(c.recording==='pending')later(()=>reconcile(c.id),12000);
  }
  function closeLine(s,reason){
    const c=s.call;
    if(c.finished||c.status==='ending')return;
    c.status='ending';s.localClose=true;
    clearTimeout(s.deadline);clearTimeout(s.retry);
    releaseMedia(s);save(s);
    let attempts=0;
    async function attempt(){
      if(c.finished)return;
      try{
        const line=await client.calls(c.id).update({status:'completed'});
        if(terminal.has(line.status))return finish(s,reason);
      }catch{ /* The caller may already have hung up. Ask for the final state. */ }
      if(c.finished)return;
      try{
        const line=await client.calls(c.id).fetch();
        if(terminal.has(line.status))return finish(s,reason);
      }catch{}
      if(c.finished)return;
      if(++attempts<3){s.retry=later(attempt,attempts*350);return}
      c.status='unconfirmed';save(s);
    }
    void attempt();
  }
  function updateRecording(id,rid,status,duration){
    const s=sessions.get(id),c=s?.call||load(id);
    if(!c?.started||!validSid(rid,'RE')||c.recSid&&c.recSid!==rid||c.recording==='ready')return;
    c.recSid=rid;
    if(status==='completed'){c.recording='ready';c.duration=Number(duration)||c.duration}
    else if(['failed','absent','deleted'].includes(status))c.recording='failed';
    persist(c);changed();
  }
  async function reconcile(id,n=0){
    const c=load(id);if(c?.recording!=='pending')return;
    try{
      const list=await client.calls(id).recordings.list({limit:10});
      const r=list.find(x=>c.recSid?x.sid===c.recSid:x.source==='StartCallRecordingAPI');
      if(r){updateRecording(id,r.sid,r.status,r.duration);if(r.status==='completed')return}
    }catch{}
    if(n<4)return later(()=>reconcile(id,n+1),15000*(n+1));
    const latest=load(id);
    if(latest?.recording==='pending'){latest.recording='failed';persist(latest);changed()}
  }
  async function record(c){
    try{
      const r=await client.calls(c.id).recordings.create({recordingChannels:'mono',recordingTrack:'both',trim:'do-not-trim',
        recordingStatusCallback:url+'/voice/recording',recordingStatusCallbackMethod:'POST',recordingStatusCallbackEvent:['completed','absent']});
      updateRecording(c.id,r.sid,r.status,r.duration);
    }catch{
      // A timed out POST may have reached Twilio. Do not create a second recording.
      console.warn('Recording start unconfirmed. Will reconcile when the call ends.');
    }
  }
  app.post('/api/calls/:id/:action',(req,res)=>{
    const s=sessions.get(req.params.id);
    if(!s||s.call.finished)return res.status(409).json({error:'This call has already ended.'});
    if(req.params.action==='connect'){
      if(s.call.status==='ringing'){s.accepted=true;changed()}
    }else if(req.params.action==='end')closeLine(s,'owner');
    else return res.sendStatus(404);
    res.json({ok:true});
  });
  const voice=()=>new twilio.twiml.VoiceResponse();
  const xml=(res,v)=>res.type('text/xml').send(v.toString());
  function goodbye(res,words){
    const v=voice();if(words)v.say(words);v.hangup();return xml(res,v);
  }
  function signed(req,uri,body){
    const sig=req.headers['x-twilio-signature'];
    return live&&typeof sig==='string'&&twilio.validateRequest(token,sig,uri,body);
  }
  app.use('/voice',(req,res,next)=>{
    if(!live||req.method!=='POST'||req.body?.AccountSid!==sid||!validSid(req.body?.CallSid,'CA')||!signed(req,url+req.originalUrl,req.body))return res.sendStatus(403);
    next();
  });
  app.post('/voice/incoming',(req,res)=>{
    const {CallSid:id,From:from}=req.body;
    let s=sessions.get(id);
    if(!s){
      if(load(id))return goodbye(res);
      const call={id,from:from||'Unknown caller',created:Date.now(),status:'ringing',messages:[],duration:0};
      s={call,settings:{...settings},accepted:false};
      sessions.set(id,s);
      s.deadline=later(()=>closeLine(s,'consent_timeout'),35000);save(s);
    }
    if(s.consent)return route(s,res);
    if(s.call.status!=='ringing')return goodbye(res);
    const v=voice();
    const g=v.gather({input:'dtmf',numDigits:1,timeout:8,method:'POST',action:url+'/voice/consent',actionOnEmptyResult:true});
    g.say('You have reached Relay, an AI assistant for '+s.settings.owner+'. Press 1 to agree to recording and transcription and continue. Otherwise please hang up.');
    v.hangup();return xml(res,v);
  });
  function route(s,res){
    if(!s||!s.consent||s.call.finished||s.localClose)return goodbye(res);
    const c=s.call,v=voice();
    if(!s.accepted&&!s.settings.auto){
      if(Date.now()-s.consent>=30000){
        finish(s,'unanswered');return goodbye(res,'No one is available right now. Goodbye.');
      }
      if(!s.announced){v.say('One moment while I connect you.');s.announced=true}
      v.pause({length:1});v.redirect({method:'POST'},url+'/voice/wait');
      return xml(res,v);
    }
    if(!s.bridge){
      clearTimeout(s.deadline);s.accepted=true;c.status='connecting';c.started=Date.now();c.recording='pending';s.key=code();
      save(s);
      s.bridge=bridgeFactory({
        apiKey,owner:s.settings.owner,instructions:s.settings.instructions,model:env.REALTIME_MODEL||undefined,
        voice:env.REALTIME_VOICE||undefined,transcriptionModel:env.TRANSCRIPTION_MODEL||undefined,
        onReady(){
          if(s.localClose||c.finished)return;
          c.status='connected';c.connected=Date.now();save(s);
          s.deadline=later(()=>closeLine(s,'limit'),60000*(Number(env.MAX_MINUTES)||30));
        },
        onMessage(m){
          if(c.finished)return;
          const item={...m,at:m.at+Math.max(0,(c.connected||c.started)-c.started)};
          const index=c.messages.findIndex(x=>x.id===m.id);
          if(index<0)c.messages.push(item);else c.messages[index]=item;
          c.messages.sort((a,b)=>a.at-b.at);save(s);
        },
        onEnd(reason){
          if(!s.localClose&&!c.finished){
            if(reason!=='remote_end')console.warn('Voice session ended early',reason);
            closeLine(s,reason);
          }
        }
      });
      void record(c);
    }
    const stream=v.connect().stream({url:url.replace(/^https:/,'wss:')+'/media'});
    stream.parameter({name:'ticket',value:s.key});
    v.hangup();return xml(res,v);
  }
  app.post('/voice/consent',(req,res)=>{
    const s=sessions.get(req.body.CallSid);
    if(!s||s.localClose)return goodbye(res);
    if(!s.consent){
      if(req.body.Digits!=='1'){finish(s,'declined');return goodbye(res,'Goodbye.')}
      clearTimeout(s.deadline);s.consent=Date.now();s.deadline=later(()=>closeLine(s,'timeout'),38000);changed();
    }
    return route(s,res);
  });
  app.post('/voice/wait',(req,res)=>route(sessions.get(req.body.CallSid),res));
  app.post('/voice/status',(req,res)=>{
    const s=sessions.get(req.body.CallSid);
    if(s&&terminal.has(req.body.CallStatus))finish(s,req.body.CallStatus);
    res.sendStatus(204);
  });
  app.post('/voice/recording',(req,res)=>{
    const {CallSid,RecordingSid,RecordingStatus,RecordingDuration}=req.body;
    updateRecording(CallSid,RecordingSid,RecordingStatus,RecordingDuration);res.sendStatus(204);
  });
  server.on('upgrade',(req,socket,head)=>{
    if(!live||req.url!=='/media'||![url,url.replace(/^https:/,'wss:')].some(origin=>['/media','/media/'].some(path=>signed(req,origin+path,{})))){
      socket.destroy();return;
    }
    ws.handleUpgrade(req,socket,head,phone=>{
      const timeout=later(()=>phone.terminate(),4000);
      phone.on('error',()=>{});phone.once('close',()=>clearTimeout(timeout));
      function start(raw){
        try{
          const msg=JSON.parse(raw.toString());
          if(msg.event==='connected')return;
          const a=msg.start,s=sessions.get(a?.callSid);
          if(msg.event!=='start'||a?.accountSid!==sid||s?.call.status!=='connecting'||!s.key||s.attached||
             s.key!==a.customParameters?.ticket||!a.streamSid)return phone.terminate();
          s.attached=true;clearTimeout(timeout);phone.off('message',start);s.bridge.attach(phone,a);
        }catch{phone.terminate()}
      }
      phone.on('message',start);
    });
  });
  if(live){
    for(const r of db.prepare('SELECT data FROM calls WHERE json_extract(data,\'$.finished\') IS NULL OR json_extract(data,\'$.recording\')=\'pending\'').all()){
      const call=JSON.parse(r.data);
      if(call.finished)later(()=>reconcile(call.id),1000);
      else{const s={call};sessions.set(call.id,s);closeLine(s,'restart')}
    }
  }
  app.use(express.static(resolve(root,'public'),{dotfiles:'deny'}));
  app.use((err,req,res,next)=>{
    if(res.headersSent)return next(err);
    const status=err.status>=400&&err.status<500?err.status:500;
    res.status(status).json({error:status===404?'File unavailable.':'Unable to complete request.'});
  });
  server.on('close',()=>{clearInterval(ping);ws.close()});
  return {server,stop(){
    for(const s of sessions.values())closeLine(s,'shutdown');
    for(const w of watchers)w.end();
    server.close();
  }};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const relay=createRelay();
  const port=Number(process.env.PORT)||3030,host=process.env.HOST||'127.0.0.1';
  relay.server.listen(port,host,()=>console.log('Relay '+(process.env.RELAY_MODE==='live'?'live':'practice')+' server on '+host+':'+port));
  for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>relay.stop());
}
