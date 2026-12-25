const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../pause-shorts.user.js');
const { world } = require('./faux-navigateur.js');

const HOUR = 3600e3;
const NOON = new Date(2026, 11, 25, 12);
const TODAY = '2026-12-25';
const control = (best) => ({ acc: 0, from: NOON.getTime() - 5 * HOUR, lastDay: TODAY, paid: 0, best });

function panel(seed) {
  const w = world(NOON, seed);
  const tab = w.open('https://www.youtube.com/shorts/abc');
  tab.videos = [];
  w.run(2);
  tab.menu();
  return { w, tab };
}

test('nouveau record : le compagnon choisi le fête, une seule fois', () => {
  const { tab } = panel({ settings: { companion: 'glitch' }, control: control(2) });
  assert.match(tab.card(), /Glitch fait la fête : nouveau record, « Scroll \? Connais pas »/);
  tab.click('✕');
  tab.menu();
  assert.doesNotMatch(tab.card(), /nouveau record/);
});

test('grade déjà atteint puis atteint de nouveau : pas de fête', () => {
  for (const best of [3, 8]) {
    const { w, tab } = panel({ control: control(best) });
    assert.equal(w.get('control').paid, 3);
    assert.doesNotMatch(tab.card(), /fait la fête|Ton record reste/);
  }
});

test('session non contrôlée finie : le record enregistré est rappelé, sans reproche', () => {
  const end = NOON.getTime() - 11 * 60e3;
  const session = { start: end - 60e3, day: TODAY, sec: 60, budget: 0, extensions: 0, unlimited: false, prompted: false, settled: false };
  const { tab } = panel({ control: control(8), session, lastSeen: end });
  assert.match(tab.card(), /Ton record reste : Lune de miel avec le réel\. Le compteur repart, c'est tout\./);
  assert.doesNotMatch(tab.card(), /fait la fête/);
  tab.click('✕');
  tab.menu();
  assert.doesNotMatch(tab.card(), /Ton record reste/);
});

test('session contrôlée finie, ou aucun record : pas de message', () => {
  const end = NOON.getTime() - 11 * 60e3;
  const session = { start: end - 60e3, day: TODAY, sec: 60, budget: 5, extensions: 0, unlimited: false, prompted: false, settled: false };
  assert.doesNotMatch(panel({ control: control(8), session, lastSeen: end }).tab.card(), /Ton record reste/);
  const none = { acc: 0, from: end, lastDay: TODAY, paid: 0, best: 0 };
  assert.doesNotMatch(panel({ control: none, session: { ...session, budget: 0 }, lastSeen: end }).tab.card(), /Ton record reste/);
});

test('compagnon : Moni par défaut, valeur inconnue écartée', () => {
  assert.equal(C.sanitizeSettings({}).companion, 'moni');
  assert.equal(C.sanitizeSettings({ companion: 'glitch' }).companion, 'glitch');
  for (const bad of ['toString', 'x', '']) assert.equal(C.sanitizeSettings({ companion: bad }).companion, 'moni', bad);
});

test('record plus haut que la reprise en attente : le record seul', () => {
  const { tab } = panel({ control: control(8), record: 8, resume: 3 });
  assert.match(tab.card(), /nouveau record, « Lune de miel avec le réel »/);
  assert.doesNotMatch(tab.card(), /Ton record reste/);
});

test('les messages de grade restent d’un onglet à l’autre, jusqu’à la fermeture du panneau', () => {
  const { tab } = panel({ control: control(8), record: 8, resume: 8 });
  for (const label of ['Points', 'Badges', 'Réglages', 'Stats']) {
    tab.click(label);
    assert.match(tab.card(), /nouveau record/, label);
    assert.match(tab.card(), /Ton record reste/, label);
  }
  tab.click('✕');
  tab.menu();
  assert.doesNotMatch(tab.card(), /nouveau record|Ton record reste/);
});
