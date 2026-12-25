// ==UserScript==
// @name         Pause Shorts
// @namespace    https://github.com/Dooc-Nuken/pause-shorts
// @version      0.22.0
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
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @homepageURL  https://github.com/Dooc-Nuken/pause-shorts
// @updateURL    https://raw.githubusercontent.com/Dooc-Nuken/pause-shorts/main/pause-shorts.user.js
// @downloadURL  https://raw.githubusercontent.com/Dooc-Nuken/pause-shorts/main/pause-shorts.user.js
// ==/UserScript==

/* global module, GM_getValue, GM_setValue, GM_addValueChangeListener, GM_registerMenuCommand */

(function () {
  'use strict';

  /* =====================================================================
   * Logique pure : aucune dépendance au navigateur, testée sous Node.
   * ===================================================================== */

  const DEFAULT_SETTINGS = {
    breakEvery: 20, // minutes de vidéos courtes entre deux points d'arrêt
    dailyGoal: 30, // objectif du jour, en minutes, fixé par l'utilisateur
    readDelay: 8, // secondes avant que « Continuer » s'active sous le message
    goalMessage:
      "Tu avais prévu {objectif}. Tu en es à {temps}. Ce n'est pas un échec, c'est une information. " +
      'Ces vidéos sont choisies une à une pour te garder ici le plus longtemps possible. ' +
      'La suite t’appartient : tu peux arrêter maintenant, bloquer pour un moment, ou continuer en le choisissant.',
    grayAfter: 3, // le noir et blanc est proposé à la Xe fois où l'on continue dans la journée
    grayAuto: false,
    grayProgressive: false,
    entryScreen: true,
    entryBreath: 5, // secondes de respiration à l'entrée
    hideEntrances: false,
    quotes: true,
    alternatives: [
      "Boire un verre d'eau",
      'Marcher 5 minutes',
      "Écrire à quelqu'un que j'aime bien",
      '10 respirations lentes',
      'Ranger une seule chose',
      'Regarder dehors une minute',
      'Lire quelques pages',
      "M'étirer",
    ],
    startHour: 4, // la journée commence à 4 h : 1 h du matin compte pour la veille
    rpRate: 1, // BP dépensés pour effacer 1 RP
    companion: 'moni', // 'moni' ou 'glitch'
  };

  /** Bornes des réglages numériques [min, max]. */
  const BOUNDS = {
    breakEvery: [1, 240],
    dailyGoal: [1, 600],
    readDelay: [0, 60],
    grayAfter: [1, 50],
    entryBreath: [0, 30],
    startHour: [0, 12],
    rpRate: [1, 100],
  };

  // En attendant les dessins (spec v2, section 4).
  const COMPANIONS = { moni: { name: 'Moni', face: '🖥️' }, glitch: { name: 'Glitch', face: '👾' } };

  /** Réglages valides à partir de n'importe quoi : valeurs bornées, inconnues ignorées. */
  function sanitizeSettings(raw) {
    const out = Object.assign({}, DEFAULT_SETTINGS);
    if (!raw || typeof raw !== 'object') return out;
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (!(key in raw)) continue;
      const def = DEFAULT_SETTINGS[key];
      const v = raw[key];
      if (typeof def === 'number') {
        const n = Number(v);
        if (v === '' || v === null || !Number.isFinite(n)) continue;
        const [lo, hi] = BOUNDS[key];
        out[key] = Math.min(hi, Math.max(lo, Math.round(n)));
      } else if (typeof def === 'boolean') {
        out[key] = Boolean(v);
      } else if (typeof def === 'string') {
        const s = String(v).trim().slice(0, 2000);
        out[key] = s || def;
      } else if (Array.isArray(def)) {
        const list = (Array.isArray(v) ? v : String(v).split('\n'))
          .map((s) => String(s).trim())
          .filter(Boolean)
          .slice(0, 50);
        out[key] = list.length ? list : def.slice();
      }
    }
    if (!Object.prototype.hasOwnProperty.call(COMPANIONS, out.companion)) out.companion = DEFAULT_SETTINGS.companion;
    return out;
  }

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

  /** Page où un lecteur est attendu : sans vidéo trouvée là, c'est que la page a changé. */
  function expectsVideo(href) {
    const platform = platformOf(href);
    if (!platform) return false;
    const path = new URL(href).pathname;
    if (platform === 'youtube') return /^\/shorts\/[^/]+/.test(path);
    if (platform === 'instagram') return !/^\/reels\/audio\//.test(path); // la page d'un son est une grille
    return /^\/($|foryou|following|@[^/]+\/video\/)/.test(path); // TikTok : profils et messages n'en ont pas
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
    return { sec: 0, byPlatform: {}, videos: 0, opens: 0, continues: 0, stops: 0, sessions: 0, controlled: 0 };
  }

  function isObject(x) {
    return Boolean(x) && typeof x === 'object' && !Array.isArray(x);
  }

  /** Jours lisibles à partir de ce qui est stocké. damaged : quelque chose a dû être écarté ou converti. */
  function repairDays(raw) {
    if (!isObject(raw)) return { days: {}, damaged: true };
    let damaged = false;
    const days = {};
    const fix = (obj, field) => {
      if (field in obj && !Number.isFinite(obj[field])) {
        obj[field] = Number(obj[field]) || 0;
        damaged = true;
      }
    };
    for (const [key, value] of Object.entries(raw)) {
      if (!isObject(value)) {
        damaged = true;
        continue;
      }
      const day = Object.assign({}, value);
      for (const field of Object.keys(emptyDay())) if (field !== 'byPlatform') fix(day, field);
      if ('byPlatform' in day) {
        if (!isObject(day.byPlatform)) damaged = true;
        day.byPlatform = Object.assign({}, isObject(day.byPlatform) ? day.byPlatform : {});
        for (const pf of Object.keys(day.byPlatform)) fix(day.byPlatform, pf);
      }
      days[key] = day;
    }
    return { days, damaged };
  }

  /* ---------- BrainPoints : on gagne en s'arrêtant bien, jamais de points retirés ---------- */

  const POINTS = { budget: 50, stop: 20, spontaneous: 20, refused: 15, control: 100, free: 10 };
  const POINT_LABELS = {
    budget: 'Arrêt dans le budget', stop: "J'arrête là", spontaneous: 'Arrêt spontané',
    refused: 'Finalement non', control: 'Journée en contrôle', free: 'Journée sans vidéo', grade: 'Nouveau palier de grade',
  };
  const SPONTANEOUS_MAX = 5; // par jour
  const BUDGET_GRACE_SEC = 5 * 60; // la vidéo en cours a le droit de finir
  const MIN_SESSION_SEC = 5; // en dessous, on n'a rien regardé : la session ne compte pas

  /* ---------- Grades : temps en contrôle depuis la dernière session non contrôlée ---------- */

  const HOUR_MS = 3600e3;
  const DAY_MS = 24 * HOUR_MS;
  const MONTH_MS = 30 * DAY_MS; // durées fixes, pour des paliers toujours pareils
  const YEAR_MS = 365 * DAY_MS;

  /** Paliers [durée, BP, nom], du plus court au plus long. */
  const GRADES = [
    [HOUR_MS, 5, 'Pouce au repos'],
    [2 * HOUR_MS, 5, 'Pause-café prolongée'],
    [4 * HOUR_MS, 10, 'Scroll ? Connais pas'],
    [8 * HOUR_MS, 10, 'Enfant du contrôle'],
    [10 * HOUR_MS, 15, 'Dix doigts sous contrôle'],
    [12 * HOUR_MS, 15, 'Midi-minuit sans fil'],
    [16 * HOUR_MS, 20, 'Goûter sans écran'],
    [DAY_MS, 50, 'Lune de miel avec le réel'],
    [4 * DAY_MS, 100, 'Les Quatre Fantastiques'],
    [7 * DAY_MS, 200, 'Swipe-moi si tu peux'],
    [14 * DAY_MS, 300, 'Padawan du réel'],
    [21 * DAY_MS, 400, 'Trois semaines, reels sous contrôle'],
    [MONTH_MS, 1000, 'JeBy de la Focus'],
    [2 * MONTH_MS, 1000, 'Maître JeBy'],
    [3 * MONTH_MS, 1000, 'Saison 1 terminée'],
    [4 * MONTH_MS, 1000, "Algorithme ? C'est qui ?"],
    [5 * MONTH_MS, 1000, "Les Shorts, c'est moi qui décide"],
    [6 * MONTH_MS, 1000, "Demi-tour de l'algo"],
    [7 * MONTH_MS, 1000, 'Septième ciel du réel'],
    [8 * MONTH_MS, 1000, 'Pouce en préretraite'],
    [9 * MONTH_MS, 1000, 'Bébé du réel (9 mois, ça se fête)'],
    [10 * MONTH_MS, 1000, 'Dix mois, zéro émoi'],
    [11 * MONTH_MS, 1000, 'Presque-un-an'],
    [YEAR_MS, 10000, 'Joyeux non-anniversaire'],
    [2 * YEAR_MS, 10000, 'Terrible two du réel'],
    ...[3, 4, 5, 6, 7, 8, 9].map((n) => [n * YEAR_MS, 10000, `Vétéran du réel ★${n}`]),
    [10 * YEAR_MS, 10000, 'Le Grand Débranché'],
  ].map(([ms, bp, name]) => ({ ms, bp, name }));

  /**
   * Temps en contrôle. acc : déjà acquis avant from ; lastDay : dernier jour avec vidéo ;
   * paid : paliers payés depuis la remise à zéro ; best : paliers du meilleur grade atteint.
   */
  function newControl(now, today) {
    return { acc: 0, from: now, lastDay: today, paid: 0, best: 0 };
  }

  /** Mise en pause du compteur : à la fin du deuxième jour entier sans vidéo. */
  function pauseAt(lastDay, startHour) {
    const [y, m, d] = lastDay.split('-').map(Number);
    return new Date(y, m - 1, d + 3, startHour).getTime();
  }

  function controlTime(control, now, startHour) {
    return control.acc + Math.max(0, Math.min(now, pauseAt(control.lastDay, startHour)) - control.from);
  }

  /** Nombre de paliers atteints. */
  function gradeCount(ms) {
    return GRADES.filter((g) => ms >= g.ms).length;
  }

  function gradeOf(count) {
    return GRADES[count - 1] || null;
  }

  /** Ce que le panneau montre. best : jamais sous le grade actuel, gardé après une remise à zéro. */
  function gradeView(control, now, startHour) {
    const ms = controlTime(control, now, startHour);
    const count = gradeCount(ms);
    const next = GRADES[count] || null;
    return {
      current: gradeOf(count),
      best: gradeOf(Math.max(control.best, count)),
      next,
      ms,
      leftMs: next ? next.ms - ms : null,
      paused: now >= pauseAt(control.lastDay, startHour),
    };
  }

  const SPANS = [[YEAR_MS, 'an', 'ans'], [MONTH_MS, 'mois', 'mois'], [DAY_MS, 'jour', 'jours'], [HOUR_MS, 'h', 'h'], [60e3, 'min', 'min']];

  function spanUnit(ms) {
    return SPANS.find(([unit]) => ms >= unit) || SPANS[SPANS.length - 1];
  }

  /** « 45 min », « 5 h », « 3 jours » : une seule unité, arrondie vers le bas. */
  function formatSpan(ms) {
    const [unit, one, many] = spanUnit(ms);
    const n = Math.floor(ms / unit);
    return `${n} ${n === 1 ? one : many}`;
  }

  /** Temps restant : arrondi vers le haut, donc jamais « 0 min ». */
  function formatSpanLeft(ms) {
    const [unit] = spanUnit(ms);
    return formatSpan(Math.ceil(ms / unit) * unit);
  }

  /** Effet d'une session finie : contrôlée, le compteur continue ; non contrôlée, il repart de zéro. */
  function controlAfterSession(control, { controlled, start, end, endDay }, startHour) {
    if (controlled === null) return control;
    if (!controlled) return Object.assign({}, control, { acc: 0, from: end, lastDay: endDay, paid: 0 });
    const resumed = start > pauseAt(control.lastDay, startHour); // la pause ne compte pas
    return Object.assign({}, control, { lastDay: endDay },
      resumed ? { acc: controlTime(control, start, startHour), from: start } : {});
  }

  /** Paie les paliers franchis, chaque fois qu'on les atteint. Rien n'est jamais retiré. */
  function payGrades(control, ledger, { now, today, startHour }) {
    const count = gradeCount(controlTime(control, now, startHour));
    if (count <= control.paid) return { control, ledger };
    const bp = GRADES.slice(control.paid, count).reduce((n, g) => n + g.bp, 0);
    return {
      control: Object.assign({}, control, { paid: count, best: Math.max(control.best, count) }),
      ledger: addPoints(ledger, today, 'grade', bp),
    };
  }

  /* ---------- Badges : un geste précis, gagné une fois, jamais tiré au sort ---------- */

  const BADGES = [
    { id: 'brake', side: 'brain', name: 'Pied sur le frein', condition: '1er « J\'arrête là »', text: "Ton premier « J'arrête là ». Personne ne t'a forcé.", earned: (f) => f.halts >= 1 },
    { id: 'uturn', side: 'brain', name: 'Demi-tour', condition: '1er « Finalement non »', text: 'Tu as fait demi-tour dès l’entrée.', earned: (f) => f.refused },
    { id: 'exit', side: 'brain', name: 'Sortie de secours', condition: '10 arrêts choisis', text: 'Tu connais le chemin, maintenant.', earned: (f) => f.chosenStops >= 10 },
    { id: 'thumb', side: 'brain', name: 'Pouce libre', condition: '50 arrêts choisis', text: 'Ton pouce bosse un peu moins.', earned: (f) => f.chosenStops >= 50 },
    { id: 'chosen', side: 'brain', name: 'Rot choisi', condition: 'Budget fixé en entrant, arrêt à la fin du budget', text: "Tu as regardé, mais c'est toi qui as décidé combien.", earned: (f) => f.fullBudgets >= 1 },
    { id: 'comeback', side: 'brain', name: 'Comeback', condition: 'Retour sous l’objectif après 3 jours au-dessus', text: 'La reprise compte plus que la chute.', earned: (f) => f.comeback },
    { id: 'bigbrain', side: 'brain', name: 'Gros cerveau', condition: '1 000 BP', text: '', earned: (f) => f.bp >= 1000 },
    { id: 'galaxy', side: 'brain', name: 'Galaxy brain', condition: '10 000 BP', text: 'Ça déborde un peu du crâne.', earned: (f) => f.bp >= 10000 },
    { id: 'tourist', side: 'rot', name: 'Touriste', condition: '1 h au total', text: 'Bienvenue. La sortie est à gauche.', earned: (f) => f.totalSec >= 3600 },
    { id: 'regular', side: 'rot', name: 'Habitué', condition: '10 h au total', text: 'Le fil commence à te reconnaître.', earned: (f) => f.totalSec >= 36000 },
    { id: 'marathon', side: 'rot', name: 'Marathon', condition: '1 h d’affilée dans une session', text: '', earned: (f) => f.longestSession >= 3600 },
    { id: 'night', side: 'rot', name: 'Couche-tard', condition: "Vidéos après 1 h du mat'", text: 'Le lit était juste à côté.', earned: (f) => f.nightSec >= MIN_SESSION_SEC },
    { id: 'morning', side: 'rot', name: 'Café-scroll', condition: 'Vidéos avant 8 h', text: 'Même pas un café avant.', earned: (f) => f.morningSec >= MIN_SESSION_SEC },
    { id: 'triathlon', side: 'rot', name: 'Triathlon', condition: 'YouTube, Insta et TikTok le même jour', text: '', earned: (f) => f.triathlon },
    { id: 'fullday', side: 'rot', name: 'Journée complète', condition: '24 h au total', text: 'Une journée entière de ta vie, en tranches de 30 s.', earned: (f) => f.totalSec >= 86400 },
    { id: 'steel', side: 'rot', name: 'Pouce d’acier', condition: '100 h au total', text: '', earned: (f) => f.totalSec >= 360000 },
    { id: 'legend', side: 'rot', name: 'Légende du swipe', condition: '500 h au total', text: "Les algos t'adorent.", earned: (f) => f.totalSec >= 1800000 },
    { id: 'ultimate', side: 'rot', name: 'Rot ultime', condition: '1 000 h au total', text: "Là, c'est un mode de vie. Ton choix.", earned: (f) => f.totalSec >= 3600000 },
  ];

  /** Les chiffres dont dépendent les badges. Les compteurs absents (jours d'une ancienne version) valent 0. */
  function badgeFacts({ days, ledger, sess, today, goalMin }) {
    const list = Object.values(days);
    const sum = (field) => list.reduce((n, d) => n + (d[field] || 0), 0);
    const over = (key) => Boolean(days[key]) && days[key].sec > (days[key].goal || goalMin) * 60;
    const spontaneous = Object.values(ledger).reduce((n, d) => n + (d.spontaneous || 0), 0) / POINTS.spontaneous;
    return {
      halts: sum('halts'),
      refused: Object.values(ledger).some((d) => d.refused > 0),
      chosenStops: sum('stops') + spontaneous,
      fullBudgets: sum('fullBudgets'),
      // Trois jours de suite au-dessus, puis un jour fini qui ne l'est pas, même sans aucune vidéo.
      comeback: Object.keys(days).some((k) => over(k) && over(shiftDay(k, -1)) && over(shiftDay(k, -2)) &&
        shiftDay(k, 1) < today && !over(shiftDay(k, 1))),
      bp: totalPoints(ledger),
      totalSec: sum('sec'),
      longestSession: Math.max(sess.sec || 0, ...list.map((d) => d.longest || 0)),
      nightSec: sum('nightSec'),
      morningSec: sum('morningSec'),
      triathlon: list.some((d) => ['youtube', 'instagram', 'tiktok'].every((p) => (d.byPlatform || {})[p] > 0)),
    };
  }

  /** Ajoute les badges mérités, avec la date du jour. Un badge gagné reste, et garde sa date. */
  function unlockBadges({ badges, facts, today }) {
    const added = BADGES.filter((b) => !badges[b.id] && b.earned(facts)).map((b) => b.id);
    return { badges: Object.assign({}, badges, Object.fromEntries(added.map((id) => [id, today]))), added };
  }

  /** Badges par famille : les gagnés d'abord, du plus récent au plus ancien, puis les autres dans l'ordre du catalogue. */
  function badgeList(badges) {
    const family = (side) => BADGES.filter((b) => b.side === side)
      .map(({ id, name, condition, text }) => ({ id, name, condition, text, day: badges[id] || null }))
      .sort((a, b) => (b.day || '').localeCompare(a.day || ''));
    return { brain: family('brain'), rot: family('rot') };
  }

  /** Compteur du jour pour les badges « Couche-tard » (1 h à 4 h) et « Café-scroll » (4 h à 8 h), ou null. */
  function hourField(date) {
    const hour = date.getHours();
    if (hour >= 1 && hour < 4) return 'nightSec';
    return hour >= 4 && hour < 8 ? 'morningSec' : null;
  }

  /** Ajoute des points sans modifier le registre reçu. */
  function addPoints(ledger, day, kind, n) {
    if (n <= 0) return ledger;
    const out = Object.assign({}, ledger);
    out[day] = Object.assign({}, out[day]);
    out[day][kind] = (out[day][kind] || 0) + n;
    return out;
  }

  function totalPoints(ledger) {
    return Object.values(ledger || {}).reduce((sum, day) => sum + Object.values(day || {}).reduce((a, n) => a + n, 0), 0);
  }

  /** Historique des journées créditées, de la plus récente à la plus ancienne. */
  function pointsHistory(ledger) {
    return Object.entries(ledger || {}).map(([day, entries]) => {
      const gains = Object.entries(entries || {}).filter(([, points]) => Number(points) > 0)
        .map(([kind, points]) => [POINT_LABELS[kind] || kind, Number(points)]);
      return { day, total: gains.reduce((sum, [, points]) => sum + points, 0), gains };
    }).filter((entry) => entry.total > 0).sort((a, b) => b.day.localeCompare(a.day));
  }

  /* ---------- RotPoints : le temps rapporté à la journée, et ce qui dépasse l'annonce ---------- */

  const AWAKE_MIN = 16 * 60; // journée éveillée
  const RP_PER_OVER_MIN = 2;

  function clamp(n, lo, hi) {
    return Math.min(hi, Math.max(lo, n));
  }

  /**
   * Note, sur le jour qui vient de recevoir added secondes, celles qui dépassent l'annonce : l'objectif
   * du jour ou le budget de la session. Une seconde n'est comptée qu'une fois. rpGoal : l'objectif
   * annoncé ce jour-là. Modifie day.
   * Budget : rien avant que le rappel ait été montré. Le premier « Encore 5 min » (compté à partir du
   * clic) fait partie de l'annonce, jusqu'au rappel suivant.
   */
  function countOver(day, added, goalMin, sess) {
    const live = sess && sess.day && !sess.settled && sess.budget > 0;
    const warned = live && Boolean(sess.budgetNoticed || sess.unlimited || sess.extensions >= 2);
    // Jour entamé avant ce calcul : pour ce qui précède, seul l'objectif est connu.
    if (!day.rpGoal) day.over = Math.max(0, day.sec - added - goalMin * 60);
    day.over = (day.over || 0) + (warned ? added : clamp(day.sec - goalMin * 60, 0, added));
    day.rpGoal = goalMin;
  }

  /** RP d'un jour, non arrondis. goalMin : objectif des jours qui n'ont pas retenu le leur. */
  function rotOfDay(day, goalMin) {
    const sec = Number(day.sec) || 0;
    const goal = Number(day.rpGoal || day.goal) || goalMin;
    const over = clamp(day.rpGoal ? Number(day.over) || 0 : sec - goal * 60, 0, sec);
    return (over * RP_PER_OVER_MIN + ((sec - over) * goal) / AWAKE_MIN) / 60;
  }

  /** RP de chaque jour. Se calcule à partir des jours enregistrés, sans les modifier. */
  function rotByDay(days, goalMin) {
    return Object.fromEntries(Object.entries(days).map(([key, day]) => [key, rotOfDay(day, goalMin)]));
  }

  /** RP qui restent, jour par jour, après les effacements. */
  function rotLeft(rot, erased) {
    return Object.fromEntries(Object.entries(rot)
      .map(([day, n]) => [day, Math.max(0, n - (Number((erased || {})[day]) || 0))]));
  }

  /** Solde de BP : ceux gagnés moins ceux dépensés. Le total gagné, lui, ne baisse jamais. */
  function bpBalance(ledger, rebuy) {
    return Math.max(0, totalPoints(ledger) - (Number(rebuy && rebuy.spent) || 0));
  }

  /**
   * Efface amount RP contre amount × rate BP, des jours les plus récents aux plus anciens.
   * Retourne le nouvel état des rachats, ou null si rien ne doit changer.
   */
  function eraseRot({ ledger, rot, rebuy, amount, rate }) {
    const erased = Object.assign({}, rebuy && rebuy.erased);
    const left = rotLeft(rot, erased);
    const total = Math.round(Object.values(left).reduce((a, n) => a + n, 0));
    if (!Number.isInteger(amount) || amount < 1 || amount > total || amount * rate > bpBalance(ledger, rebuy)) return null;
    let todo = amount;
    for (const day of Object.keys(left).sort().reverse()) {
      const n = Math.min(todo, left[day]);
      if (n <= 0) continue;
      erased[day] = (Number(erased[day]) || 0) + n;
      todo -= n;
    }
    return { spent: (Number(rebuy && rebuy.spent) || 0) + amount * rate, erased };
  }

  /** BP et RP des 7 derniers jours (aujourd'hui compris) et depuis l'installation, en points entiers. */
  function intelRot(ledger, rot, todayKey) {
    const from = shiftDay(todayKey, -6);
    const inWeek = (entries) => Object.fromEntries(Object.entries(entries).filter(([k]) => k >= from && k <= todayKey));
    const sum = (byDay) => Math.round(Object.values(byDay).reduce((a, n) => a + n, 0));
    return {
      week: { bp: totalPoints(inWeek(ledger)), rp: sum(inWeek(rot)) },
      all: { bp: totalPoints(ledger), rp: sum(rot) },
    };
  }

  /** Parts en % d'intel (BP) et de rot (RP), ou null sans aucun point. */
  function shares({ bp, rp }) {
    if (bp + rp <= 0) return null;
    const intel = Math.round((100 * bp) / (bp + rp));
    return { intel, rot: 100 - intel };
  }

  function barText(label, share) {
    return share ? `${label} : ${share.intel} % intel, ${share.rot} % rot.` : `${label} : pas encore de points.`;
  }

  /** Bonus d'une journée finie : 'control', 'free' (aucune vidéo) ou null. L'objectif retenu est celui de ce jour-là. */
  function dayBonus(day, goalMin) {
    const d = Object.assign(emptyDay(), day);
    if (!d.sec && !d.videos && !d.sessions) return 'free';
    const underGoal = d.sec <= (d.goal || goalMin) * 60;
    return d.sessions && d.controlled === d.sessions && underGoal ? 'control' : null;
  }

  /** Évalue les jours terminés depuis last, sans modifier le registre ni les jours reçus. */
  function evaluateDays({ ledger, days, last, today, openDay, goalMin }) {
    if (!last) return { ledger, last: today }; // premier lancement : une journée entamée ne se juge pas
    const end = openDay && openDay < today ? openDay : today;
    const out = Object.assign({}, ledger);
    let done = last;
    for (let k = shiftDay(last, 1); k < end; k = shiftDay(k, 1)) {
      const bonus = dayBonus(days[k], goalMin);
      if (bonus) out[k] = Object.assign({}, out[k], { [bonus]: POINTS[bonus] }); // écrit, pas additionné
      done = k;
    }
    return { ledger: out, last: done };
  }

  /** Budget choisi en entrant et tenu (« Encore 5 min » une fois au plus), jour sous l'objectif. */
  function sessionControlled(sess, underGoal) {
    return Boolean(sess.budget > 0 && !sess.unlimited && sess.extensions <= 1 &&
      sess.sec <= (sess.budget + 5 * sess.extensions) * 60 + BUDGET_GRACE_SEC && underGoal);
  }

  /** Évalue une session terminée et crédite ses points éventuels. */
  function settleSession({ sess, ledger, days, endDay, goalMin }) {
    if (!sess || !sess.day || sess.settled || (sess.sec || 0) < MIN_SESSION_SEC) {
      return { ledger, days, controlled: null };
    }
    const startSec = (days[sess.day] || {}).sec || 0;
    const endSec = (days[endDay] || {}).sec || 0;
    const underGoal = startSec <= goalMin * 60 && endSec <= goalMin * 60;
    const controlled = sessionControlled(sess, underGoal);
    const nextDays = Object.assign({}, days);
    // Non contrôlée et à cheval sur 4 h : elle compte aussi le lendemain, qui n'est donc pas une journée en contrôle.
    for (const key of controlled || !endDay ? [sess.day] : new Set([sess.day, endDay])) {
      const day = Object.assign(emptyDay(), days[key]);
      day.sessions += 1;
      day.controlled += controlled ? 1 : 0;
      day.goal = goalMin;
      day.longest = Math.max(day.longest || 0, sess.sec || 0);
      // Jusqu'au bout du budget, même en partant avant la fin de la vidéo, donc sans voir l'écran de rappel.
      if (controlled && !sess.extensions && (sess.budgetNoticed || sess.sec >= sess.budget * 60)) {
        day.fullBudgets = (day.fullBudgets || 0) + 1;
      }
      nextDays[key] = day;
    }
    let nextLedger = ledger;
    if (controlled) {
      if (sess.extensions === 0) nextLedger = addPoints(nextLedger, sess.day, 'budget', POINTS.budget);
      const spontaneous = (nextLedger[sess.day] || {}).spontaneous || 0;
      if (!sess.prompted && spontaneous < SPONTANEOUS_MAX * POINTS.spontaneous) {
        nextLedger = addPoints(nextLedger, sess.day, 'spontaneous', POINTS.spontaneous);
      }
    }
    return { ledger: nextLedger, days: nextDays, controlled };
  }

  /** Ajoute n à un compteur du jour (videos, opens, continues, stops). Retourne un nouvel objet days. */
  function bump(days, key, field, n) {
    const out = Object.assign({}, days);
    const day = Object.assign(emptyDay(), out[key]);
    day[field] = (day[field] || 0) + (n === undefined ? 1 : n);
    out[key] = day;
    return out;
  }

  /** 1 → '1re', 4 → '4e'. */
  function ordinal(n) {
    return n === 1 ? '1re' : `${n}e`;
  }

  const SESSION_GAP_MS = 10 * 60e3; // 10 min sans vidéo courte = la prochaine est une nouvelle ouverture

  /** Fin d'une vidéo qui boucle : le temps repart en arrière alors qu'on était près de la fin. */
  function isLoop(prevTime, time, duration) {
    if (!Number.isFinite(duration) || duration <= 0) return false;
    return time + 1 < prevTime && prevTime >= duration * 0.7;
  }

  const MAX_STEP_MS = 5000; // entre deux battements : au-delà, c'est une veille ou un onglet gelé

  /**
   * Millisecondes à compter quand une vidéo joue à ce battement : le temps réellement écoulé depuis
   * le précédent, moins ce qu'un autre onglet a déjà compté (deux fenêtres côte à côte ne comptent
   * pas double). counted : fin du dernier temps compté, tous onglets confondus.
   */
  function watchedStep(prevTick, now, counted) {
    const gap = now - prevTick;
    const from = gap >= 0 && gap <= MAX_STEP_MS ? prevTick : now - 1000;
    const taken = counted <= now + MAX_STEP_MS ? counted : 0; // plus loin : l'horloge a reculé
    return Math.max(0, now - Math.max(from, taken || 0));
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

  /** Décale une clé de jour de n jours. */
  function shiftDay(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }

  /**
   * Chiffres du panneau Stats. Les jours sans données après le premier jour enregistré
   * comptent pour 0 (pas de vidéo ce jour-là). Les moyennes excluent aujourd'hui, pas fini.
   */
  function stats(days, todayKey, goalMin) {
    const goal = goalMin * 60;
    const keys = Object.keys(days).filter((k) => k <= todayKey).sort();
    const first = keys[0] || todayKey;
    const sec = (k) => (days[k] && days[k].sec) || 0;
    const past = [];
    for (let k = first; k < todayKey; k = shiftDay(k, 1)) past.push(k);

    const avg = (n) => {
      const win = past.slice(-n);
      return win.length ? win.reduce((a, k) => a + sec(k), 0) / win.length : null;
    };
    const byPlatform = {};
    for (const k of past.slice(-7).concat(todayKey)) {
      for (const [pf, v] of Object.entries((days[k] && days[k].byPlatform) || {})) {
        byPlatform[pf] = (byPlatform[pf] || 0) + v;
      }
    }
    let best = 0;
    let run = 0;
    for (const k of past) {
      run = sec(k) <= goal ? run + 1 : 0;
      best = Math.max(best, run);
    }
    const last30 = past.slice(-30);
    return {
      today: sec(todayKey),
      avg7: avg(7),
      avg30: avg(30),
      byPlatform,
      last14: Array.from({ length: 14 }, (_, i) => {
        const k = shiftDay(todayKey, i - 13);
        return { key: k, sec: sec(k) };
      }),
      underGoal30: last30.filter((k) => sec(k) <= goal).length,
      pastDays30: last30.length,
      currentStreak: run,
      bestStreak: best,
    };
  }

  /* ---------- Points d'arrêt : textes variés, tirés au sort de façon stable ---------- */

  const QUOTES = [
    ["Ce n'est pas que nous ayons peu de temps, c'est que nous en perdons beaucoup.", 'Sénèque'],
    ['Pendant qu’on attend de vivre, la vie passe.', 'Sénèque'],
    ['Personne ne te rendra tes années ; personne ne te rendra à toi-même.', 'Sénèque'],
    ['Il y a des choses qui dépendent de nous, et d’autres qui n’en dépendent pas.', 'Épictète'],
    ['Tout le malheur des hommes vient d’une seule chose, qui est de ne savoir pas demeurer en repos dans une chambre.', 'Pascal'],
    ['Mon expérience, c’est ce à quoi je consens à prêter attention.', 'William James'],
    ['La façon dont on passe ses journées est, bien sûr, la façon dont on passe sa vie.', 'Annie Dillard'],
    ['Une richesse d’information crée une pauvreté d’attention.', 'Herbert Simon'],
    ['L’attention est la forme la plus rare et la plus pure de la générosité.', 'Simone Weil'],
    ['Il faut cultiver notre jardin.', 'Voltaire'],
    ['On ne peut pas arrêter les vagues, mais on peut apprendre à surfer.', 'Jon Kabat-Zinn'],
    ['Celui qui a un pourquoi qui lui tient lieu de but peut vivre avec n’importe quel comment.', 'Nietzsche'],
    ['Toutes les grandes pensées sont conçues en marchant.', 'Nietzsche'],
    ['Si vous ne payez pas pour le produit, c’est que vous êtes le produit.', 'Andrew Lewis'],
    ['Les meilleurs esprits de ma génération réfléchissent à comment faire cliquer les gens sur des publicités.', 'Jeff Hammerbacher'],
    ['La technologie n’est ni bonne ni mauvaise ; elle n’est pas neutre non plus.', 'Melvin Kranzberg'],
    ['Le contraire de l’addiction n’est pas la sobriété, c’est le lien avec les autres.', 'Johann Hari'],
    ['L’ennui naquit un jour de l’uniformité.', 'Antoine Houdar de La Motte'],
    ['La vie, c’est ce qui arrive pendant qu’on est occupé à faire d’autres projets.', 'John Lennon'],
    ['Nous sommes ce que nous faisons de manière répétée.', 'Will Durant'],
    ['Le meilleur moment pour planter un arbre était il y a vingt ans. Le deuxième meilleur moment est maintenant.', 'Proverbe'],
    ['Hâte-toi de bien vivre, et songe que chaque jour est à lui seul une vie.', 'Sénèque'],
    ['Le temps que tu as aimé perdre n’est pas du temps perdu. Est-ce que tu aimes, là ?', 'Anonyme'],
    ['Connais-toi toi-même.', 'Temple de Delphes'],
    ['La vie est trop courte pour être petite.', 'Benjamin Disraeli'],
    ['Le temps est ce que nous voulons le plus, et ce que nous utilisons le plus mal.', 'William Penn'],
  ];

  const QUESTIONS = [
    'Qu’est-ce que tu voulais faire en ouvrant cette page ?',
    'Comment tu te sens, là, maintenant ?',
    'Que ferais-tu des 20 prochaines minutes si tu les gardais pour toi ?',
    'La dernière vidéo valait-elle le coup ?',
    'De quoi as-tu besoin en ce moment : repos, mouvement, contact ?',
    'Tu te souviens de la vidéo d’il y a cinq minutes ?',
  ];

  // Couleurs calmes qui tournent d'un arrêt à l'autre (jamais de rouge).
  const ACCENTS = ['#7aa2f7', '#9ece6a', '#e0af68', '#bb9af7', '#7dcfff', '#73daca'];

  /** Hachage FNV-1a : même texte → même nombre. */
  function hash(str) {
    let x = 2166136261;
    for (let i = 0; i < str.length; i++) {
      x ^= str.charCodeAt(i);
      x = Math.imul(x, 16777619);
    }
    return x >>> 0;
  }

  /** Élément n° index d'une liste mélangée selon une graine : chaque arrêt du jour tombe sur un autre. */
  function pick(list, seed, index) {
    if (!list.length) return undefined;
    const start = hash(seed) % list.length;
    return list[(start + (index || 0)) % list.length];
  }

  /** n éléments distincts de la liste, stables pour une graine donnée. */
  function pickMany(list, n, seed) {
    const out = [];
    const order = list.map((x, i) => [hash(`${seed}|${i}`), x]).sort((a, b) => a[0] - b[0]);
    for (const [, x] of order.slice(0, n)) out.push(x);
    return out;
  }

  /**
   * Seconde du jour où proposer le prochain arrêt. L'intervalle varie un peu (± 10 %, 2 min au plus)
   * pour que l'écran ne devienne pas un réflexe.
   */
  function nextBreakAt(fromSec, everyMin, seed) {
    const base = everyMin * 60;
    const spread = Math.min(120, Math.round(base * 0.1));
    const jitter = spread ? (hash(seed) % (2 * spread + 1)) - spread : 0;
    return fromSec + Math.max(60, base + jitter);
  }

  /** Remplace {temps} et {objectif} dans le message de dépassement. */
  function fillMessage(template, sec, goalMin) {
    return template
      .replace(/\{temps\}/g, formatDuration(sec))
      .replace(/\{objectif\}/g, formatDuration(goalMin * 60));
  }

  /** Désaturation progressive : 0 jusqu'à l'objectif, gris complet à deux fois l'objectif. */
  function grayLevel(sec, goalMin) {
    const goal = goalMin * 60;
    return Math.min(1, Math.max(0, (sec - goal) / goal));
  }

  /* ---------- Blocage ---------- */

  /**
   * Fin d'un blocage choisi, en millisecondes depuis 1970, ou null pour « toujours ».
   * choice : { kind: 'minutes', minutes } | { kind: 'until', time: 'HH:MM' } | { kind: 'day' } | { kind: 'always' }
   */
  function blockEnd(choice, now, startHour) {
    const t = new Date(now);
    if (choice.kind === 'minutes') return now + Math.max(1, Math.round(choice.minutes)) * 60e3;
    if (choice.kind === 'until') {
      const m = /^(\d{1,2}):(\d{2})$/.exec(choice.time || '');
      if (!m) return null;
      const end = new Date(t.getFullYear(), t.getMonth(), t.getDate(), Number(m[1]), Number(m[2]));
      if (end.getTime() <= now) end.setDate(end.getDate() + 1);
      return end.getTime();
    }
    if (choice.kind === 'day') {
      const end = new Date(t.getFullYear(), t.getMonth(), t.getDate(), startHour, 0);
      if (end.getTime() <= now) end.setDate(end.getDate() + 1);
      return end.getTime();
    }
    return null;
  }

  /** Millisecondes restantes : Infinity pour « toujours », 0 si pas de blocage ou fini. */
  function blockRemaining(block, now) {
    if (!block || !block.active) return 0;
    if (block.forever) return Infinity;
    return Math.max(0, block.until - now);
  }

  /** '2026-12-31' → '31/12/2026'. */
  function frenchDay(key) {
    return key.split('-').reverse().join('/');
  }

  /** Heure lisible 'HH:MM', avec le jour si ce n'est pas aujourd'hui. */
  function formatClock(ts, now) {
    const d = new Date(ts);
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const n = new Date(now);
    const sameDay = d.toDateString() === n.toDateString();
    const tomorrow = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1).toDateString() === d.toDateString();
    return sameDay ? hm : tomorrow ? `demain ${hm}` : `${d.toLocaleDateString('fr-FR')} ${hm}`;
  }

  /**
   * Règles CSS qui cachent les points d'entrée vers les vidéos courtes.
   * Ciblage par href, attribut ou balise : les classes d'Instagram changent sans cesse.
   */
  const HIDE_CSS = {
    youtube: [
      'ytd-guide-entry-renderer:has(a[title="Shorts"])',
      'ytd-guide-entry-renderer:has(a[href^="/shorts"])',
      'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
      'ytd-rich-shelf-renderer[is-shorts]',
      'ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts])',
      'ytd-reel-shelf-renderer',
      'grid-shelf-view-model:has(a[href^="/shorts/"])',
      'ytd-video-renderer:has(a[href^="/shorts/"])',
      'ytd-rich-item-renderer:has(a[href^="/shorts/"])',
      'yt-tab-shape[tab-title="Shorts"]',
      'ytm-reel-shelf-renderer',
      'ytm-pivot-bar-item-renderer:has(.pivot-shorts)',
    ],
    instagram: [
      'a[href="/reels/"]',
      'div:has(> a[href="/reels/"])',
    ],
  };

  function hideCss(host) {
    let list = [];
    if (/(^|\.)youtube\.com$/.test(host)) list = HIDE_CSS.youtube;
    else if (/(^|\.)instagram\.com$/.test(host)) list = HIDE_CSS.instagram;
    return list.length ? `${list.join(',\n')} { display: none !important; }` : '';
  }

  const Core = { COMPANIONS, rotLeft, bpBalance, eraseRot, countOver, rotOfDay, rotByDay, intelRot, shares, barText, expectsVideo, repairDays, watchedStep, MAX_STEP_MS, DEFAULT_SETTINGS, BOUNDS, sanitizeSettings, shiftDay, stats, dayKey, platformOf, formatDuration, formatSpan, formatSpanLeft, emptyDay, addSeconds, addPoints, totalPoints, pointsHistory, frenchDay, sessionControlled, settleSession, dayBonus, evaluateDays, POINTS, POINT_LABELS, GRADES, newControl, pauseAt, controlTime, gradeCount, gradeOf, gradeView, controlAfterSession, payGrades, SPONTANEOUS_MAX, BUDGET_GRACE_SEC, MIN_SESSION_SEC, BADGES, badgeFacts, unlockBadges, badgeList, hourField, bump, ordinal, SESSION_GAP_MS, isLoop, QUOTES, QUESTIONS, ACCENTS, hash, pick, pickMany, nextBreakAt, fillMessage, grayLevel, blockEnd, blockRemaining, formatClock, HIDE_CSS, hideCss };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Core;
    return;
  }

  /* =====================================================================
   * Navigateur : stockage, suivi du temps, interface.
   * ===================================================================== */

  const unsaved = new Set(); // clés dont la dernière écriture a échoué
  let failedAt = 0;
  let daysUnbacked = false; // copie de secours impossible : on n'écrase pas les jours abîmés
  let daysRepaired = false;

  const store = {
    get(key, fallback) {
      const v = GM_getValue(key);
      return v === undefined ? fallback : v;
    },
    set(key, value) {
      if (key === 'days' && daysUnbacked) return false;
      try {
        GM_setValue(key, value);
      } catch (e) {
        console.error('[Pause Shorts]', e);
        unsaved.add(key);
        failedAt = Date.now();
        return false;
      }
      unsaved.delete(key);
      // Les jours sont enregistrés : les autres onglets peuvent retirer leur alerte.
      if (key === 'days') {
        unsaved.clear();
        store.set('savedAt', Date.now());
      }
      return true;
    },
  };

  function settings() {
    return sanitizeSettings(store.get('settings', {}));
  }

  function today() {
    return dayKey(new Date(), settings().startHour);
  }

  // Vérifier tout l'historique coûte cher : au chargement, puis quand un autre onglet l'a modifié.
  // Sans écouteur dans l'extension, on vérifie à chaque lecture.
  const canWatch = typeof GM_addValueChangeListener === 'function';
  let daysToCheck = true;
  if (canWatch) {
    GM_addValueChangeListener('days', (key, before, after, remote) => {
      if (remote) daysToCheck = true;
    });
  }

  function days() {
    const raw = store.get('days', {});
    if (!daysToCheck) return raw;
    const r = repairDays(raw);
    if (!r.damaged) {
      daysUnbacked = false; // un autre onglet a pu les réparer
      daysToCheck = !canWatch;
      return raw;
    }
    // La version abîmée est mise de côté avant d'être remplacée : rien n'est perdu.
    const kept = store.get('daysAbimes', []);
    daysUnbacked = !store.set('daysAbimes', (Array.isArray(kept) ? kept : [kept]).concat([raw]));
    daysRepaired = !daysUnbacked;
    store.set('days', r.days);
    daysToCheck = !canWatch || daysUnbacked; // copie impossible : on réessaie à la prochaine lecture
    return r.days;
  }

  function todayData() {
    return Object.assign(emptyDay(), days()[today()]);
  }

  /* ---------- Suivi du temps ---------- */

  let pending = 0; // secondes pas encore écrites
  let pendingPlatform = null;
  let pendingAt = 0; // dernier moment compté dans pending : il dit à quel jour elles vont
  let lastTickAt = 0;
  let lastPlayAt = 0; // dernière seconde de vidéo courte vue dans cet onglet

  /* Petits événements internes : les fonctions suivantes s'y abonnent. */
  const hooks = { session: [], videoEnd: [], tick: [], continue: [] };
  function on(name, fn) {
    hooks[name].push(fn);
  }
  function emit(name, ...args) {
    for (const fn of hooks[name]) {
      try {
        fn(...args);
      } catch (e) {
        console.error('[Pause Shorts]', e);
      }
    }
  }

  function bumpToday(field, n) {
    store.set('days', bump(days(), today(), field, n));
  }

  /** Vidéo qui joue, la plus visible à l'écran. */
  function activeVideo() {
    let best = null;
    let bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      if (v.paused || v.ended || v.readyState < 2) continue;
      const r = v.getBoundingClientRect();
      const w = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
      const hgt = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
      const area = Math.max(0, w) * Math.max(0, hgt);
      if (area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    return best;
  }

  /* ---------- Sessions et vidéos ---------- */

  function session() {
    return store.get('session', { start: 0, videos: 0 });
  }

  function startSession(now) {
    settleIfOver(now);
    bumpToday('opens');
    store.set('session', {
      start: now, videos: 0, day: today(), sec: 0, budget: 0, extensions: 0, unlimited: false, prompted: false, settled: false,
    });
    store.set('lastSeen', now); // tout de suite : un autre onglet croirait sinon la session déjà finie
    emit('session');
  }

  /**
   * Évalue la session une fois finie pour de bon (10 min sans vidéo), pas au clic sur « J'arrête là » :
   * si on relance la vidéo juste après, c'est la même session.
   */
  function settleIfOver(now) {
    const seen = Math.max(lastPlayAt, store.get('lastSeen', 0));
    if (session().settled || !seen || now - seen <= SESSION_GAP_MS) return;
    flush();
    const sess = session(); // relue après flush : ses dernières secondes y sont
    const s = settings();
    const endDay = dayKey(new Date(seen), s.startHour);
    const r = settleSession({ sess, ledger: store.get('bp', {}), days: days(), endDay, goalMin: s.dailyGoal });
    if (r.controlled !== null) {
      // Les paliers atteints avant la session restent gagnés, même si elle remet le compteur à zéro.
      const before = control();
      const paid = payGrades(before, r.ledger, { now: sess.start, today: sess.day, startHour: s.startHour });
      noteRecord(before, paid.control);
      if (!r.controlled && paid.control.best) store.set('resume', paid.control.best);
      store.set('control', controlAfterSession(
        paid.control, { controlled: r.controlled, start: sess.start, end: seen, endDay }, s.startHour));
      store.set('bp', paid.ledger);
      store.set('days', r.days);
    }
    updateSession({ settled: true });
  }

  /** Bonus des journées finies depuis la dernière visite. */
  function evaluatePastDays() {
    const sess = session();
    const last = store.get('bpDay', null);
    const r = evaluateDays({
      ledger: store.get('bp', {}), days: days(), last, today: today(),
      openDay: sess.settled ? null : sess.day, goalMin: settings().dailyGoal,
    });
    if (r.last === last) return;
    store.set('bp', r.ledger);
    store.set('bpDay', r.last);
  }

  /** Badges gagnés depuis la dernière fois. badgesNew : ceux qui restent à annoncer. */
  function checkBadges() {
    const facts = badgeFacts({
      days: days(), ledger: store.get('bp', {}), sess: session(), today: today(), goalMin: settings().dailyGoal,
    });
    const r = unlockBadges({ badges: store.get('badges', {}), facts, today: today() });
    if (!r.added.length) return;
    store.set('badges', r.badges);
    store.set('badgesNew', store.get('badgesNew', []).concat(r.added));
  }

  /** Temps en contrôle ; commence à la première utilisation. */
  function control() {
    const c = store.get('control', null) || newControl(Date.now(), today());
    if (!store.get('control', null)) store.set('control', c);
    return c;
  }

  /** Nouveau meilleur grade : à fêter au prochain écran. Un grade déjà atteint ne l'est pas. */
  function noteRecord(before, after) {
    if (after.best > before.best) store.set('record', after.best);
  }

  /**
   * Fête d'un record et message de reprise, montrés une seule fois, jamais pendant une vidéo.
   * kept : ce que la carte montre déjà, à garder quand elle se redessine.
   */
  function takeGradeNews(kept) {
    const stored = { record: store.get('record', 0), resume: store.get('resume', 0) };
    if (stored.record) store.set('record', 0);
    if (stored.resume) store.set('resume', 0);
    return {
      record: Math.max(stored.record, (kept && kept.record) || 0),
      resume: stored.resume || (kept && kept.resume) || 0,
    };
  }

  function gradeNewsNode(news) {
    const record = gradeOf(news.record);
    // Une reprise d'avant ce record citerait un grade plus bas : le record seul suffit.
    const resume = news.resume >= news.record ? gradeOf(news.resume) : null;
    if (!record && !resume) return null;
    const { name, face } = COMPANIONS[settings().companion];
    return h('div', { class: 'over', role: 'status' },
      record ? h('p', {}, h('span', { class: 'party', 'aria-hidden': 'true' }, face),
        `${name} fait la fête : nouveau record, « ${record.name} » ! 🎉`) : null,
      resume ? h('p', {}, `Ton record reste : ${resume.name}. Le compteur repart, c'est tout.`) : null);
  }

  /** Paliers franchis. Pendant une session, on attend de savoir si elle est contrôlée. */
  function checkGrades() {
    const c = control();
    const sess = session();
    if (sess.start && !sess.settled) return;
    const r = payGrades(c, store.get('bp', {}), { now: Date.now(), today: today(), startHour: settings().startHour });
    if (r.control === c) return;
    noteRecord(c, r.control);
    store.set('control', r.control);
    store.set('bp', r.ledger);
  }

  /** Objectif retenu pour les jours d'avant les RP : noté une fois, pour que le passé ne bouge plus. */
  function firstGoal() {
    const kept = store.get('rpGoal0', 0);
    if (kept) return kept;
    const goal = settings().dailyGoal;
    store.set('rpGoal0', goal);
    return goal;
  }

  /** Tout ce qui se gagne avec le temps. L'ordre compte : les points font gagner des badges. */
  function evaluateAll() {
    firstGoal();
    settleIfOver(Date.now());
    evaluatePastDays();
    checkGrades();
    checkBadges();
  }

  /** Ligne « Nouveau badge », montrée une seule fois : au point d'arrêt ou dans le panneau, jamais pendant une vidéo. */
  function takeBadgeAnnouncement() {
    const ids = store.get('badgesNew', []);
    if (!ids.length) return null;
    store.set('badgesNew', []);
    const names = BADGES.filter((b) => ids.includes(b.id)).map((b) => b.name);
    if (!names.length) return null;
    return h('p', { class: 'muted', style: 'margin:0 0 10px' }, `${names.length === 1 ? 'Nouveau badge' : 'Nouveaux badges'} : ${names.join(', ')}`);
  }

  /** Points donnés tout de suite, au clic. */
  function earn(kind) {
    store.set('bp', addPoints(store.get('bp', {}), today(), kind, POINTS[kind]));
  }

  let currentKey = null;
  let currentEl = null;
  let lastTime = 0;

  /** Repère le passage à la vidéo suivante (ou une boucle) : c'est une « fin de vidéo ». */
  function watchVideo(platform, v) {
    // Instagram peut changer de Reel sans changer d'adresse : la source de la vidéo fait foi.
    const key = platform === 'tiktok' ? `${location.pathname}|${v.currentSrc}`
      : (platform === 'instagram' && v.currentSrc) || location.pathname;
    if (key !== currentKey) {
      const hadOne = currentKey !== null;
      currentKey = key;
      currentEl = v;
      lastTime = v.currentTime;
      bumpToday('videos');
      const sess = session();
      sess.videos += 1;
      store.set('session', sess);
      if (hadOne) emit('videoEnd', 'next');
      return;
    }
    if (v === currentEl && isLoop(lastTime, v.currentTime, v.duration)) emit('videoEnd', 'loop');
    currentEl = v;
    lastTime = v.currentTime;
  }

  function flush() {
    // Un onglet resté en fond ne doit pas remettre une heure plus vieille que celle d'un autre onglet.
    if (lastPlayAt > store.get('lastSeen', 0)) store.set('lastSeen', lastPlayAt);
    const whole = Math.floor(pending + 1e-6); // le stockage reste en secondes entières, le reste attend
    if (!whole) return;
    const sess = session();
    const when = new Date(pendingAt);
    const key = dayKey(when, settings().startHour);
    const nextDays = addSeconds(days(), key, pendingPlatform, whole);
    const field = hourField(when);
    if (field) nextDays[key][field] = (nextDays[key][field] || 0) + whole;
    countOver(nextDays[key], whole, settings().dailyGoal, sess);
    if (!store.set('days', nextDays)) return; // le temps reste en attente
    if (sess.day && !sess.settled) updateSession({ sec: (sess.sec || 0) + whole });
    pending -= whole;
  }

  /* ---------- Interface (Shadow DOM : le style du site ne la touche pas) ---------- */

  // Pas d'innerHTML : YouTube impose les Trusted Types, tout est construit avec createElement.
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k in e) e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) {
      if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : String(k));
    }
    return e;
  }

  /** Liste de nœuds à plat, sans null ni false : pour Element.append, qui n'aplatit rien. */
  function nodes(...kids) {
    return kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false);
  }

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
    .badge {
      position: fixed; left: 12px; bottom: 12px; z-index: 2147483646;
      background: rgba(20, 20, 20, .82); color: #fff; border: 1px solid rgba(255,255,255,.18);
      border-radius: 999px; padding: 6px 12px; font-size: 13px; cursor: pointer;
      backdrop-filter: blur(4px); user-select: none; max-width: calc(100vw - 24px);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .badge:hover { background: rgba(40, 40, 40, .92); }
    .layer {
      position: fixed; inset: 0; z-index: 2147483647; display: flex;
      align-items: center; justify-content: center; background: rgba(0, 0, 0, .6);
    }
    .card {
      --accent: #7aa2f7;
      width: min(540px, 92vw); max-height: 88vh; overflow: auto; color: #e8e8e8;
      background: #17191e; border: 1px solid rgba(255,255,255,.12); border-top: 4px solid var(--accent);
      border-radius: 14px; padding: 20px 22px; font-size: 15px; line-height: 1.45;
      box-shadow: 0 20px 60px rgba(0,0,0,.5);
    }
    h2 { margin: 0 0 12px; font-size: 19px; font-weight: 650; }
    h3 { margin: 16px 0 6px; font-size: 14px; color: #aab; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; }
    p { margin: 8px 0; }
    .muted { color: #9aa0aa; font-size: 13px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
    button {
      font: inherit; font-size: 14px; border-radius: 9px; padding: 9px 14px; cursor: pointer;
      border: 1px solid rgba(255,255,255,.2); background: #262a33; color: #e8e8e8;
    }
    button:hover:not(:disabled) { background: #313744; }
    button:disabled { opacity: .45; cursor: default; }
    button.primary { background: var(--accent); border-color: var(--accent); color: #0d0f14; font-weight: 600; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .close { background: none; border: none; font-size: 18px; padding: 4px 8px; }
    .tabs { display: flex; gap: 4px; margin: 4px 0 12px; }
    .tabs button { padding: 6px 12px; }
    .tabs button.on { background: #313744; border-color: var(--accent); }
    label.field { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 8px 0; font-size: 14px; }
    label.field.col { flex-direction: column; align-items: stretch; }
    input[type=number] { width: 80px; }
    input, textarea, select {
      font: inherit; font-size: 14px; background: #0f1115; color: #e8e8e8;
      border: 1px solid rgba(255,255,255,.2); border-radius: 7px; padding: 6px 8px;
    }
    textarea { min-height: 90px; resize: vertical; }
    input[type=checkbox] { width: 18px; height: 18px; accent-color: var(--accent); }
    blockquote { margin: 14px 0; padding: 4px 0 4px 14px; border-left: 3px solid var(--accent); font-style: italic; }
    blockquote footer { font-style: normal; color: #9aa0aa; font-size: 13px; margin-top: 4px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .chip { font-size: 13px; padding: 5px 10px; border-radius: 999px; background: #232731; border: 1px solid rgba(255,255,255,.12); }
    .badge-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); gap: 8px; }
    .badge-card { border: 1px solid rgba(255,255,255,.12); border-radius: 9px; padding: 9px; }
    .badge-card.future { opacity: .7; border-style: dashed; }
    .split { margin: 10px 0; }
    .split p { margin: 0 0 5px; }
    .bar { display: flex; gap: 2px; height: 16px; border-radius: 5px; overflow: hidden; }
    .intel { background: #f2f2f2; }
    .rot { background: repeating-linear-gradient(45deg, #ff9f43 0 5px, #8a4b08 5px 8px); }
    .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; }
    .legend i { display: inline-block; width: 14px; height: 14px; border-radius: 3px; margin-right: 6px; vertical-align: -2px; }
    .party { display: inline-block; font-size: 26px; margin-right: 8px; vertical-align: -4px; animation: ps-party .6s ease-in-out 4; }
    @keyframes ps-party { 0%, 100% { transform: none; } 50% { transform: translateY(-6px) rotate(8deg); } }
    @media (prefers-reduced-motion: reduce) { .party { animation: none; } }
    .erase { margin: 10px 0; }
    .erase summary { cursor: pointer; }
    .over { background: #1f2430; border: 1px solid rgba(255,255,255,.12); border-radius: 10px; padding: 10px 14px; margin: 12px 0; }
    .over .big { font-size: 17px; font-weight: 650; }
    .opts { display: grid; gap: 6px; margin: 10px 0; }
    .opts label { display: flex; align-items: center; gap: 8px; font-size: 14px; }
    input[type=radio] { accent-color: var(--accent); }
    .hold { position: relative; overflow: hidden; width: 100%; padding: 12px; font-weight: 600; touch-action: none; user-select: none; }
    .hold .fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: var(--accent); opacity: .35; pointer-events: none; }
    .hold span { position: relative; }
    .breath { width: 120px; height: 120px; margin: 18px auto; border-radius: 50%; background: var(--accent); opacity: .5; animation: ps-breath 8s ease-in-out infinite; }
    @keyframes ps-breath { 0%, 100% { transform: scale(.55); } 50% { transform: scale(1); } }
    .center { text-align: center; }
    .chip.pickable { cursor: pointer; }
    .chip.on { border-color: var(--accent); background: #2b3140; }
    input[type=text] { width: 100%; margin-top: 8px; }
    .hidden { display: none !important; }
  `;

  let root = null;
  let badge = null;
  let layer = null;
  let layerDismissable = true;

  function mountUI() {
    if (root || !document.body) return;
    const host = document.createElement('pause-shorts');
    document.documentElement.appendChild(host);
    root = host.attachShadow({ mode: 'open' });
    // Les touches tapées dans nos champs ne doivent pas déclencher les raccourcis du site.
    for (const type of ['keydown', 'keyup', 'keypress']) {
      root.addEventListener(type, (e) => {
        if (e.key === 'Escape' && type === 'keydown' && layerDismissable) closeLayer();
        e.stopPropagation();
      });
    }
    badge = h('div', { class: 'badge hidden', title: 'Pause Shorts : stats et réglages', onclick: () => openPanel() });
    layer = h('div', { class: 'layer hidden' });
    root.append(h('style', {}, CSS), badge, layer);
  }

  /** Affiche une carte par-dessus la page. dismissable : fermeture par Échap ou clic à côté. */
  function showLayer(card, dismissable) {
    mountUI();
    if (!layer) return;
    layerDismissable = dismissable !== false;
    layer.replaceChildren(card);
    layer.onclick = (e) => {
      if (e.target === layer && layerDismissable) closeLayer();
    };
    layer.classList.remove('hidden');
  }

  function closeLayer() {
    if (!layer) return;
    layer.classList.add('hidden');
    layer.replaceChildren();
  }

  function layerOpen() {
    return layer && !layer.classList.contains('hidden');
  }

  const NO_VIDEO_MS = 20e3; // le temps qu'une page lente charge son lecteur
  let noVideoMs = 0;

  function visibleVideo() {
    return [...document.querySelectorAll('video')].some((v) => {
      const r = v.getBoundingClientRect();
      return r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight &&
        r.right > r.left && r.bottom > r.top;
    });
  }

  /** Ce qui fausse le compteur, à dire plutôt que d'afficher zéro. */
  function warnings() {
    const list = [];
    if (unsaved.size && store.get('savedAt', 0) > failedAt) unsaved.clear(); // un autre onglet y est arrivé
    if (noVideoMs >= NO_VIDEO_MS) list.push('⚠ aucune vidéo trouvée : temps non compté');
    if (unsaved.size || daysUnbacked) list.push('⚠ enregistrement impossible');
    if (daysRepaired) list.push('⚠ données abîmées : copie gardée');
    return list;
  }

  function renderBadge(platform) {
    if (!badge) return;
    badge.classList.toggle('hidden', !platform);
    if (!platform) return;
    const d = todayData();
    const parts = [...warnings(), `⏱ ${formatDuration(d.sec + pending)} aujourd'hui`];
    if (d.videos) parts.push(`vidéo n° ${d.videos}`);
    if (d.opens) parts.push(`${ordinal(d.opens)} ouverture`);
    const sess = session();
    if (sess.intention) parts.push(`pour : ${sess.intention}`);
    badge.textContent = parts.join(' · ');
  }

  /* ---------- Panneau : onglets ---------- */

  const SETTING_FIELDS = [
    ['h', "Pauses et objectif"],
    ['breakEvery', 'Proposer une pause toutes les (min)'],
    ['dailyGoal', 'Mon objectif du jour (min)'],
    ['readDelay', 'Temps de lecture avant « Continuer » (s)'],
    ['goalMessage', 'Message quand je dépasse mon objectif ({temps}, {objectif})', 'textarea'],
    ['quotes', 'Afficher une citation aux pauses'],
    ['alternatives', 'Mes alternatives, une par ligne', 'textarea'],
    ['h', 'Noir et blanc'],
    ['grayAfter', 'Le proposer à la Xe fois où je continue'],
    ['grayAuto', "L'activer tout seul à ce moment-là"],
    ['grayProgressive', "Désaturer peu à peu après l'objectif"],
    ['h', 'Entrée'],
    ['entryScreen', "Écran d'entrée (respiration, intention)"],
    ['entryBreath', 'Durée de la respiration (s)'],
    ['hideEntrances', 'Masquer onglets et étagères Shorts / Reels'],
    ['h', 'Divers'],
    ['startHour', 'Ma journée commence à (heure)'],
    ['companion', 'Mon compagnon (fête les records)', 'companion'],
    ['rpRate', 'Effacer du rot : BP pour 1 RP'],
  ];

  function settingsTab() {
    const s = settings();
    const inputs = {};
    const save = () => {
      const raw = {};
      for (const [key, input] of Object.entries(inputs)) {
        raw[key] = input.type === 'checkbox' ? input.checked : input.value;
      }
      store.set('settings', sanitizeSettings(raw));
      applySettings();
    };
    const box = h('div', {});
    for (const [key, label, kind] of SETTING_FIELDS) {
      if (key === 'h') {
        box.append(h('h3', {}, label));
        continue;
      }
      const def = DEFAULT_SETTINGS[key];
      let input;
      if (kind === 'companion') {
        input = h('select', {}, Object.entries(COMPANIONS).map(([value, c]) =>
          h('option', { value, selected: value === s[key] }, `${c.face} ${c.name}`)));
      } else if (typeof def === 'boolean') {
        input = h('input', { type: 'checkbox', checked: s[key] });
      } else if (typeof def === 'number') {
        const [min, max] = BOUNDS[key];
        input = h('input', { type: 'number', min, max, step: 1, value: s[key] });
      } else {
        input = h('textarea', { value: Array.isArray(s[key]) ? s[key].join('\n') : s[key] });
      }
      input.addEventListener('change', save);
      inputs[key] = input;
      box.append(h('label', { class: kind === 'textarea' ? 'field col' : 'field' }, h('span', {}, label), input));
    }
    box.append(
      h('div', { class: 'row' },
        h('button', {
          onclick: () => {
            store.set('settings', {});
            applySettings();
            openPanel('settings');
          },
        }, 'Valeurs par défaut')),
      h('p', { class: 'muted' }, "Tout est enregistré dans l'extension, sur cet ordinateur. Rien n'est envoyé.")
    );
    return box;
  }

  const PLATFORM_NAMES = { youtube: 'YouTube Shorts', instagram: 'Instagram Reels', tiktok: 'TikTok' };

  /** Boutons d'action en haut de l'onglet Stats. Chaque fonction rend un bouton ou null. */
  const panelActions = [];

  function statsTab() {
    const s = settings();
    flush();
    const st = stats(days(), today(), s.dailyGoal);
    const fmtAvg = (v) => (v === null ? 'pas encore de données' : formatDuration(v) + ' / jour');
    const box = h('div', {});
    const actions = panelActions.map((fn) => fn()).filter(Boolean);
    if (actions.length) box.append(h('div', { class: 'row', style: 'margin-top:0' }, actions));
    box.append(
      h('p', {}, h('strong', {}, formatDuration(st.today)), ` aujourd'hui · objectif ${s.dailyGoal} min`),
      h('p', {}, `Moyenne 7 jours : ${fmtAvg(st.avg7)}`),
      h('p', {}, `Moyenne 30 jours : ${fmtAvg(st.avg30)}`)
    );

    const max = Math.max(s.dailyGoal * 60, ...st.last14.map((d) => d.sec), 1);
    const goalPct = ((s.dailyGoal * 60) / max) * 100;
    const bars = h('div', {
      style: 'position:relative;display:flex;align-items:flex-end;gap:4px;height:110px;margin:14px 0 4px;' +
        'border-bottom:1px solid rgba(255,255,255,.2)',
    });
    bars.append(h('div', {
      title: 'Objectif',
      style: `position:absolute;left:0;right:0;bottom:${goalPct}%;border-top:1px dashed rgba(255,255,255,.45)`,
    }));
    for (const d of st.last14) {
      bars.append(h('div', {
        title: `${d.key} : ${formatDuration(d.sec)}`,
        style: `flex:1;min-height:2px;height:${(d.sec / max) * 100}%;background:var(--accent);` +
          `opacity:${d.key === today() ? 1 : 0.6};border-radius:3px 3px 0 0`,
      }));
    }
    box.append(h('h3', {}, '14 derniers jours'), bars,
      h('p', { class: 'muted' }, "Pointillés : ton objectif. Barre pleine : aujourd'hui."));

    const pf = Object.entries(st.byPlatform).sort((a, b) => b[1] - a[1]);
    if (pf.length) {
      box.append(...nodes(h('h3', {}, 'Par plateforme, 7 jours'),
        pf.map(([k, v]) => h('p', {}, `${PLATFORM_NAMES[k] || k} : ${formatDuration(v)}`))));
    }
    if (st.pastDays30) {
      box.append(...nodes(h('h3', {}, 'Jours sous ton objectif'),
        h('p', {}, `${st.underGoal30} sur les ${st.pastDays30} derniers jours`),
        st.bestStreak > 1 ? h('p', {}, `Meilleure série : ${st.bestStreak} jours d'affilée`) : null,
        st.currentStreak > 1 ? h('p', {}, `Série en cours : ${st.currentStreak} jours`) : null));
    }
    return box;
  }

  function gradeSection() {
    const g = gradeView(control(), Date.now(), settings().startHour);
    const box = h('div', {},
      h('h3', {}, 'Grade'),
      h('p', { style: 'font-size:20px;font-weight:700;margin:4px 0' }, g.current ? g.current.name : 'Pas encore de grade'),
      h('p', {}, `Temps en contrôle : ${formatSpan(g.ms)}`));
    if (g.paused) box.append(h('p', {}, 'Compteur en pause : deux jours sans vidéo. Il reprend à ta prochaine session contrôlée.'));
    else if (g.next) box.append(h('p', {}, `Prochain palier : ${g.next.name}, dans ${formatSpanLeft(g.leftMs)}`));
    if (g.best) box.append(h('p', {}, `Meilleur grade : ${g.best.name}`));
    box.append(h('p', { class: 'muted' }, 'Le temps en contrôle part de ta dernière session non contrôlée.'));
    return box;
  }

  /** Barre intel (blanc, uni) / rot (orange, hachuré) : lisible même sans distinguer les couleurs. */
  function barNode(label, totals) {
    const share = shares(totals);
    const text = barText(label, share);
    const box = h('div', { class: 'split' }, h('p', {}, text));
    if (share) {
      box.append(h('div', { class: 'bar', role: 'img', 'aria-label': text },
        share.intel ? h('div', { class: 'intel', style: `flex:${share.intel}` }) : null,
        share.rot ? h('div', { class: 'rot', style: `flex:${share.rot}` }) : null));
    }
    return box;
  }

  function barSection(both) {
    return h('div', {},
      barNode('Cette semaine', both.week),
      barNode("Depuis l'installation", both.all),
      h('p', { class: 'muted legend' },
        h('span', {}, h('i', { class: 'intel' }), 'intel (BP), à gauche'),
        h('span', {}, h('i', { class: 'rot' }), 'rot (RP), à droite')));
  }

  let erasedNote = ''; // à dire une fois, dans la section restée ouverte

  /** Dépenser des BP pour effacer des RP : replié, et seulement par appui long. */
  function eraseSection(totals) {
    const { rpRate } = settings();
    const balance = bpBalance(store.get('bp', {}), store.get('rebuy', null));
    const max = Math.min(totals.rp, Math.floor(balance / rpRate));
    const done = erasedNote;
    erasedNote = '';
    const status = h('p', { role: 'status', tabindex: -1 });
    const box = h('details', { class: 'erase', open: Boolean(done) },
      h('summary', {}, 'Effacer du rot'),
      h('p', {}, `BP gagnés : ${totals.bp} (ne baisse jamais) · solde à dépenser : ${balance} BP`),
      status);
    if (done) {
      // Une fois la carte affichée : le texte est annoncé aux lecteurs d'écran, le focus revient.
      setTimeout(() => {
        status.textContent = done;
        // Plus rien à effacer : focus sur la phrase, car la touche encore tenue refermerait la section.
        (box.querySelector('button.hold') || status).focus();
      }, 50);
    }
    if (max < 1) {
      box.append(h('p', { class: 'muted' }, totals.rp < 1 ? 'Aucun RP à effacer.' : `Il faut ${rpRate} BP pour effacer 1 RP.`));
      return box;
    }
    const input = h('input', { type: 'number', min: 1, max, step: 1, placeholder: `1 à ${max}` });
    const note = h('p', { class: 'muted', role: 'status' }, `Taux : ${rpRate} BP pour 1 RP. Tes badges et grades restent.`);
    const confirm = () => {
      flush();
      const rebuy = eraseRot({
        ledger: store.get('bp', {}), rot: rotByDay(days(), firstGoal()), rebuy: store.get('rebuy', null),
        amount: Number(input.value), rate: settings().rpRate,
      });
      if (!rebuy) note.textContent = `Rien n’a changé : choisis un nombre de 1 à ${max}.`;
      else if (!store.set('rebuy', rebuy)) note.textContent = 'Rien n’a changé : enregistrement impossible.';
      else {
        const amount = Number(input.value);
        erasedNote = `${amount} RP effacé${amount > 1 ? 's' : ''}, il te reste ${bpBalance(store.get('bp', {}), rebuy)} BP à dépenser.`;
        openPanel('points');
      }
    };
    box.append(
      h('label', { class: 'field' }, h('span', {}, 'RP à effacer'), input),
      holdButton('Maintenir 3 secondes pour effacer', confirm),
      note);
    return box;
  }

  /** BrainPoints et RotPoints : totaux, barres, historique par journée, et comment en gagner. */
  function pointsTab() {
    flush();
    const ledger = store.get('bp', {});
    const history = pointsHistory(ledger);
    const rot = rotLeft(rotByDay(days(), firstGoal()), (store.get('rebuy', null) || {}).erased);
    const both = intelRot(ledger, rot, today());
    const box = h('div', {});
    box.append(
      h('p', { style: 'font-size:30px;font-weight:700;margin:4px 0' }, `${both.all.bp} BP · ${both.all.rp} RP`),
      barSection(both),
      eraseSection(both.all),
      h('p', {}, 'On gagne des BrainPoints (BP) en s\'arrêtant bien. Ils ne baissent jamais.'),
      h('p', { class: 'muted' }, 'Les RotPoints (RP) suivent le temps regardé, rapporté à une journée de 16 h. Au-delà de ton objectif, ou de ton budget une fois le rappel montré : 2 par minute.'),
      h('p', { class: 'muted' }, '« J’arrête là » et « Finalement non » comptent tout de suite. Le budget tenu et l’arrêt spontané, 10 minutes après la dernière vidéo, ou à ta prochaine visite.'),
      gradeSection(),
      h('h3', {}, 'Historique')
    );
    if (!history.length) {
      box.append(h('p', {}, settings().entryScreen
        ? 'Pas encore de points. Choisis un budget en entrant, et arrête-toi à temps.'
        : 'Pas encore de points. Active l’écran d’entrée dans les réglages pour choisir un budget.'));
    } else {
      for (const entry of history.slice(0, 30)) {
        box.append(h('div', { style: 'padding:8px 0;border-bottom:1px solid rgba(255,255,255,.1)' },
          h('strong', {}, `${frenchDay(entry.day)} · +${entry.total} BP`),
          ...entry.gains.map(([label, points]) => h('p', { class: 'muted', style: 'margin:3px 0 0' }, `${label} : +${points}`))));
      }
      const older = history.length - 30;
      if (older > 0) box.append(h('p', { class: 'muted' }, older === 1 ? '1 journée plus ancienne' : `${older} journées plus anciennes`));
    }
    box.append(h('details', { style: 'margin-top:14px' },
      h('summary', {}, 'Comment en gagner'),
      ...Object.entries(POINTS).map(([kind, points]) => h('p', { class: 'muted' }, `${POINT_LABELS[kind]} : +${points}`)),
      h('p', { class: 'muted' }, `${POINT_LABELS.grade} : selon le palier`)));
    return box;
  }

  /** Badges gagnés, avec leur date, et à venir, avec leur condition. */
  function badgesTab() {
    const list = badgeList(store.get('badges', {}));
    const box = h('div', {});
    for (const [key, title] of [['brain', 'BrainBadges'], ['rot', 'RotBadges']]) {
      const items = list[key];
      const earned = items.filter((b) => b.day).length;
      box.append(h('h3', {}, title), h('p', { class: 'muted' }, `${earned} sur ${items.length}`));
      const grid = h('div', { class: 'badge-grid' });
      for (const item of items) {
        grid.append(h('div', { class: `badge-card${item.day ? '' : ' future'}` },
          h('strong', {}, item.name),
          item.day
            ? nodes(item.text ? h('p', {}, item.text) : null, h('p', { class: 'muted' }, `Obtenu le ${frenchDay(item.day)}`))
            : h('p', { class: 'muted' }, item.condition)));
      }
      box.append(grid);
    }
    return box;
  }

  const TABS = [['stats', 'Stats', statsTab], ['points', 'Points', pointsTab], ['badges', 'Badges', badgesTab], ['settings', 'Réglages', settingsTab]];

  let panelNews = null; // reste affiché d'un onglet à l'autre, jusqu'à la fermeture du panneau

  function openPanel(tabId) {
    const redraw = layerOpen() && layer.children[0] && layer.children[0].className === 'card panel';
    evaluateAll();
    panelNews = takeGradeNews(redraw ? panelNews : null);
    const id = tabId || TABS[0][0];
    const tab = TABS.find((t) => t[0] === id) || TABS[0];
    const card = h('div', { class: 'card panel' },
      gradeNewsNode(panelNews),
      takeBadgeAnnouncement(),
      h('div', { class: 'head' },
        h('h2', {}, 'Pause Shorts'),
        h('button', { class: 'close', title: 'Fermer', onclick: closeLayer }, '✕')),
      TABS.length > 1
        ? h('div', { class: 'tabs' },
          TABS.map(([tid, label]) => h('button', { class: tid === tab[0] ? 'on' : '', onclick: () => openPanel(tid) }, label)))
        : null,
      tab[2]()
    );
    showLayer(card, true);
  }

  /** Appelé après chaque changement de réglage. Les fonctions suivantes s'y branchent. */
  function applySettings() {
    applyGray();
    applyHide();
  }

  /* ---------- Point d'arrêt ---------- */

  /** État des arrêts du jour : prochain seuil (en secondes du jour) et nombre d'arrêts montrés. */
  function breakState() {
    const s = settings();
    const key = today();
    let b = store.get('break', null);
    if (!b || b.day !== key) {
      b = { day: key, nextAt: nextBreakAt(0, s.breakEvery, key), count: 0 };
      store.set('break', b);
    }
    return b;
  }

  let armedAt = 0; // moment où le seuil a été franchi : on attend la fin de la vidéo
  let pausedByUs = [];
  const ARMED_FALLBACK_MS = 5 * 60e3; // vidéo très longue : on n'attend pas plus de 5 min

  function pauseVideos() {
    pausedByUs = [];
    for (const v of document.querySelectorAll('video')) {
      if (!v.paused) {
        v.pause();
        pausedByUs.push(v);
      }
    }
  }

  function resumeVideos() {
    for (const v of pausedByUs) {
      if (v.isConnected) v.play().catch(() => {});
    }
    pausedByUs = [];
  }

  /*
   * Le point d'arrêt est fait de sections. Les fonctions suivantes (dépassement, noir et blanc,
   * blocage) ajoutent les leurs dans breakSections et leurs boutons dans breakButtons.
   * ctx : { s, d, count, accent, continueBtn, finish(action) }
   */
  const breakSections = [];
  const breakButtons = [];

  function showBreak() {
    armedAt = 0;
    const s = settings();
    const b = breakState();
    b.count += 1;
    store.set('break', b);
    bumpToday('breaks');
    flush();
    updateSession({ prompted: true });
    checkBadges();
    const badgeAnnouncement = takeBadgeAnnouncement();
    pauseVideos();
    const d = todayData();
    const seed = `${today()}|${b.count}`;
    const accent = ACCENTS[(b.count - 1) % ACCENTS.length];

    const finish = (action) => {
      const st = breakState();
      st.nextAt = nextBreakAt(todayData().sec, settings().breakEvery, seed);
      store.set('break', st);
      if (action === 'continue') {
        bumpToday('continues');
        emit('continue');
        closeLayer();
        resumeVideos();
      } else if (action === 'stop') {
        earn('stop');
        bumpToday('stops');
        bumpToday('halts'); // stops compte aussi « Finalement non »
        showStopped();
      }
    };

    const continueBtn = h('button', { onclick: () => finish('continue') }, 'Continuer');
    const ctx = { s, d, count: b.count, accent, continueBtn, finish };

    const card = h('div', { class: 'card', style: `--accent:${accent}` },
      gradeNewsNode(takeGradeNews()),
      badgeAnnouncement,
      h('h2', {}, "Point d'arrêt"),
      h('p', {}, h('strong', {}, formatDuration(d.sec)), ` de vidéos courtes aujourd'hui · ${d.videos} vidéos`),
      breakSections.map((fn) => fn(ctx)),
      s.quotes ? quoteNode(pick(QUOTES, today(), b.count - 1)) : null,
      h('p', {}, pick(QUESTIONS, `${today()}|q`, b.count - 1)),
      s.alternatives.length
        ? h('div', {}, h('p', { class: 'muted' }, 'Envie d’autre chose ?'),
          h('div', { class: 'chips' }, pickMany(s.alternatives, 3, seed).map((a) => h('span', { class: 'chip' }, a))))
        : null,
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => finish('stop') }, "J'arrête là"),
        breakButtons.map((fn) => fn(ctx)),
        continueBtn),
      h('p', { class: 'muted' }, 'Cet écran change de couleur et de phrase à chaque fois, pour que tu continues à le voir.')
    );
    showLayer(card, false);
  }

  function quoteNode(q) {
    if (!q) return null;
    return h('blockquote', {}, q[0], h('footer', {}, `— ${q[1]}`));
  }

  function showStopped() {
    const d = todayData();
    showLayer(h('div', { class: 'card' },
      h('h2', {}, 'C’est noté.'),
      h('p', {}, `Les vidéos restent en pause. Tu repars avec ${formatDuration(d.sec)} au compteur aujourd'hui.`),
      h('div', { class: 'row' },
        h('button', {
          class: 'primary',
          onclick: () => {
            window.close();
            location.href = 'about:blank';
          },
        }, 'Quitter la page'),
        h('button', { onclick: closeLayer }, 'Fermer cet écran'))
    ), true);
  }

  /* ---------- Dépassement de l'objectif ---------- */

  /** « Continuer » reste grisé le temps de lire ; « J'arrête là » marche tout de suite. */
  function delayButton(btn, seconds) {
    if (seconds <= 0) return;
    const label = btn.textContent;
    let left = seconds;
    btn.disabled = true;
    btn.textContent = `${label} (${left})`;
    const timer = setInterval(() => {
      left -= 1;
      if (!btn.isConnected || left <= 0) {
        clearInterval(timer);
        btn.disabled = false;
        btn.textContent = label;
        return;
      }
      btn.textContent = `${label} (${left})`;
    }, 1000);
  }

  breakSections.push((ctx) => {
    const { s, d } = ctx;
    const nodes = [];
    if (d.sec > s.dailyGoal * 60) {
      nodes.push(h('div', { class: 'over' },
        h('div', { class: 'big' }, `${formatDuration(d.sec)} aujourd'hui · objectif ${formatDuration(s.dailyGoal * 60)}`),
        h('p', {}, fillMessage(s.goalMessage, d.sec, s.dailyGoal)),
        h('p', { class: 'muted' }, 'Demain, le compteur repart de zéro.')));
      delayButton(ctx.continueBtn, s.readDelay);
    }
    if (d.continues > 0) {
      nodes.push(h('p', { class: 'muted' },
        `Tu as choisi de continuer ${d.continues} fois aujourd'hui.`));
    }
    return nodes;
  });

  /* ---------- Noir et blanc ---------- */

  function grayOn() {
    const g = store.get('gray', null);
    return Boolean(g && g.day === today() && g.on);
  }

  function setGray(on) {
    store.set('gray', { day: today(), on });
    applyGray();
  }

  let grayStyle = null;
  let grayApplied = -1;

  /** Filtre gris sur toute la page, seulement sur les pages de vidéos courtes. */
  function applyGray() {
    const s = settings();
    let level = 0;
    if (platformOf(location.href)) {
      if (grayOn()) level = 1;
      else if (s.grayProgressive) level = grayLevel(todayData().sec + pending, s.dailyGoal);
    }
    level = Math.round(level * 100) / 100;
    if (level === grayApplied) return;
    grayApplied = level;
    if (!grayStyle) {
      grayStyle = document.createElement('style');
      (document.head || document.documentElement).appendChild(grayStyle);
    }
    grayStyle.textContent = level ? `html { filter: grayscale(${level}) !important; }` : '';
  }

  breakButtons.push((ctx) => {
    if (grayOn() || ctx.d.continues < ctx.s.grayAfter) return null;
    return h('button', {
      onclick: () => {
        setGray(true);
        ctx.finish('continue');
      },
    }, 'Continuer en noir et blanc');
  });

  on('continue', () => {
    const s = settings();
    if (s.grayAuto && !grayOn() && todayData().continues >= s.grayAfter) setGray(true);
  });

  panelActions.push(() => h('button', {
    onclick: () => {
      setGray(!grayOn());
      openPanel('stats');
    },
  }, grayOn() ? 'Remettre la couleur' : 'Passer en noir et blanc'));

  on('tick', () => applyGray());

  /* ---------- Blocage volontaire ---------- */

  const HOLD_MS = 3000; // appui long : le blocage est un geste voulu, jamais un clic réflexe
  const UNLOCK_WAIT_S = 60;

  function blockState() {
    return store.get('block', null);
  }

  function isBlocked() {
    return blockRemaining(blockState(), Date.now()) > 0;
  }

  /**
   * Bouton à maintenir enfoncé HOLD_MS. Seuls les vrais gestes (isTrusted) comptent :
   * un script ou un clic automatique ne peut pas le déclencher.
   */
  function holdButton(label, onDone) {
    const fill = h('div', { class: 'fill' });
    const btn = h('button', { class: 'hold', type: 'button' }, fill, h('span', {}, label));
    let start = 0;
    let raf = 0;
    const stop = () => {
      start = 0;
      cancelAnimationFrame(raf);
      fill.style.width = '0';
    };
    const step = () => {
      if (!start) return;
      const pct = Math.min(1, (performance.now() - start) / HOLD_MS);
      fill.style.width = `${pct * 100}%`;
      if (pct >= 1) {
        stop();
        onDone();
        return;
      }
      raf = requestAnimationFrame(step);
    };
    const begin = (e) => {
      if (!e.isTrusted || e.repeat || start) return; // une touche restée enfoncée ne recommence pas
      e.preventDefault();
      start = performance.now();
      raf = requestAnimationFrame(step);
    };
    btn.addEventListener('pointerdown', begin);
    btn.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') begin(e);
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur']) btn.addEventListener(type, stop);
    return btn;
  }

  function describeBlock(b, now) {
    if (b.forever) return 'jusqu’à ce que tu le lèves';
    return `jusqu’à ${formatClock(b.until, now)} (encore ${formatDuration((b.until - now) / 1000)})`;
  }

  /** Écran de choix de la durée, puis appui long pour confirmer. */
  function showBlockChooser(prefill) {
    const s = settings();
    const choices = [
      ['m15', '15 minutes', () => ({ kind: 'minutes', minutes: 15 })],
      ['h1', '1 heure', () => ({ kind: 'minutes', minutes: 60 })],
      ['custom', null, () => ({ kind: 'minutes', minutes: Number(customMin.value) || 30 })],
      ['until', null, () => ({ kind: 'until', time: untilTime.value })],
      ['day', `Jusqu’à demain ${pad(s.startHour)}:00`, () => ({ kind: 'day' })],
      ['always', 'Toujours (jusqu’à ce que je le lève)', () => ({ kind: 'always' })],
    ];
    const customMin = h('input', { type: 'number', min: 1, max: 1440, value: 30 });
    const untilTime = h('input', { type: 'time', value: '20:00' });
    let selected = (prefill && prefill.id) || 'h1';
    const opts = h('div', { class: 'opts' }, choices.map(([id, label]) => {
      const radio = h('input', { type: 'radio', name: 'ps-block', checked: id === selected, onchange: () => { selected = id; } });
      if (id === 'custom') return h('label', {}, radio, 'Chrono :', customMin, 'minutes');
      if (id === 'until') return h('label', {}, radio, 'Jusqu’à', untilTime);
      return h('label', {}, radio, label);
    }));
    const confirm = () => {
      const now = Date.now();
      const choice = choices.find((c) => c[0] === selected)[2]();
      const until = blockEnd(choice, now, s.startHour);
      if (choice.kind !== 'always' && !until) return;
      store.set('block', { active: true, forever: choice.kind === 'always', until, since: now, choiceId: selected, choice });
      pauseVideos();
      showBlocked();
    };
    showLayer(h('div', { class: 'card' },
      h('h2', {}, 'Bloquer les vidéos courtes'),
      h('p', {}, 'YouTube Shorts, Instagram Reels et TikTok afficheront un écran calme à la place des vidéos.'),
      opts,
      holdButton('Maintenir 3 secondes pour bloquer', confirm),
      h('p', { class: 'muted' }, 'Tu pourras lever le blocage plus tard, après une minute d’attente.'),
      h('div', { class: 'row' }, h('button', { onclick: closeLayer }, 'Annuler'))
    ), true);
  }

  let blockedCard = null;

  /** Écran calme qui remplace les vidéos courtes pendant le blocage. */
  function showBlocked() {
    const b = blockState();
    const now = Date.now();
    const remaining = h('p', {}, `Vidéos courtes en pause ${describeBlock(b, now)}.`);
    const unlock = h('button', { onclick: () => showUnlock() }, 'Lever le blocage…');
    blockedCard = h('div', { class: 'card', style: '--accent:#73daca' },
      h('h2', {}, 'Tu as choisi une pause'),
      remaining,
      h('p', { class: 'muted' }, `Décidé le ${new Date(b.since).toLocaleString('fr-FR')}.`),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => { window.close(); location.href = 'about:blank'; } }, 'Quitter la page'),
        unlock));
    blockedCard.refresh = () => {
      remaining.textContent = `Vidéos courtes en pause ${describeBlock(blockState(), Date.now())}.`;
    };
    showLayer(blockedCard, false);
  }

  function showUnlock() {
    const go = h('button', {
      onclick: () => {
        const b = blockState();
        store.set('block', Object.assign({}, b, { active: false, lifted: true }));
        blockedCard = null;
        closeLayer();
      },
    }, 'Lever le blocage');
    delayButton(go, UNLOCK_WAIT_S);
    blockedCard = h('div', { class: 'card', style: '--accent:#73daca' },
      h('h2', {}, 'Lever le blocage ?'),
      h('p', {}, 'C’est ton choix. Prends une minute : si tu le veux toujours après, le bouton s’activera.'),
      h('p', {}, pick(QUESTIONS, `${today()}|unlock`, Math.floor(Date.now() / 60e3))),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => showBlocked() }, 'Garder le blocage'),
        go));
    showLayer(blockedCard, false);
  }

  /** Blocage arrivé à son terme : proposer une fois de le reconduire. */
  function showBlockEnded(b) {
    store.set('block', Object.assign({}, b, { active: false, noticed: true }));
    showLayer(h('div', { class: 'card', style: '--accent:#73daca' },
      h('h2', {}, 'Ton blocage est terminé'),
      h('p', {}, 'Les vidéos courtes sont de nouveau accessibles. Veux-tu le reconduire ?'),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => showBlockChooser({ id: b.choiceId }) }, 'Reconduire…'),
        h('button', { onclick: closeLayer }, 'Non merci'))
    ), true);
  }

  // Pendant un blocage, aucune vidéo courte ne démarre, même en arrière-plan.
  document.addEventListener('play', (e) => {
    if (platformOf(location.href) && isBlocked() && e.target && e.target.pause) e.target.pause();
  }, true);

  on('tick', (platform) => {
    if (!platform) return;
    const b = blockState();
    if (isBlocked()) {
      for (const v of document.querySelectorAll('video')) if (!v.paused) v.pause();
      if (!layerOpen() || !blockedCard || !blockedCard.isConnected) showBlocked();
      else if (blockedCard.refresh) blockedCard.refresh();
    } else if (b && b.active && !b.forever && !b.noticed && !layerOpen()) {
      showBlockEnded(b);
    }
  });

  breakButtons.push((ctx) => h('button', {
    onclick: () => {
      ctx.finish('block');
      showBlockChooser();
    },
  }, 'Bloquer…'));

  panelActions.push(() => (isBlocked()
    ? null
    : h('button', { onclick: () => showBlockChooser() }, 'Bloquer les vidéos courtes…')));

  /* ---------- Écran d'entrée : respiration, intention, budget ---------- */

  const INTENTIONS = ['Faire une pause', 'Je m’ennuie', 'Chercher quelque chose', 'Me changer les idées', 'Rien de précis'];
  const BUDGETS = [[2, '2 min'], [5, '5 min'], [10, '10 min'], [0, 'Sans limite']];

  function updateSession(patch) {
    store.set('session', Object.assign(session(), patch));
  }

  function chipGroup(items, initial, onPick) {
    const box = h('div', { class: 'chips' });
    let current = initial;
    const render = () => {
      box.replaceChildren(...items.map(([value, label]) => h('span', {
        class: `chip pickable${value === current ? ' on' : ''}`,
        onclick: () => {
          current = value;
          onPick(value);
          render();
        },
      }, label)));
    };
    render();
    return box;
  }

  function showEntry() {
    const s = settings();
    pauseVideos();
    let intention = '';
    let budget = 0;
    const free = h('input', { type: 'text', placeholder: 'Ou en quelques mots…', maxLength: 80 });
    const go = h('button', {
      class: 'hidden',
      onclick: () => {
        updateSession({
          intention: (free.value.trim() || intention).slice(0, 80),
          budgetMin: budget,
          budget,
          budgetFrom: (session().sec || 0) + pending,
          budgetNoticed: false,
        });
        closeLayer();
        resumeVideos();
      },
    }, 'Continuer');
    const questions = h('div', { class: 'hidden' },
      h('h3', {}, 'Tu viens pour quoi ?'),
      chipGroup(INTENTIONS.map((x) => [x, x]), null, (v) => { intention = v; }),
      free,
      h('h3', {}, 'Combien de temps ?'),
      chipGroup(BUDGETS, 0, (v) => { budget = v; }));
    const breath = h('div', { class: 'center' },
      h('div', { class: 'breath' }),
      h('p', {}, 'Inspire quand le cercle grandit, expire quand il se réduit.'));
    const reveal = () => {
      breath.classList.add('hidden');
      questions.classList.remove('hidden');
      go.classList.remove('hidden');
    };
    showLayer(h('div', { class: 'card', style: `--accent:${pick(ACCENTS, today(), todayData().opens)}` },
      gradeNewsNode(takeGradeNews()),
      h('h2', {}, 'Un instant avant de commencer'),
      breath,
      questions,
      h('div', { class: 'row' },
        h('button', {
          class: 'primary',
          onclick: () => {
            if (!session().refusedPaid) earn('refused');
            updateSession({ refusedPaid: true });
            bumpToday('stops');
            showStopped();
          },
        }, 'Finalement non'),
        go)
    ), false);
    if (s.entryBreath > 0) setTimeout(reveal, s.entryBreath * 1000);
    else reveal();
  }

  on('session', () => {
    if (settings().entryScreen && !isBlocked()) showEntry();
  });

  /* Budget de session : à la fin de la vidéo, rappeler son propre choix. */
  let budgetArmed = false;

  /** Relu à chaque fois : un autre onglet a pu prolonger ou commencer une autre session. */
  function budgetOver() {
    const sess = session();
    return Boolean(sess.budgetMin) && !sess.budgetNoticed &&
      (sess.sec || 0) + pending - sess.budgetFrom >= sess.budgetMin * 60;
  }

  function showBudgetEnd() {
    budgetArmed = false;
    flush(); // ce qui a été regardé avant le rappel ne compte pas en dépassement
    const sess = session();
    updateSession({ budgetNoticed: true, prompted: true });
    pauseVideos();
    const extend = (min) => {
      const now = session();
      updateSession(Object.assign(
        { budgetMin: min, budgetFrom: (now.sec || 0) + pending, budgetNoticed: false },
        min ? { extensions: (now.extensions || 0) + 1 } : { unlimited: true }
      ));
      bumpToday('continues');
      emit('continue');
      closeLayer();
      resumeVideos();
    };
    showLayer(h('div', { class: 'card', style: '--accent:#e0af68' },
      h('h2', {}, `Tes ${sess.budgetMin} minutes sont passées`),
      h('p', {}, sess.intention
        ? `Ton intention en arrivant : « ${sess.intention} ». C’est le moment que tu avais fixé.`
        : 'C’est le moment que tu avais fixé en arrivant.'),
      h('div', { class: 'row' },
        h('button', {
          class: 'primary',
          onclick: () => {
            bumpToday('stops');
            bumpToday('halts');
            showStopped();
          },
        }, "J'arrête là"),
        h('button', { onclick: () => extend(5) }, 'Encore 5 min'),
        h('button', { onclick: () => extend(0) }, 'Continuer sans limite'))
    ), false);
  }

  on('tick', (platform, playing) => {
    if (!platform || !playing || layerOpen()) return;
    if (budgetOver()) budgetArmed = true;
  });

  on('videoEnd', () => {
    if (budgetArmed && !layerOpen() && budgetOver()) showBudgetEnd();
  });

  // Nouvelle session : ce qui attendait la fin d'une vidéo de l'ancienne n'a plus lieu d'être.
  on('session', () => {
    budgetArmed = false;
    armedAt = 0;
  });

  on('tick', (platform, playing) => {
    if (!platform || !playing || layerOpen()) return;
    const b = breakState();
    const sec = todayData().sec + pending;
    if (!armedAt && sec >= b.nextAt) armedAt = Date.now();
    if (armedAt && Date.now() - armedAt > ARMED_FALLBACK_MS) showBreak();
  });

  on('videoEnd', () => {
    if (armedAt && !layerOpen() && todayData().sec + pending >= breakState().nextAt) showBreak();
  });

  /* ---------- Masquer les points d'entrée ---------- */

  let hideStyle = null;

  function applyHide() {
    const css = settings().hideEntrances ? hideCss(location.hostname) : '';
    if (!hideStyle) {
      if (!css) return;
      hideStyle = document.createElement('style');
      (document.head || document.documentElement).appendChild(hideStyle);
    }
    if (hideStyle.textContent !== css) hideStyle.textContent = css;
  }

  applyHide();

  /* ---------- Boucle principale ---------- */

  let ticks = 0;

  function tick() {
    mountUI();
    const platform = platformOf(location.href);
    const visible = document.visibilityState === 'visible';
    // Pendant un blocage, la vidéo est arrêtée aussitôt : ni temps, ni ouverture, ni session.
    const v = platform && visible && !isBlocked() ? activeVideo() : null;
    const now = Date.now();
    const prevTick = lastTickAt;
    lastTickAt = now;
    // 4 h vient de passer : ce qui reste à écrire appartient à la veille.
    if (pending && dayKey(new Date(pendingAt), settings().startHour) !== today()) flush();
    if (v) {
      if (now - Math.max(lastPlayAt, store.get('lastSeen', 0)) > SESSION_GAP_MS) startSession(now);
      lastPlayAt = now;
      if (pendingPlatform && pendingPlatform !== platform) flush();
      pendingPlatform = platform;
      const step = watchedStep(prevTick, now, store.get('counted', 0));
      if (step) {
        store.set('counted', now);
        pending += step / 1000;
        pendingAt = now;
      }
      watchVideo(platform, v);
    }
    if (ticks++ % 5 === 0) { // dès la première seconde, puis toutes les 5
      flush();
      if (visible) evaluateAll(); // un seul onglet évalue : pas de points en double
    }
    const lost = !v && visible && expectsVideo(location.href) && !isBlocked() && !layerOpen() && !visibleVideo();
    noVideoMs = lost ? noVideoMs + Math.min(MAX_STEP_MS, Math.max(0, now - prevTick)) : 0;
    emit('tick', platform, Boolean(v));
    renderBadge(platform);
  }

  GM_registerMenuCommand('Stats et réglages', () => openPanel());
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', flush);
  window.addEventListener('pagehide', flush);
})();
