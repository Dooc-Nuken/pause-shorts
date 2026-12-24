const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../pause-shorts.user.js');

test('dayKey : la journée commence à startHour', () => {
  assert.equal(C.dayKey(new Date(2026, 11, 12, 1, 30), 4), '2026-12-11');
  assert.equal(C.dayKey(new Date(2026, 11, 12, 4, 0), 4), '2026-12-12');
  assert.equal(C.dayKey(new Date(2026, 11, 12, 0, 10), 0), '2026-12-12');
});

test('platformOf : seules les pages de vidéos courtes comptent', () => {
  assert.equal(C.platformOf('https://www.youtube.com/shorts/abc123'), 'youtube');
  assert.equal(C.platformOf('https://m.youtube.com/shorts/abc123'), 'youtube');
  assert.equal(C.platformOf('https://www.youtube.com/watch?v=abc'), null);
  assert.equal(C.platformOf('https://www.instagram.com/reels/xyz/'), 'instagram');
  assert.equal(C.platformOf('https://www.instagram.com/reel/xyz/'), 'instagram');
  assert.equal(C.platformOf('https://www.instagram.com/'), null);
  assert.equal(C.platformOf('https://www.tiktok.com/foryou'), 'tiktok');
  assert.equal(C.platformOf('pas une url'), null);
});

test('formatDuration', () => {
  assert.equal(C.formatDuration(42), '42 s');
  assert.equal(C.formatDuration(754), '12 min');
  assert.equal(C.formatDuration(3900), '1 h 05');
});

test('addSeconds ne modifie pas l\'objet reçu', () => {
  const d0 = {};
  const d1 = C.addSeconds(d0, '2026-12-12', 'tiktok', 5);
  const d2 = C.addSeconds(d1, '2026-12-12', 'youtube', 3);
  assert.deepEqual(d0, {});
  assert.equal(d2['2026-12-12'].sec, 8);
  assert.deepEqual(d2['2026-12-12'].byPlatform, { tiktok: 5, youtube: 3 });
  assert.equal(d1['2026-12-12'].sec, 5);
});

const sessBase = { day: '2026-12-12', sec: 60, budget: 5, extensions: 0, unlimited: false, prompted: false, settled: false };
const settle = (patch = {}, extra = {}) => C.settleSession({
  sess: { ...sessBase, ...patch }, ledger: {}, days: {}, endDay: '2026-12-12', goalMin: 30, ...extra,
});

test('BP : budget tenu contrôlé, 50 points', () => {
  const r = settle({ sec: 300 });
  assert.equal(r.controlled, true);
  assert.equal(r.ledger['2026-12-12'].budget, 50);
});

test('BP : dépassement au-delà de la tolérance non contrôlé', () => {
  assert.equal(settle({ sec: 606 }).controlled, false);
});

test('BP : une extension reste contrôlée sans les 50, deux la rendent non contrôlée', () => {
  const once = settle({ extensions: 1, sec: 600 });
  assert.equal(once.controlled, true);
  assert.equal(once.ledger['2026-12-12'].budget, undefined);
  assert.equal(once.ledger['2026-12-12'].spontaneous, 20);
  assert.equal(settle({ extensions: 2, sec: 900 }).controlled, false);
});

test('BP : sans limite, sans budget ou objectif dépassé, aucun point et acquis intacts', () => {
  const ledger = { '2026-12-12': { stop: 20 } };
  const over = { sec: 1801 };
  for (const [patch, extra] of [
    [{ unlimited: true }, {}],
    [{ budget: 0 }, {}],
    [{}, { days: { '2026-12-12': over } }],
    [{}, { endDay: '2026-12-13', days: { '2026-12-13': over } }], // session à cheval sur 4 h
  ]) {
    const r = settle(patch, { ledger, ...extra });
    assert.equal(r.controlled, false);
    assert.deepEqual(r.ledger, ledger);
    assert.equal(r.days['2026-12-12'].sessions, 1);
    assert.equal(r.days['2026-12-12'].controlled, 0);
  }
});

test('BP : spontané plafonné à cinq, la sixième session garde les 50', () => {
  let ledger = {};
  for (let i = 0; i < 6; i++) ledger = settle({ prompted: false }, { ledger }).ledger;
  assert.equal(ledger['2026-12-12'].spontaneous, 100);
  assert.equal(ledger['2026-12-12'].budget, 300);
});

test('BP : prompted empêche le spontané', () => {
  assert.equal(settle({ prompted: true }).ledger['2026-12-12'].spontaneous, undefined);
});

test('BP : sessions courtes, anciennes et déjà évaluées sont ignorées', () => {
  for (const patch of [{ sec: 4 }, { day: undefined }, { settled: true }]) {
    const r = settle(patch);
    assert.equal(r.controlled, null);
    assert.deepEqual(r.ledger, {});
    assert.deepEqual(r.days, {});
  }
});

test('BP : la session évaluée est comptée dans son jour, avec l\'objectif du moment', () => {
  const days = { '2026-12-12': { sec: 300, sessions: 1, controlled: 0 } };
  const r = settle({}, { days });
  assert.deepEqual(
    [r.days['2026-12-12'].sessions, r.days['2026-12-12'].controlled, r.days['2026-12-12'].goal, r.days['2026-12-12'].sec],
    [2, 1, 30, 300]);
  assert.deepEqual(days, { '2026-12-12': { sec: 300, sessions: 1, controlled: 0 } });
});

test('BP : total de tous les jours', () => {
  assert.equal(C.totalPoints({}), 0);
  assert.equal(C.totalPoints({ '2026-12-11': { stop: 20 }, '2026-12-12': { budget: 50, spontaneous: 20 } }), 90);
});

test('pointsHistory : ordre, détails, jours vides, type inconnu et registre vide', () => {
  assert.deepEqual(C.pointsHistory({
    '2026-12-10': { stop: 20, budget: 50 },
    '2026-12-11': { mystery: 7 },
    '2026-12-12': { refused: 0 },
    '2026-12-13': { free: 10, control: 100 },
  }), [
    { day: '2026-12-13', total: 110, gains: [['Journée sans vidéo', 10], ['Journée en contrôle', 100]] },
    { day: '2026-12-11', total: 7, gains: [['mystery', 7]] },
    { day: '2026-12-10', total: 70, gains: [["J'arrête là", 20], ['Arrêt dans le budget', 50]] },
  ]);
  assert.deepEqual(C.pointsHistory({}), []);
  assert.equal(C.frenchDay('2026-12-31'), '31/12/2026');
});

test('chaque type de POINTS a un libellé français', () => {
  assert.deepEqual(Object.keys(C.POINT_LABELS), Object.keys(C.POINTS));
  assert.deepEqual(C.POINT_LABELS, {
    budget: 'Arrêt dans le budget', stop: "J'arrête là", spontaneous: 'Arrêt spontané',
    refused: 'Finalement non', control: 'Journée en contrôle', free: 'Journée sans vidéo',
  });
});

test('BP : ajout immuable et n nul ou négatif sans effet', () => {
  const ledger = { '2026-12-12': { stop: 20 } };
  const out = C.addPoints(ledger, '2026-12-12', 'stop', 5);
  assert.deepEqual(ledger, { '2026-12-12': { stop: 20 } });
  assert.equal(out['2026-12-12'].stop, 25);
  assert.deepEqual(C.addPoints(ledger, '2026-12-12', 'stop', 0), ledger);
  assert.deepEqual(C.addPoints(ledger, '2026-12-12', 'stop', -2), ledger);
});

test('BP jour : journée contrôlée donne 100 une seule fois', () => {
  const days = { '2026-12-11': { sec: 600, sessions: 1, controlled: 1, goal: 30 } };
  const a = C.evaluateDays({ ledger: {}, days, last: '2026-12-10', today: '2026-12-12', goalMin: 20 });
  const b = C.evaluateDays({ ledger: a.ledger, days, last: '2026-12-10', today: '2026-12-12', goalMin: 20 }); // même jour rejugé
  assert.equal(C.POINTS.control, 100);
  assert.deepEqual(a, b);
  assert.equal(b.ledger['2026-12-11'].control, 100);
});

test('BP jour : jours sans vidéo donnent chacun 10, même absents', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-10': { sec: 0, videos: 0, sessions: 0 } }, last: '2026-12-09', today: '2026-12-13', goalMin: 30 });
  assert.equal(C.POINTS.free, 10);
  assert.deepEqual(r.ledger, {
    '2026-12-10': { free: 10 }, '2026-12-11': { free: 10 }, '2026-12-12': { free: 10 },
  });
  assert.equal(r.last, '2026-12-12');
});

test('BP jour : une session non contrôlée à cheval sur 4 h compte pour les deux jours', () => {
  const r = settle({ unlimited: true }, { endDay: '2026-12-13', days: { '2026-12-12': { sec: 60 }, '2026-12-13': { sec: 60 } } });
  assert.equal(C.dayBonus(r.days['2026-12-12'], 30), null);
  assert.equal(C.dayBonus(r.days['2026-12-13'], 30), null);
  const ok = settle({}, { endDay: '2026-12-13', days: { '2026-12-13': { sec: 60 } } });
  assert.equal(ok.days['2026-12-12'].sessions, 1);
  assert.equal(ok.days['2026-12-13'].sessions, undefined);
});

test('BP jour : session non contrôlée ne donne rien', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-11': { sec: 60, videos: 1, sessions: 1, controlled: 0 } }, last: '2026-12-10', today: '2026-12-12', goalMin: 30 });
  assert.deepEqual(r.ledger, {});
});

test('BP jour : temps au-dessus de l’objectif ne donne rien', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-11': { sec: 1801, sessions: 1, controlled: 1 } }, last: '2026-12-10', today: '2026-12-12', goalMin: 30 });
  assert.deepEqual(r.ledger, {});
});

test('BP jour : objectif enregistré ce jour-là prime sur le réglage actuel', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-11': { sec: 1500, sessions: 1, controlled: 1, goal: 25 } }, last: '2026-12-10', today: '2026-12-12', goalMin: 20 });
  assert.equal(r.ledger['2026-12-11'].control, 100);
});

test('BP jour : aujourd’hui n’est jamais évalué', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-11': { sec: 0 }, '2026-12-12': { sec: 0 } }, last: '2026-12-10', today: '2026-12-12', goalMin: 30 });
  assert.equal(r.ledger['2026-12-11'].free, 10);
  assert.equal(r.ledger['2026-12-12'], undefined);
});

test('BP jour : session ouverte depuis hier garde hier en attente', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-11': { sec: 0 } }, last: '2026-12-10', today: '2026-12-12', openDay: '2026-12-11', goalMin: 30 });
  assert.deepEqual(r, { ledger: {}, last: '2026-12-10' });
});

test('BP jour : premier lancement ne paie rien et initialise last à today', () => {
  const r = C.evaluateDays({ ledger: {}, days: {}, today: '2026-12-12', goalMin: 30 });
  assert.deepEqual(r, { ledger: {}, last: '2026-12-12' });
});

test('BP jour : secondes sans session ne donnent rien', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-11': { sec: 60, videos: 1, sessions: 0 } }, last: '2026-12-10', today: '2026-12-12', goalMin: 30 });
  assert.deepEqual(r.ledger, {});
});

test('BP jour : passage de mois', () => {
  const r = C.evaluateDays({ ledger: {}, days: { '2026-12-31': { sec: 0, videos: 0, sessions: 0 } }, last: '2026-12-30', today: '2027-01-02', goalMin: 30 });
  assert.equal(r.ledger['2026-12-31'].free, 10);
  assert.equal(r.ledger['2027-01-01'].free, 10);
  assert.equal(r.last, '2027-01-01');
});

test('BP jour : last égal ou après today reste inchangé', () => {
  const r = C.evaluateDays({ ledger: {}, days: {}, last: '2026-12-13', today: '2026-12-12', goalMin: 30 });
  assert.deepEqual(r, { ledger: {}, last: '2026-12-13' });
});

test('sanitizeSettings : bornes, types, valeurs vides', () => {
  const s = C.sanitizeSettings({ breakEvery: '999', dailyGoal: '', readDelay: 'abc', grayAuto: 1, inconnu: 3 });
  assert.equal(s.breakEvery, 240);
  assert.equal(s.dailyGoal, C.DEFAULT_SETTINGS.dailyGoal);
  assert.equal(s.readDelay, C.DEFAULT_SETTINGS.readDelay);
  assert.equal(s.grayAuto, true);
  assert.equal('inconnu' in s, false);
  assert.deepEqual(C.sanitizeSettings({ alternatives: ' Marcher \n\n Lire ' }).alternatives, ['Marcher', 'Lire']);
  assert.deepEqual(C.sanitizeSettings({ alternatives: '' }).alternatives, C.DEFAULT_SETTINGS.alternatives);
  assert.equal(C.sanitizeSettings({ goalMessage: '  ' }).goalMessage, C.DEFAULT_SETTINGS.goalMessage);
  assert.deepEqual(C.sanitizeSettings(null), C.DEFAULT_SETTINGS);
});

test('shiftDay traverse les mois', () => {
  assert.equal(C.shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(C.shiftDay('2026-03-01', -1), '2026-02-28');
});

test('stats : moyennes hors aujourd\'hui, jours vides = 0, séries', () => {
  const days = {
    '2026-12-08': { sec: 600 },
    // 09 absent : 0 s
    '2026-12-10': { sec: 3600, byPlatform: { tiktok: 3600 } },
    '2026-12-11': { sec: 300, byPlatform: { youtube: 300 } },
    '2026-12-12': { sec: 9999, byPlatform: { youtube: 9999 } },
  };
  const st = C.stats(days, '2026-12-12', 30);
  assert.equal(st.today, 9999);
  assert.equal(st.avg7, (600 + 0 + 3600 + 300) / 4);
  assert.equal(st.pastDays30, 4);
  assert.equal(st.underGoal30, 3);
  assert.equal(st.bestStreak, 2);
  assert.equal(st.currentStreak, 1);
  assert.equal(st.byPlatform.youtube, 10299);
  assert.equal(st.last14.length, 14);
  assert.equal(st.last14[13].key, '2026-12-12');
  assert.equal(C.stats({}, '2026-12-12', 30).avg7, null);
});

test('bump, ordinal, isLoop', () => {
  const d = C.bump(C.bump({}, '2026-12-12', 'videos'), '2026-12-12', 'videos', 2);
  assert.equal(d['2026-12-12'].videos, 3);
  assert.equal(d['2026-12-12'].sec, 0);
  assert.equal(C.ordinal(1), '1re');
  assert.equal(C.ordinal(4), '4e');
  assert.equal(C.isLoop(14.5, 0.2, 15), true);
  assert.equal(C.isLoop(3, 0.2, 15), false); // retour en arrière manuel au début
  assert.equal(C.isLoop(14.5, 14.8, 15), false);
  assert.equal(C.isLoop(14.5, 0.2, NaN), false);
});

test('pick : stable par graine, un autre texte à chaque arrêt', () => {
  const a = C.pick(C.QUOTES, '2026-12-12', 0);
  assert.equal(C.pick(C.QUOTES, '2026-12-12', 0), a);
  assert.notEqual(C.pick(C.QUOTES, '2026-12-12', 1), a);
  assert.equal(C.pick([], 'x', 0), undefined);
});

test('pickMany : n éléments distincts', () => {
  const r = C.pickMany(['a', 'b', 'c', 'd', 'e'], 3, 'seed');
  assert.equal(r.length, 3);
  assert.equal(new Set(r).size, 3);
  assert.deepEqual(C.pickMany(['a'], 3, 'seed'), ['a']);
});

test('nextBreakAt : 20 min ± 2 min, jamais moins d\'une minute', () => {
  for (let i = 0; i < 50; i++) {
    const n = C.nextBreakAt(100, 20, `s${i}`);
    assert.ok(n >= 100 + 18 * 60 && n <= 100 + 22 * 60, String(n));
  }
  assert.ok(C.nextBreakAt(0, 1, 'x') >= 60);
});

test('les couleurs des arrêts ne contiennent pas de rouge vif', () => {
  for (const c of C.ACCENTS) {
    const r = parseInt(c.slice(1, 3), 16);
    const g = parseInt(c.slice(3, 5), 16);
    assert.ok(!(r > 200 && g < 120), c);
  }
});

test('fillMessage remplace temps et objectif', () => {
  assert.equal(C.fillMessage('{temps} sur {objectif}, {temps}', 2700, 30), '45 min sur 30 min, 45 min');
});

test('grayLevel : 0 avant l\'objectif, 1 à deux fois l\'objectif', () => {
  assert.equal(C.grayLevel(1000, 30), 0);
  assert.equal(C.grayLevel(2700, 30), 0.5);
  assert.equal(C.grayLevel(99999, 30), 1);
});

test('blockEnd : chrono, heure, demain, toujours', () => {
  const now = new Date(2026, 11, 12, 17, 0).getTime();
  assert.equal(C.blockEnd({ kind: 'minutes', minutes: 15 }, now, 4), now + 15 * 60e3);
  assert.equal(C.blockEnd({ kind: 'until', time: '18:30' }, now, 4), new Date(2026, 11, 12, 18, 30).getTime());
  assert.equal(C.blockEnd({ kind: 'until', time: '09:00' }, now, 4), new Date(2026, 11, 13, 9, 0).getTime());
  assert.equal(C.blockEnd({ kind: 'until', time: 'nimporte' }, now, 4), null);
  assert.equal(C.blockEnd({ kind: 'day' }, now, 4), new Date(2026, 11, 13, 4, 0).getTime());
  const nuit = new Date(2026, 11, 13, 1, 0).getTime();
  assert.equal(C.blockEnd({ kind: 'day' }, nuit, 4), new Date(2026, 11, 13, 4, 0).getTime());
  assert.equal(C.blockEnd({ kind: 'always' }, now, 4), null);
});

test('blockRemaining', () => {
  assert.equal(C.blockRemaining(null, 0), 0);
  assert.equal(C.blockRemaining({ active: true, forever: true }, 0), Infinity);
  assert.equal(C.blockRemaining({ active: true, until: 5000 }, 1000), 4000);
  assert.equal(C.blockRemaining({ active: true, until: 5000 }, 9000), 0);
  assert.equal(C.blockRemaining({ active: false, forever: true }, 0), 0);
});

test('formatClock', () => {
  const now = new Date(2026, 11, 12, 17, 0).getTime();
  assert.equal(C.formatClock(new Date(2026, 11, 12, 18, 5).getTime(), now), '18:05');
  assert.equal(C.formatClock(new Date(2026, 11, 13, 4, 0).getTime(), now), 'demain 04:00');
});

test('hideCss : règles par site, rien ailleurs', () => {
  assert.match(C.hideCss('www.youtube.com'), /ytd-reel-shelf-renderer/);
  assert.match(C.hideCss('www.instagram.com'), /a\[href="\/reels\/"\]/);
  assert.equal(C.hideCss('www.tiktok.com'), '');
  assert.match(C.hideCss('m.youtube.com'), /display: none !important/);
});
