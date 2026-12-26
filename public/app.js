'use strict';
const $ = selector => document.querySelector(selector);
const icons = {
  light:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5',
  dark:'M20.8 14.2A9 9 0 0 1 9.8 3.2a9 9 0 1 0 11 11Z',
  system:'M4 4h16a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2ZM12 17v4m-4 0h8',
  check:'m5 12 4 4L19 6',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  settings:'M10 2h4l.8 2.6 2 .9 2.6-1.1 2 3.5-2.1 2 .3 2.1-.3 2.1 2.1 2-2 3.5-2.6-1.1-2 .9L14 22h-4l-.8-2.6-2-.9-2.6 1.1-2-3.5 2.1-2-.3-2.1.3-2.1-2.1-2 2-3.5 2.6 1.1 2-.9z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  phone:'M6 3h2l2 5-2.4 2.4a15 15 0 0 0 6 6L16 14l5 2v3a2 2 0 0 1-2 2C10 21 3 14 3 5a2 2 0 0 1 2-2Z',
  end:'M3 17h4l1-5a20 20 0 0 1 8 0l1 5h4c2-4 0-6-2-7a16 16 0 0 0-14 0c-2 1-4 3-2 7Z',
  play:'M6 3.5 20 12 6 20.5Z',pause:'M6 4h3v16H6zM15 4h3v16h-3z',
  copy:'M9 8h11v13H9z M5 16H3V3h11v2',
  close:'M5 5l14 14M5 19 19 5',next:'M9 5l7 7-7 7',mic:'M4 10v4m4-8v12m4-16v20m4-15v10m4-7v4'
};
const icon = name=>'<i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.9"><path d="'+icons[name]+'"/></svg></i>';
document.querySelectorAll('i[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon));
function esc(value){return String(value??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')}
function time(sec){sec=Math.floor(Math.max(0,sec||0));return String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')}
function date(ms){return new Date(ms).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})}
const android=/RelayAndroid/.test(navigator.userAgent),file=location.protocol==='file:';
$('#install').hidden=android;
(function waves(){
  let svg='<defs><linearGradient id="g"><stop stop-color="#16b49a" stop-opacity="0"/><stop offset=".36" stop-color="#23d6c9"/><stop offset=".67" stop-color="#91ffdb"/><stop offset="1" stop-color="#20b3d0"/></linearGradient></defs>';
  for(let j=0;j<53;j++){
    let path='',p=j/52;
    for(let x=0;x<=676;x+=4){
      let a=16+75*Math.exp(-(((x-410)/133)**2)), y=122+a*Math.sin(x/58+p*2.65)*Math.cos(p*1.3-.4)+31*Math.sin(x/92-p*2)+10*(p-.4);
      path+=(x?'L':'M')+x+' '+y.toFixed(1);
    }
    svg+='<path d="'+path+'" stroke="url(#g)" fill="none" stroke-width="1.05" opacity="'+(.23+.37*p)+'"/>';
  }
  $('#waves').innerHTML=svg;
})();
let state={records:[],active:[],settings:{}}, selected='', demo=false, logged=false, practice, audio, focusKey='', syncVersion=0, events,noticeTimer,refreshing,btTimer;
function toast(s){$('#toast').textContent=s;$('#toast').hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('#toast').hidden=true,3400)}
function warn(s){$('#notice').hidden=!s;$('#notice').textContent=s||''}
function btn(action,title,symbol='',style=''){return '<button class="btn '+style+'" data-act="'+action+'">'+(symbol?icon(symbol):'')+esc(title)+'</button>'}
function modal(title,body){
  $('#sheetBody').innerHTML='<div class="line"><h2>'+esc(title)+'</h2><div class="spacer"></div><button class="square" data-act="close" aria-label="Close">'+icon('close')+'</button></div>'+body+'<div class="error" role="alert"></div>';
  $('#sheet').showModal();
}
async function api(path,body){
  const res=await fetch('/api/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(8500)});
  if(res.status===401 && path!=='login'){lock();throw Error('Sign in to reconnect.')}
  if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'Cannot reach Relay. Please retry.');
  return res.json();
}
function startDemo(){
  demo=true;logged=true;$('#mode').textContent='Practice mode';
  state.records=[{...exampleCall,id:'example',from:'Alex Morgan',created:Date.now(),recording:'ready',example:true}];
  try{const history=JSON.parse(localStorage.getItem('relay-practice')||'[]');for(const r of history.reverse())if(typeof r.created==='number'&&typeof r.duration==='number'&&r.duration>0&&r.duration<=exampleCall.duration) state.records.unshift(practiceRecord(r.created,r.duration));}catch{}
  practice={id:'practice',from:'Alex Morgan',status:'ringing'};
  render();
}
function practiceRecord(created,duration){
  return {id:'p'+created,created,from:'Alex Morgan',duration,example:true,recording:'ready',messages:exampleCall.messages.filter(m=>m.at<duration*1000)};
}
function lock(){
  logged=false;events?.close();clearInterval(btTimer);stopPlayer();state={records:[],active:[],settings:{}};focusKey='';$('#detail').replaceChildren();$('#rows').replaceChildren();$('#library').hidden=true;$('#mode').textContent='';$('#settings').hidden=true;
  $('#controls').dataset.key='';$('#controls').innerHTML='<div class="label"><span class="dot"></span>Private dashboard</div><h1>Sign in to Relay</h1><p>Use your dashboard password to manage your calls and recordings.</p><div class="buttons">'+btn('login','Sign in','','go')+'</div>';
}
async function refresh(){
  if(demo||!logged)return;
  const version=++syncVersion;
  try{
    const info=await api('state');
    if(version!==syncVersion||!logged)return;
    state=info;warn('');render();
  }catch(e){if(logged)warn('Connection interrupted. Retrying automatically. Call status may be out of date.')}
}
async function enter(){
  logged=true;$('#settings').hidden=false;$('#mode').textContent='Phone line';
  await refresh();
  if(!logged)return;
  events?.close();events=new EventSource('/api/events');
  events.onmessage=refresh;
  events.onerror=()=>{if(logged)warn('Reconnecting to the dashboard. Refreshing call status…')};
  clearInterval(btTimer);btTimer=setInterval(()=>{if(!document.hidden&&(!events||events.readyState!==1||state.active.length))refresh()},4500);
}
const titles={ringing:'Incoming call',connecting:'Connecting',connected:'Connected',ending:'Disconnecting',unconfirmed:'Check connection'};
function callView(c){
  const ringing=c.status==='ringing',active=c.status==='connected',ending=c.status==='ending';
  let detail=demo?(ringing?'Try the controls with a recorded conversation. No phone call is placed.':active?'Playing a sample conversation with Relay.':'Starting the practice recording…'):
    active?'Relay is speaking on your behalf.':c.status==='unconfirmed'?'The phone provider has not confirmed hangup. Please retry.':ending?'Waiting for the phone line to close.':ringing?(!c.consent?(c.accepted?'Waiting for the caller to press 1.':'The caller is hearing the recording notice.'):'The caller is waiting for Relay.'):'Opening the voice connection…';
  const label=demo&&ringing?'Incoming practice call':titles[c.status];
  let action=ringing?((!c.accepted?btn('connect','Connect','phone','go'):'')+btn('end','Decline','end','soft')):!ending?btn('end',c.status==='unconfirmed'?'Retry disconnect':'Disconnect','end','stop'):'';
  if(demo&&ringing)action+=btn('setup','Set up live calls','','soft');
  return '<div data-call="'+esc(c.id)+'"><div class="label"><span class="dot"></span>'+label+(active?' <span class="ticker" data-start="'+c.connected+'"></span>':'')+'</div><h1>'+esc(c.from)+'</h1><p>'+esc(detail)+'</p><div class="buttons">'+action+'</div>'+(active&&c.last?'<p class="latest">'+esc(c.last)+'</p>':'')+'</div>';
}
function render(){
  $('#library').hidden=false;
  const calls=demo?(practice?[practice]:[]):state.active;
  $('#banner').classList.toggle('live',calls.some(c=>c.status==='connected'));
  const content=calls.length?calls.map(callView).join('<br>'):demo?'<div class="label"><span class="dot"></span>Practice mode</div><h1>Ready for a test run</h1><p>Try a practice call or connect your own number.</p><div class="buttons">'+btn('try','Practice call','phone','go')+btn('setup','Set up live calls','','soft')+'</div>':
  '<div class="label"><span class="dot"></span>On standby</div><h1>Waiting for calls</h1><p>'+esc(state.settings.auto?'Relay will answer every forwarded call after the caller agrees.':'Tap Connect when a call comes in. Callers have 30 seconds to wait after consent.')+'</p><div class="buttons">'+btn('settings','Answer settings','settings','soft')+'</div>';
  if($('#controls').dataset.key!==content){$('#controls').innerHTML=content;$('#controls').dataset.key=content}
  tick();library();
}
function tick(){document.querySelectorAll('.ticker').forEach(el=>el.textContent=time(demo?audio?.currentTime:(Date.now()-Number(el.dataset.start))/1000))}
setInterval(tick,500);
function stopPlayer(){if(audio){audio.onended=null;audio.pause();audio.removeAttribute('src');audio.load();audio=null}}
function library(){
  const q=$('#search').value.trim().toLowerCase();
  const list=state.records.filter(r=>[r.from,...r.messages.map(m=>m.text)].some(v=>v.toLowerCase().includes(q)));
  $('#count').textContent=list.length;
  if(!list.some(r=>r.id===selected))selected=list[0]?.id||'';
  $('#rows').innerHTML=list.map(r=>'<button class="row" data-id="'+esc(r.id)+'" aria-current="'+(r.id===selected)+'"><span class="avatar">'+(r.example?'AM':icon('phone'))+'</span><span><b>'+esc(r.from)+'</b><small>'+(r.id==='example'?'Sample recording':date(r.created))+'</small></span><span class="dur">'+(r.duration?time(r.duration):'–')+'</span></button>').join('')||'<div class="empty">'+(q?'No matching calls':'Your calls will appear here.')+'</div>';
  const item=list.find(r=>r.id===selected);
  if(demo&&practice?.status==='connected')return;
  const key=item?[item.id,item.recording,item.duration,item.messages.length].join('-'):'empty';
  if(key===focusKey)return;
  focusKey=key;stopPlayer();
  if(!item){$('#detail').innerHTML='<div class="empty">'+(q?'Try another name, number or phrase.':'Recordings and messages will appear after your first call.')+'</div>';return}
  player(item);
}
function player(r,live=false){
  const usable=r.recording==='ready',sample=r.example;
  const transcript=r.messages.map((m,i)=>'<div class="msg '+m.role+'"><div class="who">'+(m.role==='agent'?'Relay AI':sample?'Alex':'Caller')+'<time>'+time(m.at/1000)+'</time></div><button class="bubble" data-seek="'+i+'" '+(usable&&!live?'':'disabled')+'>'+esc(m.text)+'</button></div>').join('');
  const peaks=sample?exampleCall.peaks.slice(0,Math.max(1,Math.ceil(r.duration/exampleCall.duration*110))):null;
  const shape=peaks?peaks.map((v,i)=>'<rect x="'+(i*4)+'" y="'+(20-Math.max(v,4)/2)+'" width="2.6" height="'+Math.max(v,4)+'" rx="1.3"/>').join(''):'<rect x="0" y="17" width="440" height="6" rx="3"/>';
  const wave='<svg viewBox="0 0 '+((peaks?.length||110)*4)+' 40" preserveAspectRatio="none"><defs><linearGradient id="progress" gradientUnits="userSpaceOnUse" x2="'+((peaks?.length||110)*4)+'"><stop id="played" offset="0" stop-color="#008673"/><stop id="unplayed" offset="0" stop-color="#a5babf"/></linearGradient></defs><g fill="url(#progress)">'+shape+'</g></svg>';
  $('#detail').innerHTML='<div class="line"><div><h3>'+esc(r.from)+'</h3><div class="meta">'+(live?'In practice call':r.id==='example'?'Sample conversation':date(r.created))+(r.duration?' · '+time(r.duration):'')+'</div></div><div class="spacer"></div>'+(usable&&!live&&!android&&(!sample||r.id==='example')?'<a class="square" download="Relay-'+r.created+(sample?'.wav':'.mp3')+'" href="'+(sample?'sample.wav':'/api/audio/'+r.id)+'" title="Download recording" aria-label="Download recording">'+icon('download')+'</a>':'')+'</div>'+
    (usable?'<div class="player">'+(live?icon('mic'):'<button class="play" id="play" aria-label="Play" aria-keyshortcuts="Space" title="Play or pause (Space)">'+icon('play')+'</button>')+'<span id="clock">00:00</span><div class="track">'+wave+(live?'':'<input id="seek" type="range" min="0" max="'+r.duration+'" value="0" step="0.05" aria-label="Seek recording" title="Skip 5 seconds (← or →)">')+'</div><span id="length">'+time(r.duration)+'</span>'+(live?'':'<button id="speed" title="Playback speed">1×</button>')+'</div>':'<div class="empty">'+(r.recording==='pending'?'Processing the recording…':'Recording unavailable for this call.')+'</div>')+
    '<div class="transcript"><div class="line"><h3>'+(live?'Live transcript':'Transcript')+'</h3><div class="spacer"></div>'+(r.messages.length&&!live?'<button class="square" id="copy" aria-label="Copy transcript" title="Copy transcript">'+icon('copy')+'</button>':'')+'</div><div class="chat">'+(transcript||'<p class="sub">No speech was transcribed for this call.</p>')+'</div></div>';
  if($('#copy'))$('#copy').onclick=async()=>{
    const txt=r.messages.map(m=>time(m.at/1000)+'  '+(m.role==='agent'?'Relay':'Caller')+'  '+m.text).join('\n');
    try{await navigator.clipboard.writeText(txt);toast('Transcript copied')}catch{modal('Copy transcript','<textarea rows="9" readonly>'+esc(txt)+'</textarea>');$('#sheet textarea').select()}
  };
  if(!usable)return;
  const playerAudio=audio=new Audio(sample?'sample.wav':'/api/audio/'+r.id);
  playerAudio.preload='metadata';playerAudio.onerror=()=>{if(audio===playerAudio&&!live)toast('Recording unavailable. Check your connection or sign in again.')};
  const play=()=>playerAudio.play().catch(()=>{if(playerAudio===audio){toast('Unable to play the recording. Please retry.');if(live)finishPractice(false)}});
  const show=()=>{
    if(playerAudio!==audio)return;
    const t=playerAudio.currentTime;
    if(t>=r.duration&&sample&&!live){playerAudio.pause();playerAudio.currentTime=0;return}
    const length=sample?r.duration:(Number.isFinite(playerAudio.duration)?playerAudio.duration:r.duration);
    $('#length').textContent=time(length);$('#clock').textContent=time(t);
    if($('#seek')){$('#seek').max=length;$('#seek').value=t}
    for(const id of ['#played','#unplayed'])$(id).setAttribute('offset',Math.min(1,t/(length||1)));
    let last=-1;r.messages.forEach((m,i)=>{if(m.at<=t*1000)last=i});
    const chat=$('.chat');
    chat.querySelectorAll('.msg').forEach((el,i)=>{
      if(live)el.hidden=i>last;
      const now=i===last&&!playerAudio.paused;
      if(now&&!el.classList.contains('current')&&el.offsetTop+el.offsetHeight>chat.scrollTop+chat.clientHeight+chat.offsetTop)chat.scrollTop=el.offsetTop-chat.offsetTop-40;
      el.classList.toggle('current',now)
    });
  };
  playerAudio.ontimeupdate=playerAudio.onloadedmetadata=show;
  if(live){show();playerAudio.onended=()=>finishPractice(true);play();return}
  playerAudio.onplay=playerAudio.onpause=()=>{if(audio!==playerAudio)return;$('#play').innerHTML=icon(audio.paused?'play':'pause');$('#play').ariaLabel=audio.paused?'Play':'Pause';show()};
  $('#play').onclick=()=>audio.paused?play():audio.pause();
  $('#speed').onclick=()=>{audio.playbackRate=audio.playbackRate>=2?1:audio.playbackRate+.25;$('#speed').textContent=audio.playbackRate+'×'};
  $('#seek').oninput=e=>audio.currentTime=Number(e.target.value);
  $('.chat').onclick=e=>{const i=e.target.closest('[data-seek]')?.dataset.seek;if(i!=null){audio.currentTime=r.messages[i].at/1000;play()}};
}
function finishPractice(save){
  const duration=Math.min(exampleCall.duration,audio?.currentTime||0);
  if(save&&duration>.3){
    const rec=practiceRecord(practice.connected,duration);
    state.records.unshift(rec);selected=rec.id;$('#search').value='';
    try{localStorage.setItem('relay-practice',JSON.stringify(state.records.filter(r=>r.id!=='example').map(({duration,created})=>({created,duration}))))}catch{}
  }
  stopPlayer();practice=null;focusKey='';render();toast(save?'Practice call ended':'Practice call closed')
}
function setup(){
  const link=android?'<a class="btn solid" href="relayapp://settings">Open server settings</a>':'<a class="btn solid" href="Setup.html#'+document.documentElement.dataset.theme+'" target="_blank" rel="noopener">Open setup guide</a>';
  modal('Set up live calls','<p>The practice call uses a recording. Live calls need an online Relay server and a phone number.</p><ol><li>Follow the included setup guide to host Relay with Twilio Voice and an OpenAI API key.</li><li>Call your Twilio number directly to test before enabling carrier forwarding.</li><li>'+(android?'Enter your server’s HTTPS address below, then sign in.':'Open your server address and sign in to see your calls.')+'</li></ol>'+link);
}
function settings(){
  if(demo)return setup();
  const s=state.settings;
  modal('Answer settings','<form id="prefs"><label>Your name<input name="owner" required maxlength="50" value="'+esc(s.owner)+'"></label><label>Every forwarded call<select name="mode"><option value="auto">Answer automatically</option><option value="manual">Wait for me to tap Connect</option></select></label><label>Instructions for Relay<textarea name="instructions" rows="4" maxlength="1600">'+esc(s.instructions)+'</textarea></label><p>Only include details you want callers to hear. Changes apply to new calls. Every caller presses 1 to agree to recording and transcription.</p><button class="btn solid">Save settings</button></form>'+(android?'<a class="btn" href="relayapp://settings">Server and call alerts</a>':'')+btn('logout','Sign out'));
  $('#prefs select').value=s.auto?'auto':'manual';
  $('#prefs').onsubmit=async e=>{
    e.preventDefault();const data=Object.fromEntries(new FormData(e.target));
    try{await api('settings',{owner:data.owner,instructions:data.instructions,auto:data.mode==='auto'});$('#sheet').close();toast('Settings saved');refresh()}catch(err){$('.error').textContent=err.message}
  }
}
// Playback shortcuts never send call commands or interrupt text entry.
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.isComposing ||
      !audio || !$('#play') || $('#sheet').open || !$('#themes').hidden) return;
  if (e.target !== document.body && !e.target.closest('#play, #seek')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) $('#play').click();
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const limit = Number($('#seek').max);
    if (limit>0) audio.currentTime = Math.min(limit,Math.max(0,audio.currentTime+(e.key==='ArrowLeft'?-5:5)));
  }
});
$('#settings').onclick=settings;
$('#search').oninput=library;
$('#rows').onclick=e=>{
  const row=e.target.closest('[data-id]');if(!row)return;
  if(demo&&practice?.status==='connected')return toast('Disconnect before playing a different call.');
  selected=row.dataset.id;library();if(innerWidth<681)$('#detail').scrollIntoView({block:'start'});
};
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]');if(!b)return;
  const action=b.dataset.act;
  if(action==='login'){
    modal('Welcome back','<form id="signin"><label>Dashboard password<input autocomplete="current-password" required type="password"></label><button class="btn solid">Sign in</button></form>'+(android?'<a class="btn" href="relayapp://settings">Server settings</a>':''));
    $('#signin').onsubmit=async ev=>{ev.preventDefault();try{await api('login',{password:$('#signin input').value});$('#sheet').close();$('#controls').dataset.key='';await enter()}catch(err){$('.error').textContent=err.message}};return
  }
  if(action==='close')return $('#sheet').close();
  if(action==='setup')return setup();
  if(action==='settings')return settings();
  if(action==='logout'){try{await api('logout',{});$('#sheet').close();lock()}catch{toast('Could not sign out. Try again.')}return}
  if(demo){
    if(action==='try'){practice={id:'practice',from:'Alex Morgan',status:'ringing'};render()}
    if(action==='connect'&&practice?.status==='ringing'){
      stopPlayer();practice.status='connected';practice.connected=Date.now();render();player(state.records.find(r=>r.id==='example'),true);
    }
    if(action==='end'){if(practice?.status==='connected')finishPractice(true);else{practice=null;render();toast('Practice call declined')}}
    return
  }
  const id=b.closest('[data-call]').dataset.call;
  b.disabled=true;
  try{await api('calls/'+id+'/'+action,{});await refresh()}catch(err){toast(err.message);refresh()}finally{b.disabled=false}
});
window.addEventListener('online',refresh);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
async function boot(){
  if(file)return startDemo();
  try{const s=await api('session');warn("");if(!s.live)startDemo();else if(s.authenticated)enter();else lock()}
  catch{warn('Could not reach the server. Retrying…');setTimeout(boot,3500)}
}
boot();
