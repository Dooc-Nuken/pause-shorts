// ==UserScript==
// @name         Pause Shorts
// @namespace    https://github.com/Dooc-Nuken/pause-shorts
// @version      0.1.0
// @description  Rend visible le temps passé sur YouTube Shorts, Instagram Reels et TikTok. Propose des pauses, n'impose rien. Aucune donnée envoyée.
// @author       dooc
// @license      MIT
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://www.instagram.com/*
// @match        https://www.tiktok.com/*
// @noframes
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @homepageURL  https://github.com/Dooc-Nuken/pause-shorts
// @updateURL    https://raw.githubusercontent.com/Dooc-Nuken/pause-shorts/main/pause-shorts.user.js
// @downloadURL  https://raw.githubusercontent.com/Dooc-Nuken/pause-shorts/main/pause-shorts.user.js
// ==/UserScript==

/* global module, GM_getValue, GM_setValue, GM_registerMenuCommand */

(function () {
  'use strict';

  /* =====================================================================
   * Logique pure : aucune dépendance au navigateur, testée sous Node.
   * ===================================================================== */

  const DEFAULT_SETTINGS = {
    startHour: 4, // la journée commence à 4 h : 1 h du matin compte pour la veille
  };

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  /** Clé du jour 'AAAA-MM-JJ', décalée de startHour heures. */
  function dayKey(date, startHour) {
    const h = startHour === undefined ? DEFAULT_SETTINGS.startHour : startHour;
    const d = new Date(date.getTime() - h * 3600e3);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** Plateforme de vidéos courtes de l'adresse, ou null si la page n'en est pas une. */
  function platformOf(href) {
    let u;
    try {
      u = new URL(href);
    } catch (e) {
      return null;
    }
    const host = u.hostname;
    const path = u.pathname;
    if (/(^|\.)youtube\.com$/.test(host)) return /^\/shorts(\/|$)/.test(path) ? 'youtube' : null;
    if (/(^|\.)instagram\.com$/.test(host)) return /^\/reels?(\/|$)/.test(path) ? 'instagram' : null;
    if (/(^|\.)tiktok\.com$/.test(host)) return 'tiktok';
    return null;
  }

  /** 42 → '42 s' ; 754 → '12 min' ; 3900 → '1 h 05'. */
  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h ${pad(m % 60)}`;
  }

  function emptyDay() {
    return { sec: 0, byPlatform: {} };
  }

  /** Ajoute des secondes au jour donné. Retourne un nouvel objet days. */
  function addSeconds(days, key, platform, sec) {
    const out = Object.assign({}, days);
    const day = Object.assign(emptyDay(), out[key]);
    day.byPlatform = Object.assign({}, day.byPlatform);
    day.sec += sec;
    if (platform) day.byPlatform[platform] = (day.byPlatform[platform] || 0) + sec;
    out[key] = day;
    return out;
  }

  const Core = { DEFAULT_SETTINGS, dayKey, platformOf, formatDuration, emptyDay, addSeconds };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Core;
    return;
  }

  /* =====================================================================
   * Navigateur : stockage, suivi du temps, interface.
   * ===================================================================== */

  const store = {
    get(key, fallback) {
      const v = GM_getValue(key);
      return v === undefined ? fallback : v;
    },
    set(key, value) {
      GM_setValue(key, value);
    },
  };

  function settings() {
    return Object.assign({}, DEFAULT_SETTINGS, store.get('settings', {}));
  }

  function today() {
    return dayKey(new Date(), settings().startHour);
  }

  function days() {
    return store.get('days', {});
  }

  function todayData() {
    return Object.assign(emptyDay(), days()[today()]);
  }

  /* ---------- Suivi du temps ---------- */

  /** Une vidéo joue, à l'écran, dans un onglet visible. */
  function videoPlaying() {
    if (document.visibilityState !== 'visible') return false;
    for (const v of document.querySelectorAll('video')) {
      if (v.paused || v.ended || v.readyState < 2) continue;
      const r = v.getBoundingClientRect();
      if (r.width > 0 && r.bottom > 0 && r.top < window.innerHeight) return true;
    }
    return false;
  }

  let pending = 0; // secondes pas encore écrites
  let pendingPlatform = null;

  function flush() {
    if (!pending) return;
    store.set('days', addSeconds(days(), today(), pendingPlatform, pending));
    pending = 0;
  }

  /* ---------- Interface (Shadow DOM : le style du site ne la touche pas) ---------- */

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
    .badge {
      position: fixed; left: 12px; bottom: 12px; z-index: 2147483646;
      background: rgba(20, 20, 20, .82); color: #fff; border: 1px solid rgba(255,255,255,.18);
      border-radius: 999px; padding: 6px 12px; font-size: 13px; cursor: pointer;
      backdrop-filter: blur(4px); user-select: none;
    }
    .badge:hover { background: rgba(40, 40, 40, .92); }
    .hidden { display: none !important; }
  `;

  let root = null;
  let badge = null;

  function mountUI() {
    if (root || !document.body) return;
    const host = document.createElement('pause-shorts');
    document.documentElement.appendChild(host);
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="badge hidden" title="Pause Shorts"></div>`;
    badge = root.querySelector('.badge');
  }

  function renderBadge(platform) {
    if (!badge) return;
    badge.classList.toggle('hidden', !platform);
    if (platform) badge.textContent = `⏱ ${formatDuration(todayData().sec + pending)} aujourd'hui`;
  }

  /* ---------- Boucle principale ---------- */

  let ticks = 0;

  function tick() {
    mountUI();
    const platform = platformOf(location.href);
    if (platform && videoPlaying()) {
      if (pendingPlatform && pendingPlatform !== platform) flush();
      pendingPlatform = platform;
      pending += 1;
    }
    if (++ticks % 5 === 0) flush();
    renderBadge(platform);
  }

  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', flush);
  window.addEventListener('pagehide', flush);
})();
