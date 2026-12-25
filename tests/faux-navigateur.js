/*
 * Faux navigateur à horloge simulée : charge le script entier (partie navigateur comprise)
 * et fait avancer le temps à la demande. Plusieurs onglets partagent le même stockage GM_*.
 * PS_SOURCE=<fichier> permet de mesurer une autre version du script.
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(process.env.PS_SOURCE || path.join(__dirname, '..', 'pause-shorts.user.js'), 'utf8');

function element() {
  const listeners = {};
  return {
    listeners,
    nodeType: 1, style: {}, textContent: '', className: '', isConnected: true, children: [],
    get classList() {
      const list = () => this.className.split(' ').filter(Boolean);
      const set = (c, on) => { this.className = list().filter((x) => x !== c).concat(on ? [c] : []).join(' '); };
      return {
        add: (c) => set(c, true), remove: (c) => set(c, false), toggle: (c, on) => set(c, on),
        contains: (c) => list().includes(c),
      };
    },
    append(...kids) { this.children.push(...kids); },
    appendChild(kid) { this.children.push(kid); return kid; },
    replaceChildren(...kids) { this.children = kids; },
    setAttribute() {},
    addEventListener(type, fn) { listeners[type] = fn; },
    attachShadow() { this.shadow = element(); return this.shadow; },
  };
}

function fakeVideo(src = 'blob:1') {
  return {
    paused: false, ended: false, readyState: 4, currentTime: 0, duration: 30, currentSrc: src, isConnected: true,
    box: { left: 0, top: 0, right: 400, bottom: 700 },
    getBoundingClientRect() { return this.box; },
    pause() { this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); },
  };
}

/** Un monde : une horloge et un stockage, communs aux onglets ouverts dedans. */
function world(start, seed = {}) {
  const w = { now: start.getTime(), data: {}, tabs: [], failWrites: false };
  const settings = { entryScreen: false, breakEvery: 240, dailyGoal: 600 };
  for (const [k, v] of Object.entries(Object.assign({ settings }, seed))) w.data[k] = JSON.stringify(v);
  w.get = (k) => (k in w.data ? JSON.parse(w.data[k]) : undefined);

  /** Écriture dans le stockage commun : les onglets à l'écoute sont prévenus, comme par l'extension. */
  w.write = (k, v, from) => {
    w.data[k] = JSON.stringify(v);
    for (const tab of w.tabs) {
      if (tab.listeners[k]) tab.listeners[k](k, undefined, w.get(k), tab !== from);
    }
  };

  w.open = (href) => {
    const u = new URL(href);
    const tab = { videos: [fakeVideo()], visibility: 'visible', ticks: null };
    const events = {};
    const listeners = {};
    tab.listeners = listeners;
    const body = element();
    const document = {
      body, head: element(), documentElement: element(),
      createElement: () => element(),
      addEventListener: (type, fn) => { events[type] = fn; },
      querySelectorAll: (sel) => (sel === 'video' ? tab.videos : []),
      get visibilityState() { return tab.visibility; },
    };
    class FakeDate extends Date {
      constructor(...args) { super(...(args.length ? args : [w.now])); }
      static now() { return w.now; }
    }
    const context = {
      document, Date: FakeDate, URL, console,
      location: { href: u.href, pathname: u.pathname, hostname: u.hostname },
      window: { innerWidth: 1000, innerHeight: 800, addEventListener: (type, fn) => { events[type] = fn; } },
      setInterval: (fn) => { tab.ticks = fn; return 1; },
      clearInterval() {}, setTimeout() {}, requestAnimationFrame() {}, cancelAnimationFrame() {},
      GM_getValue: (k) => w.get(k),
      GM_setValue: (k, v) => {
        if (w.failWrites) throw new Error('quota');
        w.write(k, v, tab);
      },
      GM_addValueChangeListener: (k, fn) => { listeners[k] = fn; },
      GM_registerMenuCommand: (label, fn) => { tab.menu = fn; },
    };
    vm.runInNewContext(SRC, context);
    tab.badge = () => {
      const host = document.documentElement.children.find((e) => e.shadow);
      const badge = host && host.shadow.children.find((e) => e.className && e.className.startsWith('badge'));
      return badge ? badge.textContent : '';
    };
    const shadow = () => {
      const host = document.documentElement.children.find((e) => e.shadow);
      return host && host.shadow;
    };
    const textOf = (node) => (typeof node === 'string' ? node
      : node.children.length ? node.children.map(textOf).join(' ') : node.textContent);
    const find = (node, label) => {
      if (!node || typeof node === 'string') return null;
      if (node.listeners.click && textOf(node) === label) return node;
      return node.children.map((kid) => find(kid, label)).find(Boolean) || null;
    };
    const layerNode = () => shadow().children.find((e) => e.className && e.className.startsWith('layer'));
    /** Texte de la carte ouverte, et clic sur l'un de ses boutons. */
    tab.card = () => textOf(layerNode());
    tab.click = (label) => find(layerNode(), label).listeners.click({ isTrusted: true, target: null });
    tab.go = (next) => {
      const n = new URL(next, context.location.href);
      Object.assign(context.location, { href: n.href, pathname: n.pathname });
    };
    tab.hide = () => { tab.visibility = 'hidden'; if (events.visibilitychange) events.visibilitychange(); };
    tab.show = () => { tab.visibility = 'visible'; if (events.visibilitychange) events.visibilitychange(); };
    tab.close = () => { if (events.pagehide) events.pagehide(); w.tabs.splice(w.tabs.indexOf(tab), 1); };
    w.tabs.push(tab);
    return tab;
  };

  /** Avance de sec secondes ; chaque onglet bat toutes les every ms, décalé des autres. */
  w.run = (sec, every = 1000) => {
    const end = w.now + sec * 1000;
    while (w.now + every <= end) {
      const from = w.now;
      w.tabs.forEach((tab, i) => {
        w.now = from + every - (w.tabs.length - 1 - i) * 300;
        tab.ticks();
      });
      w.now = from + every;
    }
    w.now = end;
  };

  /** Temps écrit, tous jours confondus, après avoir masqué les onglets (ce qui écrit le reste). */
  w.counted = () => {
    w.tabs.forEach((tab) => tab.hide());
    return Object.values(w.get('days') || {}).reduce((n, d) => n + d.sec, 0);
  };
  return w;
}

module.exports = { world, fakeVideo };
