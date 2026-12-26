import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import twilio from 'twilio';
import WebSocket from 'ws';
import {createRelay} from '../server.mjs';
const sid='AC'+'1'.repeat(32),id='CA'+'2'.repeat(32),rid='RE'+'3'.repeat(32);
const origin='https://test.example.org',password='test-only-password-never-deploy',token='local-test';
async function fixture(t,options={}){
  let callbacks,posts=0,hangups=0,bridges=0,closed=0,attached=0;
  const provider={calls(){return {
    recordings:{async create(arg){posts++;assert.equal(arg.recordingTrack,'both');return {sid:rid,status:'in-progress'}}},
    async update(){hangups++;return options.hangup?options.hangup():{status:'completed'}},
    async fetch(){return {status:'in-progress'}}
  }}};
  const relay=createRelay({PUBLIC_URL:origin,RELAY_MODE:'live',TWILIO_ACCOUNT_SID:sid,TWILIO_AUTH_TOKEN:token,OPENAI_API_KEY:'test',DASHBOARD_PASSWORD:password},{
    provider,memory:true,bridge(c){callbacks=c;bridges++;let peer;return {attach(ws){attached++;peer=ws;c.onReady()},close(){closed++;peer?.close()}}}
  });
  relay.server.listen(0,'127.0.0.1');await once(relay.server,'listening');
  t.after(()=>relay.stop());
  const base='http://127.0.0.1:'+relay.server.address().port;
  let cookie='';
  const api=(p,body)=>fetch(base+'/api/'+p,{headers:{cookie,origin,'Content-Type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
  const state=async()=>(await api('state')).json();
  async function callback(p,fields={},valid=true){
    const data={AccountSid:sid,CallSid:id,From:'+12025550133',...fields};
    return fetch(base+'/voice/'+p,{method:'POST',body:new URLSearchParams(data),headers:{'x-twilio-signature':valid?twilio.getExpectedTwilioSignature(token,origin+'/voice/'+p,data):'invalid'}});
  }
  assert.equal((await api('state')).status,401);
  const login=await api('login',{password});
  assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];
  return {api,state,callback,base,control:a=>api('calls/'+id+'/'+a,{}),c:()=>callbacks,stats:()=>({posts,hangups,bridges,closed,attached})};
}
test('Unauthenticated requests and calls without consent cannot start media or recording',async t=>{
  const x=await fixture(t);
  assert.equal((await x.callback('incoming',{},false)).status,403);
  assert.equal((await x.state()).active.length,0);
  const response=await (await x.callback('incoming')).text();
  assert.match(response,/Gather/);assert.match(response,/Press 1/);
  await x.control('connect');
  assert.match(await (await x.callback('wait')).text(),/Hangup/);
  assert.match(await (await x.callback('consent',{Digits:'2'})).text(),/Hangup/);
  await x.callback('consent',{Digits:'1'});
  assert.equal(x.stats().bridges,0);assert.equal(x.stats().posts,0);
  assert.deepEqual((await x.state()).records,[]);
});
test('Auto answer, repeated consent and an authenticated media socket open one bridge. Disconnect waits for the provider.',async t=>{
  let release;const ack=new Promise(resolve=>release=resolve);
  const x=await fixture(t,{hangup:()=>ack});
  await x.callback('incoming');
  const xml=await (await x.callback('consent',{Digits:'1'})).text();
  assert.match(xml,/wss:\/\/test.example.org\/media/);
  const ticket=xml.match(/name="ticket" value="([^"]+)"/)[1];
  await x.callback('consent',{Digits:'1'});assert.equal(x.stats().posts,1);assert.equal(x.stats().bridges,1);
  assert.equal((await x.state()).active[0].status,'connecting');
  function stream(value){
    const ws=new WebSocket(x.base.replace('http:','ws:')+'/media',{headers:{'x-twilio-signature':twilio.getExpectedTwilioSignature(token,origin+'/media',{})}});
    ws.on('open',()=>{ws.send(JSON.stringify({event:'connected'}));ws.send(JSON.stringify({event:'start',start:{accountSid:sid,callSid:id,streamSid:'MZ123',customParameters:{ticket:value}}}))});
    return ws;
  }
  await once(stream('bad'),'close');assert.equal(x.stats().attached,0);
  const peer=stream(ticket);await once(peer,'open');
  for(let n=0;n<20&&!x.stats().attached;n++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal((await x.state()).active[0].status,'connected');
  x.c().onMessage({id:'b',at:1500,role:'agent',text:'Hello.'});
  x.c().onMessage({id:'a',at:50,role:'caller',text:'Hi.'});
  await x.control('end');await x.control('end');
  assert.equal((await x.state()).active[0].status,'ending');assert.equal(x.stats().hangups,1);
  release({status:'completed'});
  await x.callback('recording',{RecordingSid:rid,RecordingDuration:'4',RecordingStatus:'completed'});
  const result=await x.state();
  assert.equal(result.active.length,0);assert.equal(result.records.length,1);
  assert.equal(result.records[0].recording,'ready');assert.equal(result.records[0].duration,4);
  assert.deepEqual(result.records[0].messages.map(m=>m.text),['Hi.','Hello.']);
  assert.equal(x.stats().closed,1);assert.equal((await x.control('connect')).status,409);
});
test('Manual connect accepts during hold, caller hangup flushes history and late events stay terminal',async t=>{
  const x=await fixture(t);
  await x.api('settings',{owner:'Sam',auto:false,instructions:'Take a message.'});
  await x.callback('incoming');
  const wait=await (await x.callback('consent',{Digits:'1'})).text();
  assert.match(wait,/Redirect/);assert.equal(x.stats().posts,0);
  await x.control('connect');await x.control('connect');
  assert.match(await (await x.callback('wait')).text(),/Stream/);
  x.c().onReady();
  await x.callback('recording',{RecordingSid:rid,RecordingStatus:'completed',RecordingDuration:'6'});
  await x.callback('status',{CallStatus:'completed'});
  await x.callback('incoming');await x.callback('wait');await x.callback('status',{CallStatus:'completed'});
  assert.equal((await x.state()).active.length,0);assert.equal((await x.state()).records[0].duration,6);
  assert.equal(x.stats().bridges,1);assert.equal(x.stats().closed,1);
  await x.api('logout',{});assert.equal((await x.api('ring')).status,401);
});
test('A dropped hangup request is retried without reopening the call',async t=>{
  let count=0;
  const x=await fixture(t,{hangup:async()=>{if(!count++)throw Error('network');return {status:'completed'}}});
  await x.callback('incoming');await x.control('end');
  assert.equal((await x.state()).active[0].status,'ending');
  await new Promise(resolve=>setTimeout(resolve,500));
  assert.equal((await x.state()).active.length,0);assert.equal(x.stats().hangups,2);
});
