/* sf-daycard.js — SnowForecast shareable Day Card / Heat Map (Feature 3).
   Pure client-side canvas render from ONE recap day (the same day
   object sf-recap.js builds: {date, resort, stats, tracks:[{points}]}).
   - Two styles: "Day card" (the day's track as one glowing line on a
     dark card + headline stats) and "Heat map" (the track drawn
     segment-by-segment, coloured by speed — blue slow → red fast).
   - Two formats: Story 1080x1920 (9:16) and Post 1080x1350 (4:5).
   - Optional group photo: picked with <input type=file>, drawn into
     the card from the LOCAL file only. It is never uploaded anywhere —
     the UI says so, and this file makes no network calls at all.
   - Share: navigator.share with the PNG file when the browser can
     share files; otherwise (and on Download) a plain PNG download.
   Stats come from the day's own aggregates (sf-recap / SFStats):
   vertical = descent (loss) when altitude data exists, else ascent
   (gain), labelled as what it is; missing stats render as "—".
   A day with no GPS points still gets a stats card, with an honest
   note that there is no track to draw. */
(function(){
'use strict';

var STR = {
he:{
  'dc.title':'כרטיס היום', 'dc.style':'סגנון', 'dc.dayCard':'כרטיס יום', 'dc.heat':'מפת חום',
  'dc.format':'פורמט', 'dc.story':'סטורי 9:16', 'dc.post':'פוסט 4:5',
  'dc.photo':'📷 הוספת תמונת קבוצה', 'dc.photoRemove':'הסרת התמונה',
  'dc.photoNote':'התמונה נשארת במכשיר שלכם — היא מצוירת לתוך הכרטיס מקומית ולא עולה לשום שרת.',
  'dc.share':'↗️ שיתוף', 'dc.download':'⬇️ הורדת PNG', 'dc.close':'סגירה',
  'dc.noTrack':'אין מסלול GPS ליום הזה — הכרטיס מציג סטטיסטיקות בלבד.',
  'dc.verticalDown':'ירידה מצטברת', 'dc.verticalUp':'עלייה מצטברת',
  'dc.distance':'מרחק', 'dc.duration':'משך', 'dc.topSpeed':'מהירות מרבית', 'dc.runs':'ריצות',
  'dc.slow':'איטי', 'dc.fast':'מהיר', 'dc.heatNote':'צבע המסלול = מהירות',
  'dc.shared':'שותף.', 'dc.err':'לא ניתן ליצור את הכרטיס — נסו שוב.'
},
en:{
  'dc.title':'Day card', 'dc.style':'Style', 'dc.dayCard':'Day card', 'dc.heat':'Heat map',
  'dc.format':'Format', 'dc.story':'Story 9:16', 'dc.post':'Post 4:5',
  'dc.photo':'📷 Add a group photo', 'dc.photoRemove':'Remove photo',
  'dc.photoNote':'The photo stays on your device — it is drawn into the card locally and never uploaded anywhere.',
  'dc.share':'↗️ Share', 'dc.download':'⬇️ Download PNG', 'dc.close':'Close',
  'dc.noTrack':'No GPS track for this day — the card shows stats only.',
  'dc.verticalDown':'Vertical descent', 'dc.verticalUp':'Vertical ascent',
  'dc.distance':'Distance', 'dc.duration':'Duration', 'dc.topSpeed':'Top speed', 'dc.runs':'Runs',
  'dc.slow':'slow', 'dc.fast':'fast', 'dc.heatNote':'Track colour = speed',
  'dc.shared':'Shared.', 'dc.err':'Could not render the card — please try again.'
}};
var RESORT_NAMES = { 'alpe-d-huez':"Alpe d'Huez", 'la-plagne':'La Plagne', 'val-thorens':'Val Thorens', 'hermon':'Mount Hermon' };

function lang(){ try{ var l=document.documentElement.getAttribute('lang')||'he'; return l.indexOf('en')===0?'en':'he'; }catch(e){ return 'he'; } }
function t(k, vars){ var L=STR[lang()]||STR.he; var s=(L[k]!=null?L[k]:(STR.en[k]!=null?STR.en[k]:k));
  if(vars) for(var a in vars) s=String(s).split('{'+a+'}').join(vars[a]); return s; }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function toast(msg){ try{ if(window.SF&&SF.toast) SF.toast(msg); }catch(e){} }

var CSS = ''
+'#sfDayCard{position:fixed;inset:0;z-index:1200;background:rgba(3,10,20,.88);display:none;overflow:auto;padding:14px;}'
+'#sfDayCard.open{display:block;}'
+'#sfDayCard .dc-box{max-width:430px;margin:0 auto;background:var(--sf-surface,#0d2138);color:var(--sf-text,#eef6fd);'
+'  border:1px solid var(--sf-border,#274b6d);border-radius:18px;padding:16px;}'
+'#sfDayCard h2{margin:0 0 10px;font-size:1.05rem;}'
+'#sfDayCard canvas{width:100%;height:auto;border-radius:12px;display:block;background:#06111f;}'
+'#sfDayCard .dc-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:10px 0;}'
+'#sfDayCard .dc-row label{font-size:.85rem;opacity:.75;min-width:52px;}'
+'#sfDayCard .dc-seg{display:flex;gap:4px;flex:1;}'
+'#sfDayCard .dc-seg button{flex:1;}'
+'#sfDayCard button{cursor:pointer;border:1px solid var(--sf-border,#274b6d);background:var(--sf-surface-2,#123152);'
+'  color:inherit;border-radius:999px;padding:9px 12px;font-size:.88rem;font-weight:700;font-family:inherit;min-height:44px;}'
+'#sfDayCard button.active{background:#38bdf8;color:#06111f;border-color:#38bdf8;}'
+'#sfDayCard button.primary{background:linear-gradient(135deg,#e0f7ff,#38bdf8);color:#06111f;border:0;}'
+'#sfDayCard .dc-note{font-size:.8rem;opacity:.72;line-height:1.55;margin:6px 0;}'
+'#sfDayCard input[type=file]{display:none;}';

var state = { day:null, style:'card', format:'story', photo:null, photoUrl:null };

function fmtDist(m){ if(m==null) return '—'; return m>=1000?(m/1000).toFixed(1)+' km':Math.round(m)+' m'; }
function fmtDur(sec){ if(sec==null) return '—'; sec=Math.round(sec); var h=Math.floor(sec/3600), m=Math.round((sec%3600)/60);
  return h>0 ? h+':'+('0'+m).slice(-2)+' h' : m+' min'; }
function fmtInt(n){ return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

/* Collect + simplify the day's points (lat/lon arrays per track). */
function dayTracks(day){
  var out=[];
  (day.tracks||[]).forEach(function(tr){
    var pts=(tr.points||[]).filter(function(p){ return p && p.lat!=null && p.lon!=null; });
    if(pts.length>1) out.push(pts);
  });
  return out;
}
function segSpeed(a, b){
  if(b.spd!=null) return b.spd;
  var dt=((b.t||0)-(a.t||0))/1000;
  if(dt<=0) return 0;
  var R=6371000, toR=function(x){ return x*Math.PI/180; };
  var dLa=toR(b.lat-a.lat), dLo=toR(b.lon-a.lon);
  var h=Math.sin(dLa/2)*Math.sin(dLa/2)+Math.cos(toR(a.lat))*Math.cos(toR(b.lat))*Math.sin(dLo/2)*Math.sin(dLo/2);
  return (2*R*Math.asin(Math.sqrt(h)))/dt;
}
function heatColor(f){ // f in 0..1 → blue→cyan→green→yellow→red
  var stops=[[59,130,246],[34,211,238],[74,222,128],[250,204,21],[239,68,68]];
  var x=Math.max(0,Math.min(0.999,f))*4, i=Math.floor(x), r=x-i;
  var a=stops[i], b=stops[i+1];
  return 'rgb('+Math.round(a[0]+(b[0]-a[0])*r)+','+Math.round(a[1]+(b[1]-a[1])*r)+','+Math.round(a[2]+(b[2]-a[2])*r)+')';
}
function roundRectPath(c,x,y,w,h,r){
  c.beginPath();
  if(c.roundRect){ c.roundRect(x,y,w,h,r); return; }
  c.moveTo(x+r,y); c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r);
  c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath();
}

function render(canvas){
  var day=state.day; if(!day||!canvas) return;
  var story = state.format==='story';
  var W=1080, H=story?1920:1350;
  canvas.width=W; canvas.height=H;
  var c=canvas.getContext('2d'); if(!c) return;
  var s=day.stats||{};
  var tracks=dayTracks(day);
  var hasPhoto=!!state.photo;

  var bg=c.createLinearGradient(0,0,0,H);
  bg.addColorStop(0,'#06111f'); bg.addColorStop(1,'#0d2c4a');
  c.fillStyle=bg; c.fillRect(0,0,W,H);
  var FG='#f6fbff', MUT='#9fb3c8', ACC='#7dd3fc';
  var M=70; // margin

  /* header */
  c.fillStyle=ACC; c.font='900 42px system-ui, sans-serif'; c.textAlign='left';
  c.fillText('❄ SnowForecast', M, 96);
  c.fillStyle=FG; c.font='900 68px system-ui, sans-serif';
  c.fillText((RESORT_NAMES[day.resort]||day.resort||'').slice(0,26), M, 178);
  c.fillStyle=MUT; c.font='600 38px system-ui, sans-serif';
  c.fillText(day.date||'', M, 234);

  /* layout bands */
  var mapTop=280, mapBot=hasPhoto ? (story?900:660) : (story?1060:800);
  var photoTop=mapBot+28, photoH=story?400:280;
  var headTop=(hasPhoto?photoTop+photoH:mapBot)+96;

  /* track map */
  if(tracks.length){
    var minLat=90,maxLat=-90,minLon=180,maxLon=-180,meanLat=0,n=0;
    tracks.forEach(function(pts){ pts.forEach(function(p){
      if(p.lat<minLat)minLat=p.lat; if(p.lat>maxLat)maxLat=p.lat;
      if(p.lon<minLon)minLon=p.lon; if(p.lon>maxLon)maxLon=p.lon; meanLat+=p.lat; n++;
    }); });
    meanLat/=Math.max(1,n);
    var kx=Math.cos(meanLat*Math.PI/180);
    var dx=Math.max(1e-9,(maxLon-minLon)*kx), dy=Math.max(1e-9,(maxLat-minLat));
    var areaW=W-2*M, areaH=mapBot-mapTop;
    var sc=Math.min(areaW/dx, areaH/dy);
    var ox=M+(areaW-dx*sc)/2, oy=mapTop+(areaH-dy*sc)/2;
    function proj(p){ return [ox+(p.lon-minLon)*kx*sc, oy+(maxLat-p.lat)*sc]; }
    c.save();
    roundRectPath(c, M-14, mapTop-14, areaW+28, areaH+28, 26);
    c.fillStyle='rgba(125,211,252,.05)'; c.fill();
    c.strokeStyle='rgba(125,211,252,.18)'; c.lineWidth=2; c.stroke();
    c.clip();
    if(state.style==='heat'){
      var speeds=[];
      tracks.forEach(function(pts){ for(var i=1;i<pts.length;i++) speeds.push(segSpeed(pts[i-1],pts[i])); });
      speeds.sort(function(a,b){ return a-b; });
      var p95=speeds.length?speeds[Math.floor(speeds.length*0.95)]:0;
      if(p95<=0) p95=1;
      c.lineWidth=8; c.lineCap='round'; c.lineJoin='round'; c.globalAlpha=0.9;
      tracks.forEach(function(pts){
        for(var i=1;i<pts.length;i++){
          var a=proj(pts[i-1]), b=proj(pts[i]);
          c.strokeStyle=heatColor(Math.min(1, segSpeed(pts[i-1],pts[i])/p95));
          c.beginPath(); c.moveTo(a[0],a[1]); c.lineTo(b[0],b[1]); c.stroke();
        }
      });
      c.globalAlpha=1;
    } else {
      var grad=c.createLinearGradient(M,mapTop,W-M,mapBot);
      grad.addColorStop(0,'#22d3ee'); grad.addColorStop(1,'#e0218a');
      c.strokeStyle=grad; c.lineWidth=7; c.lineCap='round'; c.lineJoin='round';
      c.shadowColor='rgba(56,189,248,.55)'; c.shadowBlur=16;
      tracks.forEach(function(pts){
        c.beginPath();
        pts.forEach(function(p,i){ var q=proj(p); if(i===0) c.moveTo(q[0],q[1]); else c.lineTo(q[0],q[1]); });
        c.stroke();
      });
      c.shadowBlur=0;
      var first=tracks[0][0], last=tracks[tracks.length-1][tracks[tracks.length-1].length-1];
      var pf=proj(first), pl=proj(last);
      c.fillStyle='#4ade80'; c.beginPath(); c.arc(pf[0],pf[1],11,0,7); c.fill();
      c.fillStyle='#f87171'; c.beginPath(); c.arc(pl[0],pl[1],11,0,7); c.fill();
    }
    c.restore();
    if(state.style==='heat'){
      var lx=M, ly=mapBot+34, lw=260;
      var hg=c.createLinearGradient(lx,0,lx+lw,0);
      for(var gi=0;gi<=4;gi++) hg.addColorStop(gi/4, heatColor(gi/4));
      c.fillStyle=hg; c.fillRect(lx,ly,lw,12);
      c.fillStyle=MUT; c.font='600 26px system-ui, sans-serif';
      c.fillText(t('dc.heatNote')+' · '+t('dc.slow')+' → '+t('dc.fast'), lx, ly+44);
    }
  } else {
    c.fillStyle=MUT; c.font='600 34px system-ui, sans-serif';
    c.fillText(t('dc.noTrack'), M, mapTop+60);
  }

  /* group photo (local file only — never uploaded) */
  if(hasPhoto){
    c.save();
    roundRectPath(c, M, photoTop, W-2*M, photoH, 22); c.clip();
    var img=state.photo, iw=img.naturalWidth||img.width, ih=img.naturalHeight||img.height;
    if(iw&&ih){
      var psc=Math.max((W-2*M)/iw, photoH/ih);
      c.drawImage(img, M+(W-2*M-iw*psc)/2, photoTop+(photoH-ih*psc)/2, iw*psc, ih*psc);
    }
    c.restore();
  }

  /* headline vertical */
  var vert = (s.loss!=null) ? {v:s.loss, label:t('dc.verticalDown')} : (s.gain!=null ? {v:s.gain, label:t('dc.verticalUp')} : {v:null, label:t('dc.verticalDown')});
  c.fillStyle=MUT; c.font='700 36px system-ui, sans-serif';
  c.fillText(vert.label, M, headTop);
  c.fillStyle=FG; c.font='900 118px system-ui, sans-serif';
  c.fillText(vert.v==null?'—':(fmtInt(vert.v)+' m'), M, headTop+118);

  /* stat grid 2x2 */
  var cells=[
    [t('dc.distance'), fmtDist(s.distance||0)],
    [t('dc.duration'), fmtDur(s.duration||0)],
    [t('dc.topSpeed'), s.topSpeed?((s.topSpeed*3.6).toFixed(0)+' km/h'):'—'],
    [t('dc.runs'), (s.runs==null?'—':String(s.runs))]
  ];
  var gy=headTop+210, colW=(W-2*M)/2;
  cells.forEach(function(cell,i){
    var x=M+(i%2)*colW, y=gy+Math.floor(i/2)*128;
    c.fillStyle=MUT; c.font='700 32px system-ui, sans-serif'; c.fillText(cell[0], x, y);
    c.fillStyle=FG; c.font='900 54px system-ui, sans-serif'; c.fillText(cell[1], x, y+58);
  });

  /* footer */
  c.fillStyle=MUT; c.font='600 30px system-ui, sans-serif';
  c.fillText('snowforcast.vercel.app', M, H-56);
}

function ensureOverlay(){
  var ov=document.getElementById('sfDayCard');
  if(ov) return ov;
  if(!document.getElementById('sfDayCardCss')){
    var st=document.createElement('style'); st.id='sfDayCardCss'; st.textContent=CSS;
    document.head.appendChild(st);
  }
  ov=document.createElement('div'); ov.id='sfDayCard';
  ov.innerHTML='<div class="dc-box">'
    +'<h2>'+esc(t('dc.title'))+'</h2>'
    +'<canvas id="dcCanvas" width="1080" height="1920"></canvas>'
    +'<div class="dc-row"><label>'+esc(t('dc.style'))+'</label><div class="dc-seg">'
    +'<button data-dc-style="card" class="active">'+esc(t('dc.dayCard'))+'</button>'
    +'<button data-dc-style="heat">'+esc(t('dc.heat'))+'</button></div></div>'
    +'<div class="dc-row"><label>'+esc(t('dc.format'))+'</label><div class="dc-seg">'
    +'<button data-dc-format="story" class="active">'+esc(t('dc.story'))+'</button>'
    +'<button data-dc-format="post">'+esc(t('dc.post'))+'</button></div></div>'
    +'<div class="dc-row"><button id="dcPhotoBtn">'+esc(t('dc.photo'))+'</button>'
    +'<button id="dcPhotoRm" hidden>'+esc(t('dc.photoRemove'))+'</button>'
    +'<input type="file" id="dcPhotoInput" accept="image/*"></div>'
    +'<p class="dc-note">'+esc(t('dc.photoNote'))+'</p>'
    +'<div class="dc-row"><button id="dcShare" class="primary">'+esc(t('dc.share'))+'</button>'
    +'<button id="dcDownload">'+esc(t('dc.download'))+'</button>'
    +'<button id="dcClose">'+esc(t('dc.close'))+'</button></div>'
    +'</div>';
  document.body.appendChild(ov);
  function seg(attr, key){
    ov.querySelectorAll('[data-dc-'+attr+']').forEach(function(b){
      b.addEventListener('click', function(){
        state[key]=b.getAttribute('data-dc-'+attr);
        ov.querySelectorAll('[data-dc-'+attr+']').forEach(function(x){ x.classList.toggle('active', x===b); });
        render(ov.querySelector('#dcCanvas'));
      });
    });
  }
  seg('style','style'); seg('format','format');
  var input=ov.querySelector('#dcPhotoInput');
  ov.querySelector('#dcPhotoBtn').addEventListener('click', function(){ input.click(); });
  input.addEventListener('change', function(){
    var f=input.files&&input.files[0]; if(!f) return;
    if(state.photoUrl) URL.revokeObjectURL(state.photoUrl);
    state.photoUrl=URL.createObjectURL(f);
    var img=new Image();
    img.onload=function(){ state.photo=img; ov.querySelector('#dcPhotoRm').hidden=false; render(ov.querySelector('#dcCanvas')); };
    img.src=state.photoUrl;
  });
  ov.querySelector('#dcPhotoRm').addEventListener('click', function(){
    state.photo=null;
    if(state.photoUrl){ URL.revokeObjectURL(state.photoUrl); state.photoUrl=null; }
    input.value=''; this.hidden=true; render(ov.querySelector('#dcCanvas'));
  });
  ov.querySelector('#dcClose').addEventListener('click', function(){ ov.classList.remove('open'); });
  ov.querySelector('#dcDownload').addEventListener('click', function(){ download(ov); });
  ov.querySelector('#dcShare').addEventListener('click', function(){ share(ov); });
  return ov;
}
function canvasBlob(ov){
  return new Promise(function(res){
    var cv=ov.querySelector('#dcCanvas');
    if(cv.toBlob) cv.toBlob(function(b){ res(b); }, 'image/png');
    else res(null);
  });
}
function download(ov){
  canvasBlob(ov).then(function(b){
    if(!b){ toast(t('dc.err')); return; }
    var a=document.createElement('a');
    a.href=URL.createObjectURL(b);
    a.download='snowforecast-day-'+(state.day?state.day.date:'')+'-'+state.format+(state.style==='heat'?'-heat':'')+'.png';
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
  });
}
function share(ov){
  canvasBlob(ov).then(function(b){
    if(!b){ toast(t('dc.err')); return; }
    var file=null;
    try{ file=new File([b], 'snowforecast-day.png', {type:'image/png'}); }catch(e){}
    if(file && navigator.share && navigator.canShare && navigator.canShare({files:[file]})){
      navigator.share({files:[file], title:'SnowForecast'}).then(function(){ toast(t('dc.shared')); }).catch(function(){});
    } else if(navigator.share){
      navigator.share({title:'SnowForecast', text:'SnowForecast — '+(state.day?state.day.date:'')}).catch(function(){ download(ov); });
    } else {
      download(ov);
    }
  });
}
function open(day){
  if(!day) return;
  state.day=day; state.style='card'; state.format='story';
  state.photo=null;
  if(state.photoUrl){ URL.revokeObjectURL(state.photoUrl); state.photoUrl=null; }
  var ov=ensureOverlay();
  ov.querySelectorAll('[data-dc-style]').forEach(function(x){ x.classList.toggle('active', x.getAttribute('data-dc-style')==='card'); });
  ov.querySelectorAll('[data-dc-format]').forEach(function(x){ x.classList.toggle('active', x.getAttribute('data-dc-format')==='story'); });
  var rm=ov.querySelector('#dcPhotoRm'); if(rm) rm.hidden=true;
  var inp=ov.querySelector('#dcPhotoInput'); if(inp) inp.value='';
  ov.classList.add('open');
  render(ov.querySelector('#dcCanvas'));
}

window.SFDayCard = { open:open, render:render };
})();
