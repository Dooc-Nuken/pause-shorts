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

test('formatSpan : unités les plus grandes et arrondi vers le bas', () => {
  const h = 3600e3;
  const d = 24 * h;
  assert.equal(C.formatSpan(0), '0 min');
  assert.equal(C.formatSpan(45 * 60e3), '45 min');
  assert.equal(C.formatSpan(h - 1), '59 min');
  assert.equal(C.formatSpan(5 * h + 59 * 60e3), '5 h');
  assert.equal(C.formatSpan(d - 1), '23 h');
  assert.equal(C.formatSpan(3 * d + h), '3 jours');
  assert.equal(C.formatSpan(d), '1 jour');
  assert.equal(C.formatSpan(2 * 30 * d), '2 mois');
  assert.equal(C.formatSpan(365 * d), '1 an');
  assert.equal(C.formatSpan(3 * 365 * d), '3 ans');
});

test('formatSpanLeft : arrondi vers le haut, unité suivante comprise', () => {
  const h = 3600e3;
  const d = 24 * h;
  assert.equal(C.formatSpanLeft(1), '1 min');
  assert.equal(C.formatSpanLeft(2 * h + 1), '3 h');
  assert.equal(C.formatSpanLeft(h - 1), '1 h');
  assert.equal(C.formatSpanLeft(d - 1), '1 jour');
  assert.equal(C.formatSpanLeft(30 * d - 1), '1 mois');
  assert.equal(C.formatSpanLeft(365 * d - 1), '1 an');
});

test('gradeView : état du grade et pause', () => {
  const h = 3600e3;
  const now = new Date(2026, 11, 24, 12).getTime();
  const day = '2026-12-24';
  const control = (ms, best = 0, lastDay = day) => ({ acc: 0, from: now - ms, lastDay, paid: 0, best });
  assert.deepEqual(C.gradeView(control(30 * 60e3), now, 4), {
    current: null, best: null, next: C.GRADES[0], ms: 30 * 60e3, leftMs: 30 * 60e3, paused: false,
  });
  const between = C.gradeView(control(5 * h, 2), now, 4);
  assert.equal(between.current, C.GRADES[2]);
  assert.equal(between.best, C.GRADES[2]);
  assert.equal(between.next, C.GRADES[3]);
  assert.equal(between.leftMs, 3 * h);
  const last = C.gradeView(control(11 * 365 * 24 * h), now, 4);
  assert.equal(last.current, C.GRADES.at(-1));
  assert.equal(last.next, null);
  assert.equal(last.leftMs, null);
  const reset = C.gradeView({ acc: 0, from: now, lastDay: day, paid: 0, best: 7 }, now, 4);
  assert.equal(reset.current, null);
  assert.equal(reset.best, C.GRADES[6]);
  const paused = C.gradeView(control(5 * h, 7, '2026-12-20'), now, 4);
  assert.equal(paused.paused, true);
  assert.equal(paused.best, C.GRADES[6]);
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
  assert.deepEqual(Object.keys(C.POINT_LABELS).filter((kind) => kind !== 'grade'), Object.keys(C.POINTS));
  assert.deepEqual(C.POINT_LABELS, {
    budget: 'Arrêt dans le budget', stop: "J'arrête là", spontaneous: 'Arrêt spontané',
    refused: 'Finalement non', control: 'Journée en contrôle', free: 'Journée sans vidéo', grade: 'Nouveau palier de grade',
  });
});

test('grades : 33 paliers, durées, BP et noms de la spec', () => {
  const h = 3600000;
  const d = 24 * h;
  const attendus = [
    [h, 5, 'Pouce au repos'], [2 * h, 5, 'Pause-café prolongée'], [4 * h, 10, 'Scroll ? Connais pas'],
    [8 * h, 10, 'Enfant du contrôle'], [10 * h, 15, 'Dix doigts sous contrôle'], [12 * h, 15, 'Midi-minuit sans fil'],
    [16 * h, 20, 'Goûter sans écran'], [d, 50, 'Lune de miel avec le réel'], [4 * d, 100, 'Les Quatre Fantastiques'],
    [7 * d, 200, 'Swipe-moi si tu peux'], [14 * d, 300, 'Padawan du réel'], [21 * d, 400, 'Trois semaines, reels sous contrôle'],
    ...['JeBy de la Focus', 'Maître JeBy', 'Saison 1 terminée', "Algorithme ? C'est qui ?", "Les Shorts, c'est moi qui décide",
      "Demi-tour de l'algo", 'Septième ciel du réel', 'Pouce en préretraite', 'Bébé du réel (9 mois, ça se fête)',
      'Dix mois, zéro émoi', 'Presque-un-an'].map((nom, i) => [(i + 1) * 30 * d, 1000, nom]),
    ...['Joyeux non-anniversaire', 'Terrible two du réel', 'Vétéran du réel ★3', 'Vétéran du réel ★4', 'Vétéran du réel ★5',
      'Vétéran du réel ★6', 'Vétéran du réel ★7', 'Vétéran du réel ★8', 'Vétéran du réel ★9',
      'Le Grand Débranché'].map((nom, i) => [(i + 1) * 365 * d, 10000, nom]),
  ];
  assert.equal(attendus.length, 33);
  assert.deepEqual(C.GRADES.map(({ ms, bp, name }) => [ms, bp, name]), attendus);
});

test('grades : temps, pause de deux jours, sessions et paiement', () => {
  const hour = 3600000;
  const now = new Date(2026, 11, 12, 12).getTime();
  const day = '2026-12-12';
  const fresh = C.newControl(now, day);
  assert.deepEqual(fresh, { acc: 0, from: now, lastDay: day, paid: 0, best: 0 });
  assert.equal(C.gradeCount(C.GRADES[0].ms - 1), 0);
  assert.equal(C.gradeCount(C.GRADES[0].ms), 1);
  assert.equal(C.gradeCount(C.GRADES[2].ms), 3);
  assert.equal(C.gradeOf(0), null);
  assert.equal(C.gradeOf(1), C.GRADES[0]);
  assert.equal(C.gradeCount(Infinity), 33);

  const last = '2026-12-10';
  const pause = C.pauseAt(last, 4);
  assert.equal(pause, new Date(2026, 11, 13, 4).getTime());
  const c = { acc: 0, from: new Date(2026, 11, 10, 4).getTime(), lastDay: last, paid: 0, best: 2 };
  assert.equal(C.controlTime(c, new Date(2026, 11, 12, 4).getTime(), 4), 48 * hour);
  assert.equal(C.controlTime(c, new Date(2026, 11, 14, 4).getTime(), 4), 72 * hour);
  assert.equal(C.controlTime({ ...c, from: new Date(2026, 11, 11, 4).getTime(), lastDay: '2026-12-11' }, new Date(2026, 11, 14, 8).getTime(), 4), 72 * hour);

  const resumed = C.controlAfterSession(c, { controlled: true, start: pause + hour, end: pause + 2 * hour, endDay: '2026-12-13' }, 4);
  assert.deepEqual(resumed, { acc: 72 * hour, from: pause + hour, lastDay: '2026-12-13', paid: 0, best: 2 });
  const failed = C.controlAfterSession(c, { controlled: false, start: pause + hour, end: pause + 2 * hour, endDay: '2026-12-13' }, 4);
  assert.deepEqual(failed, { acc: 0, from: pause + 2 * hour, lastDay: '2026-12-13', paid: 0, best: 2 });
  assert.equal(C.controlAfterSession(c, { controlled: null, start: 0, end: 0, endDay: '' }, 4), c);

  const before = { acc: 0, from: now, lastDay: day, paid: 0, best: 0 };
  const originals = { ...before };
  const paid = C.payGrades(before, {}, { now: now + 5 * hour, today: day, startHour: 4 });
  assert.equal(paid.control.paid, 3);
  assert.equal(paid.control.best, 3);
  assert.equal(paid.ledger[day].grade, 20);
  assert.deepEqual(before, originals);
  assert.deepEqual(C.payGrades(paid.control, paid.ledger, { now: now + 5 * hour, today: day, startHour: 4 }), paid);
  const reset = C.controlAfterSession(before, { controlled: false, start: now, end: now, endDay: day }, 4);
  const repaid = C.payGrades(reset, paid.ledger, { now: reset.from + 4 * hour, today: day, startHour: 4 });
  assert.equal(repaid.ledger[day].grade, 40);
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

test('badges : catalogue ordonné, ids uniques et 8 + 10 entrées', () => {
  assert.equal(C.BADGES.filter((b) => b.side === 'brain').length, 8);
  assert.equal(C.BADGES.filter((b) => b.side === 'rot').length, 10);
  assert.equal(new Set(C.BADGES.map((b) => b.id)).size, 18);
  assert.deepEqual(C.BADGES.map((b) => b.id), ['brake', 'uturn', 'exit', 'thumb', 'chosen', 'comeback', 'bigbrain', 'galaxy', 'tourist', 'regular', 'marathon', 'night', 'morning', 'triathlon', 'fullday', 'steel', 'legend', 'ultimate']);
});

test('badgeList : groupes, comptes, obtenus récents d’abord et ids inconnus ignorés', () => {
  const list = C.badgeList({ tourist: '2026-12-20', brake: '2026-12-23', mystery: '2026-12-24' });
  assert.deepEqual(list.brain.slice(0, 2).map((b) => [b.id, b.day]), [['brake', '2026-12-23'], ['uturn', null]]);
  assert.deepEqual(list.rot.slice(0, 2).map((b) => [b.id, b.day]), [['tourist', '2026-12-20'], ['regular', null]]);
  assert.equal(list.brain.length, 8);
  assert.equal(list.rot.length, 10);
  assert.deepEqual(C.badgeList({}).brain.map((b) => b.id), C.BADGES.filter((b) => b.side === 'brain').map((b) => b.id));
  assert.equal(C.badgeList({}).brain.every((b) => b.day === null), true);
  assert.equal(C.badgeList({}).rot.length, 10);
});

test('badgeFacts : compteurs de jours, points, heures et plateformes', () => {
  const facts = C.badgeFacts({
    days: { '2026-12-20': { halts: 2, stops: 3, fullBudgets: 1, longest: 80, nightSec: 9, morningSec: 10, sec: 60, byPlatform: { youtube: 1, instagram: 1, tiktok: 1 } }, '2026-12-21': { stops: 4, sec: 3600 } },
    ledger: { '2026-12-20': { refused: 15, spontaneous: 40, budget: 50 } }, sess: { sec: 100 }, today: '2026-12-24', goalMin: 30,
  });
  assert.deepEqual([facts.halts, facts.refused, facts.chosenStops, facts.fullBudgets, facts.bp, facts.totalSec, facts.longestSession, facts.nightSec, facts.morningSec, facts.triathlon], [2, true, 9, 1, 105, 3660, 100, 9, 10, true]);
});

test('badgeFacts : deux plateformes le même jour, la troisième un autre jour, pas de triathlon', () => {
  const days = { '2026-12-20': { byPlatform: { youtube: 1, instagram: 1 } }, '2026-12-21': { byPlatform: { tiktok: 1 } } };
  assert.equal(C.badgeFacts({ days, ledger: {}, sess: {}, today: '2026-12-24', goalMin: 30 }).triathlon, false);
});

test('badges : seuils, date immuable, ajout unique et conservation', () => {
  const at = (patch) => C.unlockBadges({ badges: {}, today: '2026-12-24', facts: { halts: 1, refused: true, chosenStops: 10, fullBudgets: 1, bp: 1000, totalSec: 3600, longestSession: 3600, nightSec: C.MIN_SESSION_SEC, morningSec: C.MIN_SESSION_SEC, triathlon: true, ...patch } });
  const r = at({});
  assert.ok(r.badges.brake && r.badges.uturn && r.badges.exit && r.badges.chosen && r.badges.bigbrain && r.badges.tourist && r.badges.marathon && r.badges.night && r.badges.morning && r.badges.triathlon);
  assert.deepEqual(r.added, C.BADGES.filter((b) => r.badges[b.id]).map((b) => b.id));
  const old = C.unlockBadges({ badges: { brake: '2020-01-01' }, today: '2026-12-24', facts: { halts: 1 } });
  assert.deepEqual(old, { badges: { brake: '2020-01-01' }, added: [] });
  assert.deepEqual(C.unlockBadges({ badges: r.badges, today: '2026-12-25', facts: {} }).badges, r.badges);
});

test('badges : seuils juste en dessous', () => {
  const f = { halts: 0, refused: false, chosenStops: 9, fullBudgets: 0, bp: 999, totalSec: 3599, longestSession: 3599, nightSec: C.MIN_SESSION_SEC - 1, morningSec: C.MIN_SESSION_SEC - 1, triathlon: false };
  assert.deepEqual(C.unlockBadges({ badges: {}, today: '2026-12-24', facts: f }).added, []);
});

test('badges : chaque seuil se débloque à la limite exacte', () => {
  const cases = {
    brake: ['halts', 1], uturn: ['refused', true], exit: ['chosenStops', 10], thumb: ['chosenStops', 50],
    chosen: ['fullBudgets', 1], bigbrain: ['bp', 1000], galaxy: ['bp', 10000], tourist: ['totalSec', 3600],
    regular: ['totalSec', 36000], marathon: ['longestSession', 3600], night: ['nightSec', C.MIN_SESSION_SEC],
    morning: ['morningSec', C.MIN_SESSION_SEC], triathlon: ['triathlon', true], fullday: ['totalSec', 86400],
    steel: ['totalSec', 360000], legend: ['totalSec', 1800000], ultimate: ['totalSec', 3600000],
  };
  for (const badge of C.BADGES) {
    if (badge.id === 'comeback') continue;
    const [field, threshold] = cases[badge.id];
    const below = { [field]: typeof threshold === 'boolean' ? false : threshold - 1 };
    const at = { [field]: threshold };
    const existing = Object.fromEntries(C.BADGES.filter((b) => b.id !== badge.id).map((b) => [b.id, '2020-01-01']));
    assert.deepEqual(C.unlockBadges({ badges: existing, facts: below, today: '2026-12-24' }).added, [], `${badge.id} sous le seuil`);
    assert.deepEqual(C.unlockBadges({ badges: existing, facts: at, today: '2026-12-24' }).added, [badge.id], `${badge.id} au seuil`);
  }
});

test('comeback : trois jours au-dessus puis un jour fini sous objectif', () => {
  const base = { '2026-12-01': { sec: 1801 }, '2026-12-02': { sec: 1801 }, '2026-12-03': { sec: 1801 }, '2026-12-04': { sec: 1800 } };
  assert.equal(C.badgeFacts({ days: base, ledger: {}, sess: {}, today: '2026-12-05', goalMin: 30 }).comeback, true);
  assert.equal(C.badgeFacts({ days: { ...base, '2026-12-02': { sec: 0 }, '2026-12-03': { sec: 1801 } }, ledger: {}, sess: {}, today: '2026-12-05', goalMin: 30 }).comeback, false);
  const { '2026-12-04': _, ...empty } = base; // jour du retour sans aucune vidéo, donc absent
  assert.equal(C.badgeFacts({ days: empty, ledger: {}, sess: {}, today: '2026-12-05', goalMin: 30 }).comeback, true);
  assert.equal(C.badgeFacts({ days: { ...base, '2026-12-04': { sec: 0 } }, ledger: {}, sess: {}, today: '2026-12-04', goalMin: 30 }).comeback, false);
  assert.equal(C.badgeFacts({ days: { ...base, '2026-12-01': { sec: 1600, goal: 40 } }, ledger: {}, sess: {}, today: '2026-12-05', goalMin: 30 }).comeback, false);
});

test('hourField : bornes locales', () => {
  assert.equal(C.hourField(new Date(2026, 11, 24, 1, 0)), 'nightSec');
  assert.equal(C.hourField(new Date(2026, 11, 24, 3, 59)), 'nightSec');
  assert.equal(C.hourField(new Date(2026, 11, 24, 4, 0)), 'morningSec');
  assert.equal(C.hourField(new Date(2026, 11, 24, 7, 59)), 'morningSec');
  assert.equal(C.hourField(new Date(2026, 11, 24, 8, 0)), null);
});

test('settleSession : longest et fullBudgets', () => {
  const r = settle({ sec: 300, budgetNoticed: true });
  assert.equal(r.days['2026-12-12'].fullBudgets, 1);
  assert.equal(r.days['2026-12-12'].longest, 300);
  const full = (patch) => settle(patch).days['2026-12-12'].fullBudgets || 0;
  assert.equal(full({ sec: 301, budgetNoticed: false }), 1); // parti pendant la dernière vidéo
  assert.equal(full({ sec: 299, budgetNoticed: false }), 0);
  assert.equal(full({ sec: 500, budgetNoticed: true, extensions: 1 }), 0);
  assert.equal(full({ sec: 700, budgetNoticed: true }), 0); // non contrôlée
  const next = C.settleSession({ sess: { ...sessBase, sec: 120, budgetNoticed: false }, ledger: {}, days: { '2026-12-12': { longest: 500 } }, endDay: '2026-12-12', goalMin: 30 });
  assert.equal(next.days['2026-12-12'].longest, 500);
  assert.equal(next.days['2026-12-12'].fullBudgets || 0, 0);
});

test('watchedStep : temps réel écoulé, jamais deux fois, jamais la veille du PC', () => {
  const now = 1_000_000;
  assert.equal(C.watchedStep(now - 1300, now, 0), 1300);
  assert.equal(C.watchedStep(0, now, 0), 1000); // premier battement
  assert.equal(C.watchedStep(now - 8 * 3600e3, now, 0), 1000); // réveil
  assert.equal(C.watchedStep(now - 1000, now, now - 300), 300); // un autre onglet a compté le reste
  assert.equal(C.watchedStep(now - 1000, now, now), 0);
  assert.equal(C.watchedStep(now - 1000, now, now + 3600e3), 1000); // horloge reculée
});
