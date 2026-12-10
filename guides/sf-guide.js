/* sf-guide.js — "Ask the guide" chat (Feature 4), for the map pages.
   A bottom-sheet chat pane (pane-guide) — a separate sheet screen,
   never anything floating over the map. It answers questions like
   "where to eat well nearby?" from data that is ALREADY in the app:
   the resort's own data/<slug>.json places (OpenStreetMap: name,
   kind, coords, sometimes ele), the user's current start point, and
   the page router (SFMap.routeQuery) for honest route times.
   Everything is computed LOCALLY with transparent rules — nearest
   matching places, sorted by route time (straight-line distance as
   the labelled fallback). There is NO external AI/LLM and no network
   call beyond the resort data file the map itself uses (which the
   service worker caches, so the guide works offline too).
   Lift open/closed status is NOT in the data and is never invented —
   the pane footer says so and points at the official status link in
   the top bar. */
(function(){
'use strict';

var STR = {
he:{
  'g.title':'🤖 שאלו את המדריך',
  'g.openRow':'🤖 שאלו את המדריך — אוכל, בקתות, מעליות קרוב',
  'g.ph':'שאלו משהו… למשל: איפה אוכלים טוב קרוב?',
  'g.send':'שליחה',
  'g.hello':'שלום! אני המדריך המקומי של המפה. אפשר לשאול אותי על מקומות קרובים — אוכל, קפה, בקתות, מעליות, חניה ועוד. הכל מחושב כאן במכשיר מנתוני המפה.',
  'g.needStart':'כדי לחשב מה קרוב אליכם אני צריך את המיקום שלכם — הפעילו GPS (כפתור ה־◎) או הקישו על המפה כדי לקבוע נקודת התחלה, ואז שאלו שוב.',
  'g.noData':'נתוני המפה עדיין לא נטענו — נסו שוב בעוד רגע.',
  'g.notFound':'לא מצאתי מקומות מתאימים בנתוני המפה לאתר הזה. נסו ניסוח אחר, או אחד הכפתורים למטה.',
  'g.dontKnow':'אני יודע לענות על מקומות קרובים לפי סוג: מסעדות, אוכל מהיר, קפה, ברים, בקתות, מעליות, חניה, סופר ובתי מרקחת. נסו למשל "איפה אוכלים קרוב?"',
  'g.here':'הנה האפשרויות הקרובות ביותר:',
  'g.routeBtn':'🧭 נווט',
  'g.byRoute':'כ־{min} דק׳ במסלול', 'g.byLine':'{dist} בקו אווירי',
  'g.ele':'{ele} מ׳',
  'g.foot':'המדריך עובד מקומית מנתוני OpenStreetMap שבמפה. הזמנים הם הערכות מסלול — אין כאן סטטוס מעליות חי; לסטטוס רשמי השתמשו בקישור "סטטוס מעליות" שבראש המפה.',
  'g.chipFood':'🍽️ איפה אוכלים קרוב?', 'g.chipCoffee':'☕ קפה קרוב', 'g.chipLift':'🚡 המעלית הקרובה',
  'g.chipHut':'🏠 בקתות קרובות', 'g.chipPark':'🅿️ חניה קרובה',
  'g.liftNear':'המעלית הקרובה ביותר אליכם:',
  'kind.amenity:restaurant':'מסעדה', 'kind.amenity:fast_food':'אוכל מהיר', 'kind.amenity:cafe':'בית קפה',
  'kind.amenity:bar':'בר', 'kind.hut':'בקתת הרים', 'kind.amenity:parking':'חניה',
  'kind.shop:supermarket':'סופרמרקט', 'kind.shop:convenience':'מכולת', 'kind.amenity:pharmacy':'בית מרקחת',
  'kind.village':'כפר', 'kind.peak':'פסגה', 'kind.hotel':'מלון', 'kind.lift':'מעלית'
},
en:{
  'g.title':'🤖 Ask the guide',
  'g.openRow':'🤖 Ask the guide — food, huts, lifts nearby',
  'g.ph':'Ask something… e.g. where to eat well nearby?',
  'g.send':'Send',
  'g.hello':'Hi! I am the map\u2019s local guide. Ask me about nearby places — food, coffee, huts, lifts, parking and more. Everything is computed on this device from the map data.',
  'g.needStart':'To work out what is near you I need your position — turn on GPS (the ◎ button) or tap the map to set a start point, then ask again.',
  'g.noData':'The map data has not loaded yet — try again in a moment.',
  'g.notFound':'I found no matching places in this resort\u2019s map data. Try different wording, or one of the buttons below.',
  'g.dontKnow':'I can answer about nearby places by type: restaurants, fast food, coffee, bars, huts, lifts, parking, supermarkets and pharmacies. Try "where to eat nearby?"',
  'g.here':'Here are the closest options:',
  'g.routeBtn':'🧭 Route',
  'g.byRoute':'~{min} min by route', 'g.byLine':'{dist} straight-line',
  'g.ele':'{ele} m',
  'g.foot':'The guide works locally from the map\u2019s OpenStreetMap data. Times are route estimates — there is no live lift status here; for official status use the "Lift status" link at the top of the map.',
  'g.chipFood':'🍽️ Where to eat nearby?', 'g.chipCoffee':'☕ Coffee nearby', 'g.chipLift':'🚡 Nearest lift',
  'g.chipHut':'🏠 Huts nearby', 'g.chipPark':'🅿️ Parking nearby',
  'g.liftNear':'The nearest lift to you:',
  'kind.amenity:restaurant':'Restaurant', 'kind.amenity:fast_food':'Fast food', 'kind.amenity:cafe':'Café',
  'kind.amenity:bar':'Bar', 'kind.hut':'Mountain hut', 'kind.amenity:parking':'Parking',
  'kind.shop:supermarket':'Supermarket', 'kind.shop:convenience':'Grocery', 'kind.amenity:pharmacy':'Pharmacy',
  'kind.village':'Village', 'kind.peak':'Peak', 'kind.hotel':'Hotel', 'kind.lift':'Lift'
}};

var INTENTS = [
  { id:'food', kinds:['amenity:restaurant','amenity:fast_food'],
    words:['אוכל','מסעד','רעב','לאכול','צהריים','אוכלים','food','restaurant','eat','lunch','hungry','dinner'] },
  { id:'coffee', kinds:['amenity:cafe','hut'],
    words:['קפה','אספרסו','coffee','cafe','café','espresso'] },
  { id:'bar', kinds:['amenity:bar'],
    words:['בר','בירה','משקה','אפרה','אפרסקי','bar','beer','drink','apres','après'] },
  { id:'hut', kinds:['hut'],
    words:['בקתה','בקתת','בקתות','hut','refuge','chalet'] },
  { id:'parking', kinds:['amenity:parking'],
    words:['חניה','חניון','להחנות','parking','park'] },
  { id:'shop', kinds:['shop:supermarket','shop:convenience'],
    words:['סופר','מכולת','קניות','supermarket','grocery','shop'] },
  { id:'pharmacy', kinds:['amenity:pharmacy','amenity:doctors','amenity:clinic'],
    words:['מרקחת','תרופ','רופא','pharmacy','doctor'] },
  { id:'lift', kinds:[], lift:true,
    words:['מעלית','מעליות','lift','gondola','chairlift','cable'] }
];

function lang(){ try{ var l=document.documentElement.getAttribute('lang')||'he'; return l.indexOf('en')===0?'en':'he'; }catch(e){ return 'he'; } }
function t(k, vars){ var L=STR[lang()]||STR.he; var s=(L[k]!=null?L[k]:(STR.en[k]!=null?STR.en[k]:k));
  if(vars) for(var a in vars) s=String(s).split('{'+a+'}').join(vars[a]); return s; }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function fold(s){ return String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase(); }
function haversine(a,b){ var R=6371000, dLa=(b[0]-a[0])*Math.PI/180, dLo=(b[1]-a[1])*Math.PI/180;
  var la1=a[0]*Math.PI/180, la2=b[0]*Math.PI/180;
  var h=Math.sin(dLa/2)*Math.sin(dLa/2)+Math.cos(la1)*Math.cos(la2)*Math.sin(dLo/2)*Math.sin(dLo/2);
  return 2*R*Math.asin(Math.sqrt(h)); }
function fmtDist(m){ if(m==null||isNaN(m)) return '—'; return m>=1000?(m/1000).toFixed(1)+' km':Math.round(m)+' m'; }

var DATA=null, dataLoading=false, messages=[]; // {who:'me'|'guide', html}

function slug(){ try{ return (window.SF&&SF.getCfg&&SF.getCfg().slug)||''; }catch(e){ return ''; } }
function loadData(){
  if(DATA||dataLoading) return;
  var sl=slug(); if(!sl) return;
  dataLoading=true;
  fetch('data/'+sl+'.json').then(function(r){ return r.ok?r.json():null; })
    .then(function(d){ DATA=d||null; dataLoading=false; })
    .catch(function(){ dataLoading=false; });
}
function startLL(){ try{ return (window.SFMap&&SFMap.getStart)?SFMap.getStart():null; }catch(e){ return null; } }
function routeQuery(lat, lon){ try{ return (window.SFMap&&SFMap.routeQuery)?SFMap.routeQuery(lat,lon):null; }catch(e){ return null; } }

function matchIntent(q){
  var f=fold(q);
  for(var i=0;i<INTENTS.length;i++){
    var it=INTENTS[i];
    for(var j=0;j<it.words.length;j++){ if(f.indexOf(fold(it.words[j]))>=0) return it; }
  }
  return null;
}
function kindLabel(kind){ return t('kind.'+kind); }

function answer(q){
  var start=startLL();
  if(!DATA) return { text:t('g.noData') };
  if(!start) return { text:t('g.needStart') };
  var it=matchIntent(q);
  if(!it) return { text:t('g.dontKnow') };
  var cands=[];
  if(it.lift){
    (DATA.lifts||[]).forEach(function(l){
      if(!l.coords||!l.coords.length) return;
      // nearest lift endpoint (bottom or top, whichever is closer)
      var a=[l.coords[0][1],l.coords[0][0]], b=[l.coords[l.coords.length-1][1],l.coords[l.coords.length-1][0]];
      var da=haversine(start,a), db=haversine(start,b);
      var ll=da<=db?a:b;
      cands.push({ name:l.name||kindLabel('lift'), kind:'lift', ll:ll, dist:Math.min(da,db) });
    });
  } else {
    (DATA.places||[]).forEach(function(p){
      if(it.kinds.indexOf(p.kind)<0 || !p.coords) return;
      var ll=[p.coords[1],p.coords[0]];
      cands.push({ name:p.name||kindLabel(p.kind), kind:p.kind, ll:ll, ele:(p.ele!=null?p.ele:null), dist:haversine(start,ll) });
    });
  }
  if(!cands.length) return { text:t('g.notFound') };
  cands.sort(function(a,b){ return a.dist-b.dist; });
  cands=cands.slice(0,10);
  cands.forEach(function(cd){ cd.route=routeQuery(cd.ll[0], cd.ll[1]); });
  cands.sort(function(a,b){
    var am=a.route&&a.route.minutes!=null?a.route.minutes:null, bm=b.route&&b.route.minutes!=null?b.route.minutes:null;
    if(am!=null&&bm!=null) return am-bm;
    if(am!=null) return -1;
    if(bm!=null) return 1;
    return a.dist-b.dist;
  });
  var top=cands.slice(0,4);
  var html='<p>'+esc(it.lift?t('g.liftNear'):t('g.here'))+'</p>';
  top.forEach(function(cd){
    var meta=[];
    meta.push(kindLabel(cd.kind==='lift'?'lift':cd.kind));
    if(cd.ele!=null) meta.push(t('g.ele',{ele:Math.round(cd.ele)}));
    if(cd.route&&cd.route.minutes!=null) meta.push(t('g.byRoute',{min:Math.max(1,Math.round(cd.route.minutes))}));
    else meta.push(t('g.byLine',{dist:fmtDist(cd.dist)}));
    html+='<div class="member"><div class="who"><b>'+esc(cd.name)+'</b><small>'+esc(meta.join(' · '))+'</small></div>'
      +'<button class="btn primary" data-guide-route="'+esc(cd.ll[0]+','+cd.ll[1])+'" data-guide-name="'+esc(cd.name)+'">'+esc(t('g.routeBtn'))+'</button></div>';
  });
  return { html:html };
}

function renderMessages(){
  var box=document.getElementById('guideMsgs'); if(!box) return;
  box.innerHTML=messages.map(function(m){
    return '<div class="gmsg '+m.who+'">'+(m.html||esc(m.text||''))+'</div>';
  }).join('');
  box.scrollTop=box.scrollHeight;
  box.querySelectorAll('[data-guide-route]').forEach(function(b){
    b.addEventListener('click', function(){
      var parts=b.getAttribute('data-guide-route').split(',');
      var lat=parseFloat(parts[0]), lon=parseFloat(parts[1]);
      if(isNaN(lat)||isNaN(lon)) return;
      if(window.SFMap&&SFMap.setDest) SFMap.setDest(lat, lon, b.getAttribute('data-guide-name')||'');
      if(window.SF&&SF.closeSheet) SF.closeSheet();
    });
  });
}
function ask(q){
  q=String(q||'').trim(); if(!q) return;
  messages.push({who:'me', text:q});
  var a=answer(q);
  messages.push({who:'guide', text:a.text||null, html:a.html||null});
  renderMessages();
}
function openGuide(){
  loadData();
  if(!messages.length) messages.push({who:'guide', text:t('g.hello')});
  renderMessages();
  if(window.SF&&SF.openSheet) SF.openSheet('guide','half');
  var inp=document.getElementById('guideInput'); if(inp) setTimeout(function(){ try{ inp.focus(); }catch(e){} }, 350);
}

var CSS=''
+'#pane-guide .gmsgs{max-height:46vh;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:4px 0;}'
+'#pane-guide .gmsg{border-radius:14px;padding:9px 12px;font-size:.92rem;line-height:1.55;max-width:92%;}'
+'#pane-guide .gmsg p{margin:0 0 6px;}'
+'#pane-guide .gmsg.me{align-self:flex-end;background:var(--sf-accent,#38bdf8);color:#06111f;}'
+'#pane-guide .gmsg.guide{align-self:flex-start;background:var(--sf-surface-2,#123152);border:1px solid var(--sf-border,#274b6d);}'
+'#pane-guide .gmsg .member{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:6px 0;border-top:1px solid var(--sf-border,#274b6d);}'
+'#pane-guide .gmsg .member .who small{display:block;opacity:.75;font-size:.8rem;}'
+'#pane-guide .gchips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;}'
+'#pane-guide .gchips button{min-height:40px;font-size:.82rem;}'
+'#pane-guide .grow{display:flex;gap:6px;}'
+'#pane-guide .grow input{flex:1;}';

function inject(){
  if(!document.getElementById('sfGuideCss')){
    var st=document.createElement('style'); st.id='sfGuideCss'; st.textContent=CSS;
    document.head.appendChild(st);
  }
  var sheet=document.getElementById('sheet');
  if(sheet && !document.getElementById('pane-guide')){
    var pane=document.createElement('div');
    pane.className='pane'; pane.id='pane-guide';
    pane.innerHTML='<h2><span>'+esc(t('g.title'))+'</span><button class="x" aria-label="Close">✕</button></h2>'
      +'<div class="gmsgs" id="guideMsgs"></div>'
      +'<div class="gchips">'
      +'<button data-gchip="'+esc(t('g.chipFood'))+'">'+esc(t('g.chipFood'))+'</button>'
      +'<button data-gchip="'+esc(t('g.chipCoffee'))+'">'+esc(t('g.chipCoffee'))+'</button>'
      +'<button data-gchip="'+esc(t('g.chipLift'))+'">'+esc(t('g.chipLift'))+'</button>'
      +'<button data-gchip="'+esc(t('g.chipHut'))+'">'+esc(t('g.chipHut'))+'</button>'
      +'<button data-gchip="'+esc(t('g.chipPark'))+'">'+esc(t('g.chipPark'))+'</button>'
      +'</div>'
      +'<div class="grow"><input type="text" id="guideInput" placeholder="'+esc(t('g.ph'))+'" aria-label="'+esc(t('g.title'))+'">'
      +'<button class="btn primary" id="guideSend">'+esc(t('g.send'))+'</button></div>'
      +'<p class="note">'+esc(t('g.foot'))+'</p>';
    sheet.appendChild(pane);
    var x=pane.querySelector('.x');
    if(x) x.addEventListener('click', function(){ if(window.SF&&SF.closeSheet) SF.closeSheet(); });
    pane.querySelectorAll('[data-gchip]').forEach(function(b){
      b.addEventListener('click', function(){ ask(b.getAttribute('data-gchip')); });
    });
    var inp=pane.querySelector('#guideInput');
    var send=function(){ ask(inp.value); inp.value=''; };
    pane.querySelector('#guideSend').addEventListener('click', send);
    inp.addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); send(); } });
  }
  // entry buttons: end of the Search pane + end of the Settings pane
  ['pane-search','pane-settings'].forEach(function(pid){
    var p=document.getElementById(pid);
    if(p && !p.querySelector('[data-guide-open]')){
      var row=document.createElement('div');
      row.className='row'; row.style.marginTop='10px';
      row.innerHTML='<button class="btn block" data-guide-open="1">'+esc(t('g.openRow'))+'</button>';
      row.querySelector('[data-guide-open]').addEventListener('click', openGuide);
      p.appendChild(row);
    }
  });
  loadData();
}

if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', inject);
else inject();

window.SFGuide = { open:openGuide, ask:ask };
})();
