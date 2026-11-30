'use strict';
const el = id => document.getElementById(id);
const media = el('video'), screen = el('player'), dialog = el('settings');
const films = [
  ['Sintel','English','https://download.blender.org/durian/movies/Sintel.2010.1080p.mkv'],
  ['Tears of Steel','English','https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov'],
  ['Big Buck Bunny','No dialogue','https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8']
].map(([name,language,src]) => ({name,language,src,film:true,hls:src.endsWith('.m3u8')}));
let base = localStorage.getItem('catalogue') || '', rows = films, active, hls, timer, locked, opener;
let deferredInstall, gesture, dim = 1, request = 0;
function endpoint(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error();
  return url.href.replace(/\/?$/, '/');
}
const validKey = /^[A-Za-z0-9_-]{43}$/;
let catalogueKey = localStorage.getItem('catalogueKey');
function readPersonalLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  const initial = params.get('catalogue');
  if (initial) {
    try { base = endpoint(initial); localStorage.setItem('catalogue',base); } catch {}
  }
  const key = params.get('k') || (initial || !catalogueKey ? base : '').match(/\/tvbox-([\w-]{43})\/?$/)?.[1];
  if (validKey.test(key || '') && key !== catalogueKey) {
    catalogueKey = key;
    localStorage.setItem('catalogueKey',key);
    return true;
  }
  return false;
}
readPersonalLink();
window.addEventListener('hashchange', () => {
  if (readPersonalLink()) { setInstallManifest(); loadCatalogue(); }
});
window.addEventListener('storage', event => {
  if (event.key === 'catalogueKey' && validKey.test(event.newValue || '')) {
    catalogueKey = event.newValue;
    loadCatalogue();
  }
});
function notice(text, retry=false) {
  const status=el('notice');
  status.textContent=text;
  if(retry)status.append(' ',action('Retry connection',loadCatalogue));
  status.hidden=!text;
}
let showingRecordings=false, recorded=[], timers=[], recordingNotice='', libraryRequest=0;
function relayBase(){
  const src=rows.find(r=>r.id)?.src;
  if(src)return new URL('../',src).href;
  if(base)return base;
  throw Error('Open your personal catalogue to access recordings.');
}
async function recorder(payload){
  const response=await fetch(relayBase()+'recordings',payload?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),
    signal:AbortSignal.timeout(15000)
  }:{cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!response.ok){const body=await response.json().catch(()=>({}));throw Error(body.error || 'Recorder unavailable. Check the Mac mini and NAS share.');}
  return response.json();
}
async function showRecordings(){
  const generation=++libraryRequest;
  showingRecordings=true;recorded=[];timers=[];recordingNotice='Loading recordings…';render();
  try {
    const result=await recorder();
    if(generation!==libraryRequest)return;
    timers=result.schedules || [];
    recorded=result.files.map(f=>({name:f.name,recording:true,language:f.partial?'Partial':'Recording',film:true,
      src:relayBase()+'recordings/'+f.id+'.mp4'}));
    recordingNotice=[...(result.online===false?['NAS offline']:[]), ...(result.activeNames||[]).map(n=>'Recording · '+n), ...(result.failed||[]).map(n=>'Recording interrupted · '+n)].join(' / ');
  }catch(e){if(generation!==libraryRequest)return;recordingNotice=e.message;}
  render();
}
el('guideTab').onclick=async()=>{
  const box=settings('TV guide');box.textContent='Loading guide…';
  async function get(path){
    const r=await fetch(relayBase()+path,{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('The guide is unavailable. Try again.');
    return r.json();
  }
  try{
    const {channels}=await get('guide');
    box.replaceChildren();
    const channel=document.createElement('select');channel.setAttribute('aria-label','Channel');
    for(const c of channels.filter(c=>c.count))channel.add(new Option(c.name,c.id));
    if(!channel.options.length){box.textContent='Programme listings have not arrived yet.';return;}
    const day=document.createElement('select');day.setAttribute('aria-label','Day');
    const slots=document.createElement('div');box.append(channel,day,slots);
    let events=[],generation=0;
    const clock=t=>new Date(t*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
    const date=t=>new Date(t*1000).toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'});
    function renderDay(){
      slots.replaceChildren();
      for(const e of events.filter(e=>date(e.start)===day.value)){
        const title=[e.title,e.episode].filter(Boolean).join(' · ');
        slots.append(action(clock(e.start)+'–'+clock(e.end)+'  '+title,()=>{
          const name=channel.selectedOptions[0].text;
          slots.replaceChildren();const detail=document.createElement('p');
          detail.textContent=name+' · '+date(e.start)+' · '+clock(e.start)+'–'+clock(e.end)+' · '+title;
          const save=action(e.start*1000<Date.now()?'Record remaining programme':'Record programme',async()=>{
            save.disabled=true;
            try{await recorder({action:'programme',channel:name,start:e.start});detail.textContent='Scheduled · '+detail.textContent;}
            catch(err){detail.textContent=err.message;save.disabled=false;}
          });
          slots.append(detail,save,action('Back to listings',renderDay));
        }));
      }
    }
    async function load(){
      const turn=++generation;slots.textContent='Loading listings…';day.replaceChildren();
      try{const result=await get('guide/'+channel.value);if(turn!==generation)return;
        events=result.events;
        for(const d of new Set(events.map(e=>date(e.start))))day.add(new Option(d,d));
        if(!events.length){slots.textContent='No upcoming listings.';return;}
        renderDay();
      }catch(e){if(turn===generation)slots.textContent=e.message;}
    }
    channel.onchange=load;day.onchange=renderDay;await load();
  }catch(e){box.textContent=e.message;}
};
el('recordingsTab').onclick=()=>{el('query').value='';showRecordings();};
el('channelsTab').onclick=()=>{++libraryRequest;showingRecordings=false;el('query').value='';render();};
el('record').onclick=async()=>{
  const row=active, box=settings('Record '+row.name);
  box.textContent='Checking recorder…';
  try{
    const status=await recorder();
    if(!dialog.open || active!==row || !box.textContent.includes('Checking recorder'))return;
    box.replaceChildren();
    async function submit(action,minutes){
      box.textContent='Saving…';
      try{await recorder({channel:row.name,action,minutes});box.textContent=action==='stop'?'Finishing recording.':'Recording requested for '+minutes+' minutes.';}
      catch(e){box.textContent=e.message;}
    }
    if(status.active.includes(row.id)) box.append(action('Stop recording',()=>submit('stop')));
    else for(const minutes of [15,30,60,120])box.append(action(minutes+' min',()=>submit('start',minutes)));
    box.append(action('Schedule recording',()=>{
      box.replaceChildren();
      const when=document.createElement('input');when.type='datetime-local';when.required=true;
      const local=new Date(Date.now()+3600000);local.setSeconds(0,0);
      when.value=new Date(local.getTime()-local.getTimezoneOffset()*60000).toISOString().slice(0,16);
      const duration=document.createElement('select');
      for(const n of [15,30,60,120])duration.add(new Option(n+' min',n));
      duration.value='60';
      const timeLabel=document.createElement('label');timeLabel.textContent='Start · '+Intl.DateTimeFormat().resolvedOptions().timeZone;timeLabel.append(when);
      const lenLabel=document.createElement('label');lenLabel.textContent='Duration';lenLabel.append(duration);
      const msg=document.createElement('p');msg.setAttribute('role','status');
      const save=action('Save schedule',async()=>{
        const start=Math.floor(new Date(when.value).getTime()/1000);
        if(!Number.isFinite(start)||start*1000<=Date.now()){msg.textContent='Choose a future start.';return;}
        save.disabled=true;
        try{await recorder({channel:row.name,action:'schedule',start,minutes:Number(duration.value)});
          box.textContent='Scheduled for '+new Date(start*1000).toLocaleString()+'.';}
        catch(e){msg.textContent=e.message;save.disabled=false;}
      });
      box.append(timeLabel,lenLabel,save,msg);
    }));
  }catch(e){box.textContent=e.message;}
};
function render() {
  el('shelfTitle').textContent=showingRecordings?'Recordings':'Channels & films';
  el('channelsTab').setAttribute('aria-pressed',String(!showingRecordings));
  el('recordingsTab').setAttribute('aria-pressed',String(showingRecordings));
  const query = el('query').value.trim().toLocaleLowerCase();
  const matches = (showingRecordings?recorded:rows).filter(r => (r.name+' '+r.language+' '+(r.film?'film':'live channel')).toLocaleLowerCase().includes(query));
  const list = el('list'); list.replaceChildren();
  el('count').textContent = matches.length+' '+(matches.length === 1 ? 'title' : 'titles');
  for (const r of matches) {
    const button = document.createElement('button'); button.className='row';
    const name=document.createElement('span'); name.className='name'; name.textContent=r.name;
    if (r.film && !showingRecordings) { const tag=document.createElement('small'); tag.className='film'; tag.textContent='Film'; name.append(tag); }
    const lang=document.createElement('span'); lang.className='lang'; lang.textContent=r.language;
    button.append(name,lang); button.onclick=()=>openPlayer(r,button); list.append(button);
  }
  if (!matches.length && !(showingRecordings && recordingNotice)) list.textContent=showingRecordings && !query?'No saved recordings.':'No matching titles.';
  if(showingRecordings && timers.length){
    const section=document.createElement('section');
    const heading=document.createElement('h2');heading.textContent='Scheduled recordings';section.append(heading);
    for(const t of timers){
      const line=document.createElement('p');
      line.textContent=(t.title?t.title+' — ':'')+t.name+' · '+new Date(t.start*1000).toLocaleString()+' · '+t.minutes+' min · '+t.state+' ';
      if(t.state!=='Started')line.append(action(t.state==='Missed'?'Dismiss':'Cancel timer',async()=>{
        try{await recorder({action:'cancelSchedule',id:t.id});await showRecordings();}
        catch(e){recordingNotice=e.message;render();}
      }));
      section.append(line);
    }
    list.prepend(section);
  }
  if(showingRecordings && recordingNotice)list.prepend(document.createTextNode(recordingNotice));
}
async function openPack(token) {
  const bytes = Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
  const response = await fetch('./catalogue.bin?v=19', {signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error('Catalogue download');
  const pack = new Uint8Array(await response.arrayBuffer());
  const clear = await crypto.subtle.decrypt({name:'AES-GCM',iv:pack.slice(0,12)}, key, pack.slice(12));
  const {relay,rows:titles} = JSON.parse(new TextDecoder().decode(clear));
  return titles.map(row => ({...row,src:new URL('stream/'+row.id,relay).href}));
}
function keyFromLink(value) {
  try {
    const url = new URL(value.trim());
    if (url.origin !== location.origin || !url.pathname.startsWith(new URL('./',location.href).pathname)) return null;
    const params = new URLSearchParams(url.hash.slice(1));
    const key = params.get('k') || params.get('catalogue')?.match(/\/tvbox-([\w-]{43})\/?$/)?.[1];
    return validKey.test(key || '') ? key : null;
  } catch { return null; }
}

async function connectFromClipboard() {
  // Start the clipboard read inside the user's tap for browsers requiring activation.
  const read = navigator.clipboard?.readText?.();
  const box = settings('Connect this app');
  const label = document.createElement('label');
  label.textContent = 'Paste your personal TV Box link';
  const field = document.createElement('input');
  field.type = 'password';
  field.autocomplete = 'off';
  field.spellcheck = false;
  label.append(field);
  const message = document.createElement('p');
  message.setAttribute('role','status');
  let busy = false;
  async function connect(value) {
    if (busy || !dialog.open || !box.contains(field)) return;
    const key = keyFromLink(value);
    if (!key) {
      message.textContent = 'Copy your personal TV Box link, then paste it here.';
      return;
    }
    busy = true;
    try {
      const entries = await openPack(key);
      if (!dialog.open || !box.contains(field)) return;
      ++request;
      catalogueKey = key;
      localStorage.setItem('catalogueKey',key);
      localStorage.removeItem('lastCatalogue');
      field.value = '';
      rows = entries;
      notice('');
      render();
      setInstallManifest();
      dialog.close();
    } catch { message.textContent = 'Could not open the catalogue with that link. Check your connection and try again.'; }
    finally { busy = false; }
  }
  field.addEventListener('input',()=>{if(keyFromLink(field.value))connect(field.value);});
  box.append(label,action('Connect',()=>connect(field.value)),message);
  try { if (read) await connect(await read); } catch { field.focus(); }
}

function showConnectButton() {
  el('notice').append(' ',action('Connect from copied link',connectFromClipboard));
}
async function loadCatalogue() {
  const turn=++request;
  if (!base && !catalogueKey) { notice('Connect your personal catalogue on this device.'); showConnectButton(); render(); return; }
  notice('Loading your catalogue…');
  try {
    let entries;
    if (catalogueKey) {
      entries=await openPack(catalogueKey);
    } else {
      const response=await fetch(base+'catalog.json',{signal:AbortSignal.timeout(12000),cache:'no-store'});
      if(!response.ok) throw Error();
      const items=await response.json();
      entries=items.map(r=>{
        if (!r.name || !r.language || !/^stream\/[a-f0-9]+$/.test(r.src)) throw Error();
        return {...r,src:new URL(r.src,base).href};
      });
    }
    if(turn!==request)return;
    rows=entries;notice('');if(showingRecordings)showRecordings();
    if (catalogueKey) localStorage.removeItem('lastCatalogue');
  } catch {
    if(turn!==request)return;
    notice('Your catalogue could not be loaded.',true); showConnectButton();
  }
  render();
}
el('query').oninput=render;
function settings(title) {
  el('dialogTitle').textContent=title;el('options').replaceChildren();
  if (!dialog.open) dialog.showModal();
  clearTimeout(timer);
  return el('options');
}
function action(text,fn) {
  const b=document.createElement('button'); b.type='button'; b.textContent=text; b.onclick=fn;return b;
}
el('connect').onclick=()=>{
  const box=settings('Personal catalogue');
  const message=document.createElement('p');
  message.textContent=(base || catalogueKey)?'Refresh the channel list from your personal catalogue.':'Open your personal TV Box link on this device to load your channels.';
  box.append(message);
  if(base || catalogueKey) box.append(action('Refresh catalogue',()=>{dialog.close();loadCatalogue();}));
  box.append(action('Connect from copied link',connectFromClipboard));
};
function reveal() {
  screen.classList.remove('asleep'); clearTimeout(timer);
  if(active && !dialog.open)timer=setTimeout(()=>{screen.classList.add('asleep');el('feedback').hidden=true;},3000);
}
function fail(text) {el('error').querySelector('p').textContent=text; el('error').hidden=false;reveal();}
function openPlayer(row,from) {
  if(!active && !(ios && standalone()))history.pushState({player:true},'',location.pathname+'#watch');
  active=row;opener=from;recordingRate=1;audioOffset=0;resumeRecording=null;
  for(const id of ['rewind','forward','playSettings'])el(id).hidden=!row.recording;
  el('library').hidden=true;screen.hidden=false;locked=false;screen.classList.remove('locked');
  el('lock').textContent='Lock controls';el('lock').setAttribute('aria-pressed','false');el('title').textContent=row.name;
  el('record').hidden=row.film || !row.id;el('sync').hidden=row.film;el('seek').hidden=!row.film;el('feedback').hidden=true;
  el('back').focus();startStream();reveal();
}
function teardown() {
  clearTimeout(loadingNotice);
  media.onerror=media.onloadeddata=media.oncanplay=media.onloadedmetadata=null;
  if(hls){hls.destroy();hls=null;}
  media.pause();media.removeAttribute('src');media.load();
}
let startTimer, loadingNotice, playbackAttempt=0, onBackup=false;
function updateSourceButtons() {
  for(const button of [el('source'),el('errorSource')]){
    button.hidden=!active?.hasBackup;
    button.textContent=onBackup?'Try primary source':'Try backup source';
  }
}
function switchSource() {
  if(active?.hasBackup)startStream(onBackup?'direct':'relay');
}
el('source').onclick=el('errorSource').onclick=switchSource;
const liveHlsOptions={liveSyncMode:"buffered",maxLiveSyncPlaybackRate:1};
const preparedChannels=new Map();
let prepareTimer;
function discardPrepared() {
  clearTimeout(prepareTimer);
  for(const [url,entry] of preparedChannels){
    clearTimeout(entry.expiry);entry.player.destroy();preparedChannels.delete(url);
  }
}
function prepareNeighbours(delay=700) {
  clearTimeout(prepareTimer);
  prepareTimer=setTimeout(()=>{
    if(!active || active.film || document.hidden || media.paused || media.readyState<3 ||
        navigator.connection?.saveData || !window.Hls?.isSupported())return;
    for(const direction of [-1,1]){
      const row=adjacentChannel(direction);
      if(!row?.hls)continue;
      const url=row.direct || row.src;
      if(preparedChannels.has(url))continue;
      const player=new Hls({...liveHlsOptions,autoStartLoad:false});
      const entry={player,ready:false};
      preparedChannels.set(url,entry);
      const drop=()=>{
        if(preparedChannels.get(url)!==entry)return;
        preparedChannels.delete(url);clearTimeout(entry.expiry);player.destroy();
      };
      entry.expiry=setTimeout(drop,5000);
      player.on(Hls.Events.ERROR,(_,error)=>{if(error.fatal)drop();});
      player.once(Hls.Events.MANIFEST_PARSED,(_,data)=>{
        entry.ready=true;clearTimeout(entry.expiry);
        // A standalone media playlist ages as the live window advances.
        entry.expiry=setTimeout(drop,data.levels.some(level=>level.details)?2500:120000);
      });
      player.loadSource(url);
    }
  },delay);
}
media.addEventListener('playing',()=>prepareNeighbours());
for(const event of ['waiting','pause'])media.addEventListener(event,()=>discardPrepared());
document.addEventListener('visibilitychange',()=>{if(document.hidden)discardPrepared();else prepareNeighbours();});
function startStream(mode='direct') {
  const attempt=++playbackAttempt;
  const row=active;
  onBackup=!!row.hasBackup && mode==='relay';updateSourceButtons();
  const source=row.recording && audioOffset ? row.src+'?audioMs='+audioOffset : (mode!=='relay' && row.direct) || row.src;
  const entry=preparedChannels.get(source);
  const prepared=entry?.ready && mode==='direct' ? entry.player : null;
  if(prepared){clearTimeout(entry.expiry);preparedChannels.delete(source);}
  discardPrepared();teardown();el('error').hidden=true;
  const canFallback=!row.recording && source!==row.src;
  const nativeAvailable=row.hls && media.canPlayType('application/vnd.apple.mpegurl') !== '';
  const nativeDirect=canFallback && nativeAvailable && (mode==='native' || !window.Hls?.isSupported());
  const failed=()=>{
    if(attempt!==playbackAttempt || active!==row)return;
    clearTimeout(startTimer);
    if(canFallback)startStream(nativeAvailable && !nativeDirect ? 'native' : 'relay');
    else {
      ++playbackAttempt;teardown();
      fail(row.name+' could not be played.');
    }
  };
  media.onerror=()=>{if(media.error)failed();};
  clearTimeout(startTimer);
  const ready=()=>{
    if(attempt!==playbackAttempt || media.readyState<2)return;
    clearTimeout(startTimer);clearTimeout(loadingNotice);el('error').hidden=true;
  };
  media.onloadeddata=media.oncanplay=ready;
  loadingNotice=setTimeout(()=>{
    if(attempt===playbackAttempt && media.readyState<2)fail('Connecting to '+row.name+'…');
  },1200);
  startTimer=setTimeout(()=>{
    if(attempt!==playbackAttempt || media.readyState>=2)return;
    if(canFallback)failed();
    else fail('Still connecting to '+row.name+'…');
  },canFallback?9000:25000);
  if(row.hls && !nativeDirect)media.crossOrigin='anonymous';else media.removeAttribute('crossorigin');
  const play=()=>media.play().catch(e=>{if(e.name==='NotAllowedError')reveal();});
  if(row.hls && !nativeDirect && window.Hls?.isSupported()) {
    hls=prepared || new Hls(row.film ? {} : liveHlsOptions); const instance=hls;
    hls.on(Hls.Events.ERROR,(_,e)=>{if(instance===hls && e.fatal)failed();});
    hls.on(Hls.Events.MANIFEST_PARSED,()=>{if(hls===instance)play();});
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED,()=>restoreTracks());
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED,()=>restoreTracks());
    if(prepared){
      hls.once(Hls.Events.MEDIA_ATTACHED,()=>{if(hls===instance){instance.startLoad(-1);play();}});
    } else hls.loadSource(source);
    hls.attachMedia(media);
  } else {
    media.src=source;
    if(row.recording){
      const resume=resumeRecording;
      media.onloadedmetadata=()=>{
        if(active!==row || playbackAttempt!==attempt)return;
        media.playbackRate=recordingRate;
        if(resume)media.currentTime=Math.min(resume.position,media.duration);
        resumeRecording=null;
        if(!resume?.paused)play();else reveal();
      };
    }else play();
  }
}
el('retry').onclick=()=>{if(active)startStream(onBackup?'relay':'direct');};
el('cancelStream').onclick=()=>{closePlayer();if(history.state?.player)history.back();};
function closePlayer(){
  discardPrepared();clearTimeout(startTimer);playbackAttempt++;active=null;teardown();clearTimeout(timer);gesture=null;screen.hidden=true;screen.classList.remove('locked','asleep');el('library').hidden=false;
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  opener?.focus({preventScroll:true});
}
function backToCatalogue() {
  if(history.state?.player)history.back();else closePlayer();
}
el('back').onclick=backToCatalogue;
window.onpopstate=()=>{if(active){if(locked){history.pushState({player:true},'',location.pathname+'#watch');reveal();}else closePlayer();}};
el('lock').onclick=()=>{locked=!locked;screen.classList.toggle('locked',locked);el('lock').textContent=locked?'Unlock':'Lock controls';el('lock').setAttribute('aria-pressed',String(locked));el('feedback').hidden=true;reveal();};
let recordingRate=1, audioOffset=0, resumeRecording=null;
function skipRecording(seconds){
  if(Number.isFinite(media.duration))media.currentTime=Math.max(0,Math.min(media.duration,media.currentTime+seconds));
  reveal();
}
el('rewind').onclick=()=>skipRecording(-10);
el('forward').onclick=()=>skipRecording(10);
el('playSettings').onclick=()=>{
  const box=settings('Recording playback');
  function choice(label,values,current,format,change){
    const wrap=document.createElement('label'),select=document.createElement('select');
    wrap.textContent=label;
    for(const v of values)select.add(new Option(format(v),v));
    select.value=String(current);select.onchange=()=>change(Number(select.value));wrap.append(select);box.append(wrap);
  }
  choice('Playback speed',[0.5,0.75,1,1.25,1.5,2],recordingRate,v=>v+'×',v=>{recordingRate=v;media.playbackRate=v;});
  choice('Sound timing',[-1000,-500,-250,-100,0,100,250,500,1000],audioOffset,
    v=>v===0?'Original':Math.abs(v)+' ms '+(v<0?'earlier':'later'),v=>{
      resumeRecording=resumeRecording || {position:media.currentTime,paused:media.paused};
      audioOffset=v;startStream();dialog.close();reveal();
    });
};
el('play').onclick=()=>{if(media.paused)media.play().catch(()=>fail('Playback could not start.'));else media.pause();reveal();};
function liveTarget() {
  if(Number.isFinite(hls?.liveSyncPosition))return hls.liveSyncPosition;
  return media.seekable.length ? media.seekable.end(media.seekable.length-1) : NaN;
}
el('sync').onclick=()=>{const t=liveTarget();if(Number.isFinite(t))media.currentTime=t;media.play().catch(()=>{});reveal();};
function update() {
  if(!active)return;
  el('play').textContent=media.paused?'Play':'Pause';
  const t=liveTarget(), synced=!media.paused && media.readyState>=3 && Number.isFinite(t) && media.currentTime>=t-1.5;
  el('sync').classList.toggle('current',synced);el('sync').setAttribute('aria-label',synced?'Synced to live':'Sync to live');
  el('seek').disabled=!Number.isFinite(media.duration);if(Number.isFinite(media.duration)){el('seek').max=media.duration;el('seek').value=media.currentTime;}
}
for(const event of ['play','pause','timeupdate','waiting','playing','seeked','durationchange'])media.addEventListener(event,update);
el('seek').oninput=e=>{media.currentTime=Number(e.target.value);reveal();};
el('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(screen.requestFullscreen)await screen.requestFullscreen();else if(media.webkitEnterFullscreen)media.webkitEnterFullscreen();}catch{}reveal();};
function trackSet(text) { return hls ? (text?hls.subtitleTracks:hls.audioTracks) : Array.from((text?media.textTracks:media.audioTracks)||[]); }
function language(t){return t.lang||t.language||'';}
function setTrack(text,index) {
  if(hls){if(text){hls.subtitleDisplay=index>=0;hls.subtitleTrack=index;}else hls.audioTrack=index;}
  else trackSet(text).forEach((t,i)=>{if(text)t.mode=i===index?'showing':'disabled';else t.enabled=i===index;});
}
function restoreTracks() {
  for(const text of [false,true]){
    const pref=localStorage.getItem(text?'subtitle':'audio');if(!pref)continue;
    const index=trackSet(text).findIndex(t=>(language(t)||t.name||t.label)===pref);
    if(text && pref==='off')setTrack(true,-1);else if(index>=0)setTrack(text,index);
  }
}
media.addEventListener('loadedmetadata',()=>{restoreTracks();update();});
el('tracks').onclick=()=>{
  const box=settings('Audio & subtitles');
  for(const text of [false,true]) {
    const tracks=trackSet(text);const label=document.createElement('label');label.textContent=text?'Subtitles':'Audio';
    const select=document.createElement('select');
    if(text)select.add(new Option('Off','-1'));
    if(!text && !tracks.length)select.add(new Option('Stream default','-1'));
    tracks.forEach((t,i)=>select.add(new Option(t.name||t.label||language(t)||'Track '+(i+1),String(i))));
    const selected=hls?(text?hls.subtitleTrack:hls.audioTrack):tracks.findIndex(t=>text?t.mode==='showing':t.enabled);
    select.value=String(selected<0 && !text && tracks.length?0:selected);select.disabled=!tracks.length;
    select.onchange=()=>{const i=Number(select.value);setTrack(text,i);const t=tracks[i];localStorage.setItem(text?'subtitle':'audio',t?(language(t)||t.name||t.label||''):'off');};
    label.append(select);box.append(label);
  }
};
dialog.addEventListener('close',()=>{if(active)reveal();});
screen.addEventListener('pointerdown',reveal);
screen.addEventListener('focusin',reveal);
const surface=el('surface');
function adjacentChannel(dx) {
  const live = rows.filter(row => !row.film);
  const index = live.findIndex(row => row.src === active?.src);
  if (index < 0 || live.length < 2) return null;
  return live[(index + (dx < 0 ? 1 : -1) + live.length) % live.length];
}
function playerEdge(x) {
  const bounds=surface.getBoundingClientRect();
  return x<=bounds.left+32?1:x>=bounds.right-32?-1:0;
}
// WebKit decides whether to navigate back at touchstart, before the drag is classified.
surface.addEventListener('touchstart',event=>{
  if(active && !active.film && event.touches.length===1 && playerEdge(event.touches[0].clientX) && event.cancelable)
    event.preventDefault();
},{passive:false});
surface.onpointerdown=e=>{
  if (!e.isPrimary) { gesture=null;el('feedback').hidden=true;return; }
  if (locked || e.pointerType === 'mouse') return;
  surface.setPointerCapture(e.pointerId);
  const edge=playerEdge(e.clientX);
  if(edge && !preparedChannels.size)prepareNeighbours(0);
  gesture={edge,id:e.pointerId,x:e.clientX,y:e.clientY,left:e.clientX<screen.clientWidth/2,dim,volume:media.volume};
  reveal();
};
surface.onpointermove=e=>{
  if(!gesture||gesture.id!==e.pointerId||locked)return;
  const dx=e.clientX-gesture.x, dy=gesture.y-e.clientY;
  if(!gesture.axis) {
    if(Math.max(Math.abs(dx),Math.abs(dy))<10)return;
    gesture.axis=Math.abs(dx)>Math.abs(dy)?'horizontal':'vertical';
  }
  const feedback=el('feedback');
  if(gesture.axis==='horizontal') {
    const target=gesture.edge*dx>0 && adjacentChannel(dx);
    if(!target || Math.abs(dx)<10){feedback.hidden=true;return;}
    if(feedback.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      feedback.animate([{opacity:0,translate:(dx<0?'10px':'-10px')+' 0'},{opacity:1,translate:'0 0'}],{duration:110,easing:'ease-out'});
    feedback.textContent=(dx<0?'Next · ':'Previous · ')+target.name;
  } else {
    const value=Math.min(1,Math.max(0,(gesture.left?gesture.dim:gesture.volume)+dy/(screen.clientHeight*.75)));
    if(gesture.left){
      dim=Math.max(.05,value);media.style.filter='brightness('+dim+')';
      feedback.textContent='☀ Picture brightness '+Math.round(dim*100)+'%';
    }else{
      media.volume=value;
      feedback.textContent=Math.abs(media.volume-value)>.01?'Use device volume buttons':'♫ Player volume '+Math.round(media.volume*100)+'%';
    }
  }
  feedback.hidden=false;reveal();clearTimeout(timer);
};
function finishGesture(e) {
  if(!gesture || gesture.id!==e.pointerId)return;
  const dx=e.clientX-gesture.x;
  const change=e.type==='pointerup' && !locked && gesture.axis==='horizontal' &&
      gesture.edge*dx>=Math.min(64,screen.clientWidth*.22);
  gesture=null;el('feedback').hidden=true;reveal();
  const target=change && adjacentChannel(dx);
  if(target)openPlayer(target,opener);
}
surface.onpointerup=surface.onpointercancel=surface.onlostpointercapture=finishGesture;
document.onkeydown=e=>{
  if(dialog.open)return;
  if(active){reveal();if(locked){if(e.key==='Escape'){e.preventDefault();el('lock').focus();}return;}
    if(e.key==='Escape'){e.preventDefault();backToCatalogue();}
    if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key) && document.activeElement!==el('seek')){
      const buttons=[...screen.querySelectorAll('button')].filter(b=>b.offsetParent);
      const dir=['ArrowRight','ArrowDown'].includes(e.key)?1:-1;
      buttons[(buttons.indexOf(document.activeElement)+dir+buttons.length)%buttons.length]?.focus();e.preventDefault();}
  } else if(['ArrowDown','ArrowUp'].includes(e.key)){
    const items=[...el('list').children]; const index=items.indexOf(document.activeElement);
    items[Math.max(0,Math.min(items.length-1,index+(e.key==='ArrowDown'?1:-1)))]?.focus();e.preventDefault();}
};
const android = /Android/i.test(navigator.userAgent) || navigator.userAgentData?.platform === 'Android';
const ios = !android && (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

function showHomeScreenGuide() {
  const box = settings('Add TV Box to your Home Screen');
  const steps = document.createElement('p');
  steps.textContent = 'In Safari, tap Share, then Add to Home Screen. If you see Open as Web App, turn it on. Tap Add to finish.';
  box.append(steps);
  localStorage.setItem('iosInstallGuideSeen', '1');
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  if (android || ios || standalone()) return;
  deferredInstall = event;
  el('install').hidden = false;
});
el('install').onclick = async () => {
  if (ios && !standalone()) {
    showHomeScreenGuide();
  } else if (deferredInstall) {
    await deferredInstall.prompt();
    deferredInstall = null;
    el('install').hidden = true;
  }
};
function showCopyLink() {
  const box = settings('Connect your Home Screen app');
  const personal = new URL('./',location.href);
  personal.hash = new URLSearchParams({k:catalogueKey}).toString();
  const message = document.createElement('p');
  message.textContent = 'Copy your link, then open the TV Box icon and tap Connect from copied link.';
  const button = action('Copy personal link',async()=>{
    try {
      await navigator.clipboard.writeText(personal.href);
      button.textContent='Link copied';
      message.textContent='Open your TV Box icon now and tap Connect from copied link.';
    } catch {
      const input=document.createElement('input');
      input.readOnly=true;
      input.value=personal.href;
      input.setAttribute('aria-label','Personal TV Box link');
      box.append(input);
      input.select();
      message.textContent='Choose Copy for the selected link, then return to your TV Box icon.';
      button.hidden=true;
    }
  });
  box.append(message,button);
}
const transferring = new URLSearchParams(location.search).get('connect') === 'home' && catalogueKey;
if (transferring) showCopyLink();
if (ios && !standalone()) {
  el('install').hidden = false;
  if (!transferring && !localStorage.getItem('iosInstallGuideSeen')) showHomeScreenGuide();
}
window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  el('install').hidden = true;
});
async function setInstallManifest() {
  const link = el('app-manifest');
  if (!catalogueKey || !navigator.serviceWorker?.controller) {
    link.href = './manifest.webmanifest';
    return;
  }
  try {
    const token = catalogueKey;
    const response = await fetch('./manifest.webmanifest');
    if (!response.ok) throw Error('Manifest unavailable');
    const manifest = await response.json();
    manifest.start_url = './#k=' + token;
    // The private manifest lives only in this browser. Its request URL contains no key.
    const fingerprint = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
    const address = './manifest.webmanifest?personal=' + Array.from(new Uint8Array(fingerprint).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('');
    const cache = await caches.open('tvbox-install');
    const old = await cache.keys();
    await cache.put(address,new Response(JSON.stringify(manifest),{headers:{'Content-Type':'application/manifest+json'}}));
    if (token !== catalogueKey) return;
    link.href = address;
    for (const entry of old) if (entry.url !== link.href) await cache.delete(entry);
  } catch { link.href = './manifest.webmanifest'; }
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', setInstallManifest);
  navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'}).catch(()=>{});
}
setInstallManifest();
loadCatalogue();
