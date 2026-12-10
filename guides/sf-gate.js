/* sf-gate.js — SnowForecast login gate.
   Pages opt in by loading this file AFTER supabase-config.js +
   sf-auth.js. From that moment the page's app content is hidden
   (visibility) until SFAuth resolves a signed-in user:

     - session check pending  -> full-screen overlay with a spinner
       (a few seconds of grace, longer on an OAuth return, where the
       session lands slightly after the page loads);
     - user signed in         -> overlay removed, content revealed;
     - no user                -> full-screen login overlay: branding,
       one "התחברות עם Google" button (SFAuth.signIn), error line on
       failure. Signing out while on the page re-locks it.

   The gate is a VISUAL/access layer only: it never stops page
   scripts, never touches the pages' own auth UI (#sfAuthBox keeps
   working underneath) and never unregisters service workers.

   Styles are injected by this file and fully self-contained (fixed
   dark glassy palette, matching the site's dark theme) so the gate
   looks right even on pages that do not load sf-tokens.css
   (forecast.html); --sf-accent is honoured when present.
   Depends on: window.SFAuth (guides/sf-auth.js). Safe without it:
   the gate degrades to the login overlay with an error on tap. */
(function(){
'use strict';
if(window.__sfGateLoaded) return;
window.__sfGateLoaded = true;

var LOCK_CLASS = 'sf-gate-locked';
var OVERLAY_ID = 'sfGateOverlay';
var GRACE_MS = 4000;        // normal session-check grace
var GRACE_OAUTH_MS = 9000;  // OAuth return: session arrives late
var GRACE_NOCFG_MS = 1200;  // auth not configured / SFAuth missing

/* Hide the app content as early as possible — this script runs from
   <head>, before <body> is parsed, so no gated content can flash. */
document.documentElement.classList.add(LOCK_CLASS);

var CSS = ''
+ 'html.'+LOCK_CLASS+'{overflow:hidden!important}'
+ 'html.'+LOCK_CLASS+' body>*:not(#'+OVERLAY_ID+'){visibility:hidden!important}'
+ '#'+OVERLAY_ID+'{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;'
+   'padding:20px;box-sizing:border-box;direction:rtl;'
+   'font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;'
+   'background:radial-gradient(circle at 0% 0%,rgba(56,189,248,.22),transparent 34rem),'
+   'radial-gradient(circle at 85% 5%,rgba(167,139,250,.16),transparent 30rem),'
+   'linear-gradient(135deg,#06111f 0%,#081827 48%,#10121e 100%);color:#f6fbff}'
+ '#'+OVERLAY_ID+' *{box-sizing:border-box}'
+ '#'+OVERLAY_ID+' [hidden]{display:none!important}'
+ '#'+OVERLAY_ID+' .sf-gate-card{width:min(420px,100%);text-align:center;padding:34px 28px 28px;'
+   'border-radius:28px;border:1px solid rgba(255,255,255,.14);'
+   'background:linear-gradient(135deg,rgba(255,255,255,.13),rgba(255,255,255,.05)),rgba(15,34,51,.82);'
+   'box-shadow:0 24px 80px rgba(0,0,0,.45);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}'
+ '#'+OVERLAY_ID+' .sf-gate-brand{display:flex;align-items:center;justify-content:center;gap:12px;margin-bottom:18px}'
+ '#'+OVERLAY_ID+' .sf-gate-mark{width:52px;height:52px;display:grid;place-items:center;font-size:26px;'
+   'border-radius:16px;background:linear-gradient(135deg,rgba(125,211,252,.95),rgba(14,165,233,.55));'
+   'box-shadow:0 16px 42px rgba(14,165,233,.24)}'
+ '#'+OVERLAY_ID+' .sf-gate-name{font-size:1.55rem;font-weight:900;letter-spacing:-.03em}'
+ '#'+OVERLAY_ID+' .sf-gate-copy{margin:0 0 22px;color:#c9d8e8;font-size:1.02rem;line-height:1.55}'
+ '#'+OVERLAY_ID+' .sf-gate-btn{appearance:none;border:0;cursor:pointer;width:100%;min-height:52px;'
+   'padding:13px 20px;border-radius:999px;font:inherit;font-weight:900;font-size:1rem;color:#06111f;'
+   'background:linear-gradient(135deg,#e0f7ff,#7dd3fc);box-shadow:0 14px 35px rgba(56,189,248,.22);'
+   'transition:transform .18s ease,opacity .18s ease}'
+ '#'+OVERLAY_ID+' .sf-gate-btn:hover:not(:disabled){transform:translateY(-2px)}'
+ '#'+OVERLAY_ID+' .sf-gate-btn:disabled{opacity:.65;cursor:wait}'
+ '#'+OVERLAY_ID+' .sf-gate-btn:focus-visible{outline:3px solid var(--sf-accent,#7dd3fc);outline-offset:2px}'
+ '#'+OVERLAY_ID+' .sf-gate-note{margin:16px 0 0;color:#9fb3c8;font-size:.88rem;line-height:1.5}'
+ '#'+OVERLAY_ID+' .sf-gate-error{margin:14px 0 0;color:#fb7185;font-size:.92rem;font-weight:700;line-height:1.5}'
+ '#'+OVERLAY_ID+' .sf-gate-spinner{width:44px;height:44px;margin:6px auto 14px;border-radius:50%;'
+   'border:4px solid rgba(125,211,252,.25);border-top-color:var(--sf-accent,#7dd3fc);'
+   'animation:sfGateSpin .9s linear infinite}'
+ '#'+OVERLAY_ID+' .sf-gate-loading-text{margin:0;color:#9fb3c8;font-size:.95rem}'
+ '@keyframes sfGateSpin{to{transform:rotate(360deg)}}';

function injectStyle(){
  if(document.getElementById('sf-gate-style')) return;
  var st = document.createElement('style');
  st.id = 'sf-gate-style';
  st.textContent = CSS;
  (document.head || document.documentElement).appendChild(st);
}
injectStyle();

/* ================= state ================= */
var overlay = null, elMain = null, elLoading = null, elBtn = null, elError = null;
var unlocked = false;   // content currently revealed
var decided = false;    // guest overlay shown (or unlocked) — stops the grace timer
var graceTimer = null, pollTimer = null;

function auth(){ return window.SFAuth || null; }
function currentUser(){
  var a = auth();
  try{ return (a && a.getUser) ? a.getUser() : null; }catch(e){ return null; }
}

function buildOverlay(){
  if(overlay || !document.body) return;
  overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.className = 'sf-gate-overlay';
  overlay.setAttribute('dir', 'rtl');
  overlay.setAttribute('lang', 'he');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'התחברות ל־SnowForecast');
  overlay.innerHTML =
      '<div class="sf-gate-card">'
    +   '<div class="sf-gate-brand"><span class="sf-gate-mark" aria-hidden="true">⛷️</span>'
    +   '<span class="sf-gate-name">SnowForecast</span></div>'
    +   '<div data-gate-loading>'
    +     '<div class="sf-gate-spinner" aria-hidden="true"></div>'
    +     '<p class="sf-gate-loading-text">בודקים את החיבור…</p>'
    +   '</div>'
    +   '<div data-gate-main hidden>'
    +     '<p class="sf-gate-copy">התחברו כדי לסנכרן הקלטות, חברים וסטטיסטיקות בין כל המכשירים</p>'
    +     '<button type="button" class="sf-gate-btn" data-gate-signin>התחברות עם Google</button>'
    +     '<p class="sf-gate-note">תחזית השלג, המפות והמדריכים מחכים לכם אחרי ההתחברות.</p>'
    +     '<p class="sf-gate-error" data-gate-error hidden></p>'
    +   '</div>'
    + '</div>';
  document.body.appendChild(overlay);
  elLoading = overlay.querySelector('[data-gate-loading]');
  elMain = overlay.querySelector('[data-gate-main]');
  elBtn = overlay.querySelector('[data-gate-signin]');
  elError = overlay.querySelector('[data-gate-error]');
  elBtn.addEventListener('click', onSignInClick);
}

function showGuest(){
  if(unlocked) return;
  decided = true;
  buildOverlay();
  if(!overlay) return;
  if(elLoading) elLoading.hidden = true;
  if(elMain) elMain.hidden = false;
}
function unlock(){
  if(unlocked) return;
  unlocked = true;
  decided = true;
  stopTimers();
  document.documentElement.classList.remove(LOCK_CLASS);
  if(overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
  overlay = null; elMain = elLoading = elBtn = elError = null;
}
function relock(){
  /* Signed out while on the page: hide everything again. */
  unlocked = false;
  decided = true;
  stopTimers();
  document.documentElement.classList.add(LOCK_CLASS);
  buildOverlay();
  showGuest();
}
function stopTimers(){
  if(graceTimer){ clearTimeout(graceTimer); graceTimer = null; }
  if(pollTimer){ clearInterval(pollTimer); pollTimer = null; }
}

function showError(text){
  if(!elError) return;
  elError.textContent = text;
  elError.hidden = false;
}
function onSignInClick(){
  var a = auth();
  if(elError) elError.hidden = true;
  if(!a || !a.signIn){
    showError('ההתחברות אינה זמינה כרגע — בדקו את החיבור ונסו שוב.');
    return;
  }
  elBtn.disabled = true;
  elBtn.textContent = 'מתחבר ל־Google…';
  a.signIn().then(function(r){
    if(r && r.ok) return; // success = the browser is navigating to Google
    elBtn.disabled = false;
    elBtn.textContent = 'התחברות עם Google';
    if(r && r.reason === 'provider-disabled'){
      showError('כניסה עם Google עדיין לא הופעלה באתר — נסו שוב מאוחר יותר.');
    } else if(r && r.reason === 'no-client'){
      showError('ההתחברות אינה זמינה כרגע — בדקו את החיבור ונסו שוב.');
    } else {
      showError('ההתחברות נכשלה — נסו שוב.');
    }
  }).catch(function(){
    elBtn.disabled = false;
    elBtn.textContent = 'התחברות עם Google';
    showError('ההתחברות נכשלה — נסו שוב.');
  });
}

function onAuthUser(user){
  if(user){ unlock(); return; }
  /* A null here is NOT proof of "guest" during the grace window —
     sf-auth notifies an initial null once getSession() resolves, and
     on an OAuth return the real session can land right after. Only a
     sign-out AFTER a successful unlock re-locks immediately. */
  if(unlocked) relock();
}

function graceMs(){
  var a = auth();
  if(!a || (a.configured && !a.configured())) return GRACE_NOCFG_MS;
  var oauthReturn = /access_token|refresh_token|error_description/.test(location.hash || '')
    || /[?&]code=/.test(location.search || '');
  return oauthReturn ? GRACE_OAUTH_MS : GRACE_MS;
}

function start(){
  buildOverlay();
  var a = auth();
  if(a && a.onAuthChange) a.onAuthChange(onAuthUser);
  document.addEventListener('sf-auth-change', function(e){
    onAuthUser(e && e.detail ? e.detail.user : null);
  });
  if(currentUser()){ unlock(); return; }
  /* Poll as a belt-and-braces path: covers a listener registered
     after sf-auth's first notify, and a session restored silently. */
  pollTimer = setInterval(function(){ if(currentUser()) unlock(); }, 200);
  graceTimer = setTimeout(function(){
    if(unlocked) return;
    if(currentUser()){ unlock(); return; }
    /* Fail OPEN when auth cannot be verified at all — no SFAuth, not
       configured, or no client (supabase-js CDN unreachable, e.g. offline
       on the mountain). A returning user's session cannot be restored in
       that state either, so locking would strand them outside their own
       local app. The gate only locks when a live client positively
       reports "no session". Added 2026-12-10. */
    var a2 = auth();
    if(!a2 || (a2.configured && !a2.configured()) || (a2.getClient && !a2.getClient())){
      unlock();
      return;
    }
    showGuest();
    if(pollTimer){ clearInterval(pollTimer); pollTimer = null; }
  }, graceMs());
}

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded', start);
} else {
  start();
}

window.SFGate = {
  signOut: function(){
    var a = auth();
    return (a && a.signOut) ? a.signOut() : Promise.resolve({ok:false});
  }
};
})();
