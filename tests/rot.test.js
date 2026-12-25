const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../pause-shorts.user.js');
const { world } = require('./faux-navigateur.js');

const YT = 'https://www.youtube.com/shorts/abc';
const rp = (sec, goal) => C.rotOfDay({ sec }, goal);

test('RP : part de la journée de 16 h, dans l’objectif', () => {
  assert.equal(Math.round(rp(1800, 30)), 1);
  assert.equal(rp(7200, 120), 15);
  assert.equal(rp(8 * 3600, 480), 240);
  assert.equal(rp(16 * 3600, 960), 960);
});

test('RP : 2 par minute au-delà de l’objectif', () => {
  assert.equal(rp(2400, 30), 30 * 30 / 960 + 20);
});

test('RP : une minute au-delà du budget et de l’objectif n’est comptée qu’une fois', () => {
  const sess = (patch) => ({ day: 'd', sec: 0, budget: 5, extensions: 0, settled: false, ...patch });
  const day = (sec) => ({ sec, rpGoal: 30, over: 0 });
  const over = (d, added, goal, s) => (C.countOver(d, added, goal, s), d.over);
  assert.equal(over(day(100), 5, 30, sess({ sec: 95 })), 0);
  assert.equal(over(day(303), 5, 30, sess({ sec: 298 })), 0); // budget passé, rappel pas encore montré
  assert.equal(over(day(303), 5, 30, sess({ sec: 298, budgetNoticed: true })), 5);
  assert.equal(over(day(2000), 5, 30, sess({ sec: 1995, budgetNoticed: true })), 5); // les deux : 5 s, pas 10
  assert.equal(over(day(900), 5, 30, sess({ sec: 895, extensions: 1 })), 0); // « Encore 5 min » fait partie de l'annonce
  assert.equal(over(day(900), 5, 30, sess({ sec: 895, extensions: 1, budgetNoticed: true })), 5);
  assert.equal(over(day(900), 5, 30, sess({ sec: 895, extensions: 2 })), 5);
  assert.equal(over(day(900), 5, 30, sess({ sec: 895, unlimited: true })), 5);
  assert.equal(over(day(900), 5, 30, sess({ sec: 895, budget: 0, budgetNoticed: true })), 0); // sans budget : l'objectif seul
  assert.equal(over(day(900), 5, 30, sess({ sec: 895, settled: true, budgetNoticed: true })), 0);
});

test('RP : budget 2 min, « Encore 5 min » cliqué à 3:00, rien avant le rappel suivant', () => {
  const w = world(new Date(2026, 11, 25, 12), {
    settings: { entryScreen: false, dailyGoal: 600, breakEvery: 240 },
    lastSeen: new Date(2026, 11, 25, 12).getTime(),
    session: { start: 1, day: '2026-12-25', sec: 0, budget: 2, budgetMin: 2, budgetFrom: 0, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 0 },
  });
  const tab = w.open(YT);
  const over = () => (w.get('days')['2026-12-25'].over || 0);
  const nextVideo = () => { tab.go('/shorts/' + w.now); w.run(1); };
  w.run(180); // budget passé à 2:00, la vidéo en cours va jusqu'à 3:00
  assert.equal(over(), 0);
  nextVideo();
  assert.match(tab.card(), /Tes 2 minutes sont passées/);
  assert.equal(over(), 0);
  tab.click('Encore 5 min');
  tab.videos[0].paused = false;
  w.run(330); // 8:30 et plus : au-delà des 5 minutes, le rappel attend la fin de la vidéo
  assert.equal(over(), 0);
  nextVideo();
  assert.match(tab.card(), /Tes 5 minutes sont passées/);
  assert.equal(over(), 0);
  tab.click('Continuer sans limite');
  tab.videos[0].paused = false;
  w.run(60);
  w.counted();
  assert.ok(over() >= 55 && over() <= 61, String(over()));
});

test('RP : un jour entamé avant la mise à jour garde son dépassement d’objectif', () => {
  const day = { sec: 2405 };
  C.countOver(day, 5, 30, null);
  assert.deepEqual(day, { sec: 2405, over: 605, rpGoal: 30 });
});

test('barre : semaine de 7 jours et depuis l’installation, BP ÷ (BP + RP)', () => {
  const both = C.intelRot(
    { '2026-12-01': { stop: 100 }, '2026-12-19': { stop: 30 }, '2026-12-25': { stop: 40 } },
    { '2026-12-01': 100, '2026-12-18': 50, '2026-12-19': 10, '2026-12-25': 20 },
    '2026-12-25');
  assert.deepEqual(both, { week: { bp: 70, rp: 30 }, all: { bp: 170, rp: 180 } });
  assert.deepEqual(C.shares(both.week), { intel: 70, rot: 30 });
  assert.equal(C.barText('Cette semaine', C.shares(both.week)), 'Cette semaine : 70 % intel, 30 % rot.');
  assert.equal(C.shares({ bp: 0, rp: 0 }), null);
});

test('panneau : les deux barres, avec la phrase exacte', () => {
  const w = world(new Date(2026, 11, 25, 12), {
    settings: { entryScreen: false, dailyGoal: 30 },
    bp: { '2026-12-01': { stop: 100 }, '2026-12-24': { stop: 70 } },
    // 15 min au-delà de l'objectif : 30 RP, plus ~1 RP pour les 30 premières
    days: { '2026-12-24': { sec: 1800 + 870, goal: 30 } },
    bpDay: '2026-12-24',
  });
  const tab = w.open(YT);
  tab.videos = [];
  w.run(2);
  tab.menu();
  tab.click('Points');
  assert.match(tab.card(), /170 BP · 30 RP/);
  assert.match(tab.card(), /Cette semaine : 70 % intel, 30 % rot\./);
  assert.match(tab.card(), /Depuis l'installation : 85 % intel, 15 % rot\./);
});

test('RP : regarder au-delà de l’objectif est noté sur le jour, les anciens jours ne bougent pas', () => {
  const old = { sec: 900, videos: 9 };
  const w = world(new Date(2026, 11, 25, 12), {
    settings: { entryScreen: false, dailyGoal: 1 }, days: { '2026-12-01': old },
  });
  w.open(YT);
  w.run(120);
  w.counted();
  const day = w.get('days')['2026-12-25'];
  assert.equal(day.rpGoal, 1);
  assert.equal(day.over, day.sec - 60);
  assert.deepEqual(w.get('days')['2026-12-01'], old);
  assert.equal(w.get('rpGoal0'), 1);
});

const ledger = { '2026-12-20': { stop: 50 } };
const rot = { '2026-12-20': 40, '2026-12-25': 10 };
const erase = (patch) => C.eraseRot({ ledger, rot, rebuy: null, amount: 15, rate: 1, ...patch });

test('effacer : le solde de BP et les RP baissent d’autant, le total gagné reste', () => {
  const rebuy = erase({});
  assert.deepEqual(rebuy, { spent: 15, erased: { '2026-12-25': 10, '2026-12-20': 5 } }); // les plus récents d'abord
  assert.equal(C.bpBalance(ledger, rebuy), 35);
  assert.equal(C.totalPoints(ledger), 50);
  assert.deepEqual(C.intelRot(ledger, C.rotLeft(rot, rebuy.erased), '2026-12-25').all, { bp: 50, rp: 35 });
  assert.deepEqual(erase({ rebuy, amount: 5 }), { spent: 20, erased: { '2026-12-25': 10, '2026-12-20': 10 } });
});

test('effacer : solde insuffisant, trop de RP ou quantité invalide, rien ne change', () => {
  assert.equal(erase({ amount: 51 }), null); // plus que les RP
  assert.equal(erase({ amount: 26, rate: 2 }), null); // 52 BP pour un solde de 50
  assert.equal(erase({ rebuy: { spent: 40, erased: {} } }), null);
  for (const amount of [0, -5, 2.5, NaN]) assert.equal(erase({ amount }), null, String(amount));
  assert.equal(erase({ amount: 25, rate: 2 }).spent, 50);
});

test('effacer : tout ce qui est affiché peut l’être, et le taux reste borné', () => {
  const part = { '2026-12-20': 0.6 };
  assert.deepEqual(C.intelRot(ledger, C.rotLeft(part, erase({ rot: part, amount: 1 }).erased), '2026-12-25').all.rp, 0);
  assert.equal(C.sanitizeSettings({ rpRate: 0 }).rpRate, 1);
  assert.equal(C.sanitizeSettings({}).rpRate, 1);
});

test('effacer : les RotBadges comptent les heures regardées, pas les RP', () => {
  const days = { '2026-12-20': { sec: 36000 } };
  const facts = C.badgeFacts({ days, ledger, sess: {}, today: '2026-12-25', goalMin: 30 });
  assert.equal(facts.totalSec, 36000);
  assert.equal(facts.bp, 50);
});
