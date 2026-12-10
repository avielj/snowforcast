/* sf-3d.js — 3D terrain view for the map pages (Feature 5).
   A SEPARATE full-screen view, opened from the Settings pane — the
   working 2D Leaflet map stays the default and is not touched,
   reloaded or re-styled; closing the 3D screen destroys the WebGL
   map and returns to exactly the 2D state left behind.
   Engine: MapLibre GL (loaded from CDN only when the view is first
   opened, so the 2D/offline path never pays for it), with:
   - OSM raster tiles draped over a free terrain DEM (AWS terrarium
     tiles, no key), hillshade + terrain exaggeration, pitch enabled;
   - the resort's own pistes (coloured by difficulty) and lifts as
     line overlays, from the same data/<slug>.json the 2D map uses
     (service-worker cached);
   - friend markers from the same SF.Friends store the 2D map shows
     (visible points only; SOS points render red) + my start point.
   Terrain tiles need a network connection: offline, the screen says
   so plainly instead of pretending (the 2D offline map is unaffected
   and remains the tool for no-signal use). */
(function(){
'use strict';

var STR = {
he:{
  'd.openRow':'🌐 תצוגת 3D של ההר',
  'd.title':'תצוגת 3D', 'd.close':'✕ סגירה למפה הרגילה',
  'd.loading':'טוען תצוגת 3D…',
  'd.err':'תצוגת ה־3D לא נטענה — היא דורשת חיבור רשת (אריחי שטח ומנוע WebGL). המפה הרגילה ממשיכה לעבוד גם באופליין.',
  'd.note':'שטח תלת־ממדי + מסלולים, מעליות וחברים. גררו בשני אצבעות / Ctrl כדי להטות ולסובב.'
},
en:{
  'd.openRow':'🌐 3D view of the mountain',
  'd.title':'3D view', 'd.close':'✕ Back to the 2D map',
  'd.loading':'Loading the 3D view…',
  'd.err':'The 3D view could not load — it needs a network connection (terrain tiles + WebGL engine). The regular map keeps working offline.',
  'd.note':'3D terrain + pistes, lifts and friends. Two-finger drag / Ctrl-drag to tilt and rotate.'
}};
var DIFF_COLOR = {green:'#22c55e', blue:'#3b82f6', red:'#ef4444', black:'#111827'};
var ML_JS='https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js';
var ML_CSS='https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css';
var DEM_URL='https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';

function lang(){ try{ var l=document.documentElement.getAttribute('lang')||'he'; return l.indexOf('en')===0?'en':'he'; }catch(e){ return 'he'; } }
function t(k){ var L=STR[lang()]||STR.he; return L[k]!=null?L[k]:(STR.en[k]!=null?STR.en[k]:k); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function cfg(){ try{ return (window.SF&&SF.getCfg)?SF.getCfg():{}; }catch(e){ return {}; } }

var CSS=''
+'#sf3d{position:fixed;inset:0;z-index:1300;background:#06111f;display:none;flex-direction:column;}'
+'#sf3d.open{display:flex;}'
+'#sf3d .d-head{display:flex;gap:8px;align-items:center;padding:10px 12px;color:#eef6fd;'
+'  background:rgba(6,17,31,.92);font-family:Inter,system-ui,sans-serif;}'
+'#sf3d .d-head b{font-size:1rem;}'
+'#sf3d .d-head .d-note{font-size:.78rem;opacity:.7;flex:1;}'
+'#sf3d .d-head button{cursor:pointer;border:1px solid #274b6d;background:#123152;color:#eef6fd;'
+'  border-radius:999px;padding:9px 14px;font-weight:700;font-family:inherit;min-height:44px;}'
+'#sf3dMap{flex:1;min-height:0;}'
+'#sf3d .d-err{color:#f6fbff;font-family:Inter,system-ui,sans-serif;padding:22px;line-height:1.7;}'
+'#sf3d .d-load{color:#9fb3c8;font-family:Inter,system-ui,sans-serif;padding:22px;}'
+'.sf3d-friend{width:34px;height:34px;border-radius:50%;border:2px solid #fff;color:#fff;'
+'  display:flex;align-items:center;justify-content:center;font:800 13px Inter,system-ui,sans-serif;'
+'  box-shadow:0 1px 6px rgba(0,0,0,.45);}'
+'.sf3d-me{width:18px;height:18px;border-radius:50%;background:#1c8a3c;border:3px solid #fff;'
+'  box-shadow:0 0 0 2px rgba(0,0,0,.3);}';

var mlLoading=null, map3d=null;

function loadMapLibre(){
  if(window.maplibregl) return Promise.resolve(true);
  if(mlLoading) return mlLoading;
  mlLoading=new Promise(function(res){
    try{
      var link=document.createElement('link');
      link.rel='stylesheet'; link.href=ML_CSS; document.head.appendChild(link);
      var sc=document.createElement('script');
      sc.src=ML_JS; sc.async=true;
      sc.onload=function(){ res(!!window.maplibregl); };
      sc.onerror=function(){ res(false); };
      document.head.appendChild(sc);
      setTimeout(function(){ res(!!window.maplibregl); }, 15000);
    }catch(e){ res(false); }
  });
  return mlLoading;
}
function loadData(){
  var sl=cfg().slug; if(!sl) return Promise.resolve(null);
  return fetch('data/'+sl+'.json').then(function(r){ return r.ok?r.json():null; }).catch(function(){ return null; });
}
function initials(name){
  var parts=String(name||'?').trim().split(/\s+/).filter(Boolean);
  var a=parts.length?parts[0].charAt(0):'?';
  var b=parts.length>1?parts[parts.length-1].charAt(0):'';
  return (a+b).toUpperCase();
}

function buildMap(container, DATA){
  var c=cfg();
  var start=(window.SFMap&&SFMap.getStart)?SFMap.getStart():null;
  var centre=start?[start[1],start[0]]:(c.centre?[c.centre[1],c.centre[0]]:[6.07,45.09]);
  var map=new maplibregl.Map({
    container:container,
    style:{
      version:8,
      glyphs:'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
      sources:{
        osm:{ type:'raster', tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize:256,
          attribution:'© OpenStreetMap contributors' },
        dem:{ type:'raster-dem', tiles:[DEM_URL], encoding:'terrarium', tileSize:256, maxzoom:15 }
      },
      layers:[
        { id:'bg', type:'background', paint:{ 'background-color':'#0a1c30' } },
        { id:'hillshade', type:'hillshade', source:'dem',
          paint:{ 'hillshade-shadow-color':'rgba(0,0,0,.45)', 'hillshade-exaggeration':0.35 } },
        { id:'osm', type:'raster', source:'osm', paint:{ 'raster-opacity':0.92 } }
      ]
    },
    center:centre, zoom:13.5, pitch:62, bearing:-18, maxPitch:78,
    attributionControl:{ compact:true }
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch:true }), 'top-right');
  map.on('load', function(){
    try{ map.setTerrain({ source:'dem', exaggeration:1.25 }); }catch(e){}
    if(DATA){
      var pistes={ type:'FeatureCollection', features:(DATA.pistes||[]).map(function(p){
        return { type:'Feature', properties:{ difficulty:p.difficulty||'blue' },
          geometry:{ type:'LineString', coordinates:p.coords } };
      }) };
      var lifts={ type:'FeatureCollection', features:(DATA.lifts||[]).map(function(l){
        return { type:'Feature', properties:{}, geometry:{ type:'LineString', coordinates:l.coords } };
      }) };
      map.addSource('pistes', { type:'geojson', data:pistes });
      map.addLayer({ id:'pistes', type:'line', source:'pistes',
        layout:{ 'line-cap':'round', 'line-join':'round' },
        paint:{ 'line-width':2.6, 'line-opacity':0.95,
          'line-color':['match',['get','difficulty'],'green',DIFF_COLOR.green,'blue',DIFF_COLOR.blue,
            'red',DIFF_COLOR.red,'black',DIFF_COLOR.black,'#888'] } });
      map.addSource('lifts', { type:'geojson', data:lifts });
      map.addLayer({ id:'lifts', type:'line', source:'lifts',
        paint:{ 'line-width':2, 'line-color':'#0b1220', 'line-opacity':0.9 } });
    }
    /* friends (same visible set as the 2D map) + my position */
    try{
      if(window.SF&&SF.Friends&&SF.Friends.list){
        SF.Friends.list().filter(function(f){ return SF.Friends.isVisible(f); }).forEach(function(f){
          var el=document.createElement('div');
          el.className='sf3d-friend';
          el.style.background=f.sos?'#dc2626':(f.color||'#38bdf8');
          el.textContent=f.kind==='meet'?'📍':initials(f.name);
          el.title=f.name||'';
          new maplibregl.Marker({ element:el }).setLngLat([f.lon,f.lat]).addTo(map);
        });
      }
      if(start){
        var me=document.createElement('div'); me.className='sf3d-me';
        new maplibregl.Marker({ element:me }).setLngLat([start[1],start[0]]).addTo(map);
      }
    }catch(e){}
  });
  return map;
}

function open3d(){
  var ov=document.getElementById('sf3d');
  if(!ov){
    if(!document.getElementById('sf3dCss')){
      var st=document.createElement('style'); st.id='sf3dCss'; st.textContent=CSS;
      document.head.appendChild(st);
    }
    ov=document.createElement('div'); ov.id='sf3d';
    ov.innerHTML='<div class="d-head"><b>'+esc(t('d.title'))+' · '+esc(cfg().resortName||cfg().slug||'')+'</b>'
      +'<span class="d-note">'+esc(t('d.note'))+'</span>'
      +'<button id="sf3dClose">'+esc(t('d.close'))+'</button></div>'
      +'<div id="sf3dMap"></div><div class="d-load" id="sf3dMsg">'+esc(t('d.loading'))+'</div>';
    document.body.appendChild(ov);
    ov.querySelector('#sf3dClose').addEventListener('click', close3d);
  }
  ov.classList.add('open');
  var msg=ov.querySelector('#sf3dMsg');
  if(msg){ msg.style.display='block'; msg.className='d-load'; msg.textContent=t('d.loading'); }
  Promise.all([loadMapLibre(), loadData()]).then(function(r){
    if(!ov.classList.contains('open')) return;
    if(!r[0]){ if(msg){ msg.className='d-err'; msg.textContent=t('d.err'); } return; }
    if(msg) msg.style.display='none';
    var holder=ov.querySelector('#sf3dMap');
    try{
      if(map3d){ try{ map3d.remove(); }catch(e){} map3d=null; }
      map3d=buildMap(holder, r[1]);
    }catch(e){
      if(msg){ msg.style.display='block'; msg.className='d-err'; msg.textContent=t('d.err'); }
    }
  });
}
function close3d(){
  var ov=document.getElementById('sf3d');
  if(ov) ov.classList.remove('open');
  if(map3d){ try{ map3d.remove(); }catch(e){} map3d=null; }
}

function inject(){
  var p=document.getElementById('pane-settings');
  if(p && !p.querySelector('[data-3d-open]')){
    var row=document.createElement('div');
    row.className='row'; row.style.marginTop='10px';
    row.innerHTML='<button class="btn block" data-3d-open="1">'+esc(t('d.openRow'))+'</button>';
    row.querySelector('[data-3d-open]').addEventListener('click', function(){
      if(window.SF&&SF.closeSheet) SF.closeSheet();
      open3d();
    });
    p.appendChild(row);
  }
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', inject);
else inject();

window.SF3D = { open:open3d, close:close3d };
})();
