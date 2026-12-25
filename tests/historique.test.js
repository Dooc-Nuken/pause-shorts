const test = require('node:test');
const assert = require('node:assert/strict');
const { world } = require('./faux-navigateur.js');
const { history, TODAY } = require('./historique.js');

const YT = 'https://www.youtube.com/shorts/abc';
const open = () => {
  const seed = history();
  const w = world(new Date(2026, 11, 25, 12), seed);
  return { seed, w, tab: w.open(YT) };
};

test('2 ans d’historique : jours, points, badges et grades sont relus sans changement', () => {
  const { seed, w, tab } = open();
  w.run(120);
  tab.menu();
  tab.click('Points');
  tab.click('Badges');
  tab.click('Stats');
  w.counted();
  assert.equal(w.get('rebuy'), undefined); // rien n'est dépensé sans un geste

  const days = w.get('days');
  delete days[TODAY];
  assert.deepEqual(days, seed.days);
  for (const [day, gains] of Object.entries(seed.bp)) assert.deepEqual(w.get('bp')[day], gains, day);
  for (const [id, day] of Object.entries(seed.badges)) assert.equal(w.get('badges')[id], day, id);
  const control = w.get('control');
  assert.equal(control.best, seed.control.best);
  assert.ok(control.paid >= seed.control.paid);
  assert.equal(control.from, seed.control.from);
});

test('2 ans d’historique : un battement d’horloge coûte moins de 2 ms en médiane', (t) => {
  const { w, tab } = open();
  const times = [];
  const tick = tab.ticks;
  tab.ticks = () => {
    const start = process.hrtime.bigint();
    tick();
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  };
  w.run(600);
  times.sort((a, b) => a - b);
  const at = (q) => times[Math.floor(q * (times.length - 1))];
  t.diagnostic(`médiane ${at(0.5).toFixed(2)} ms, 95e centile ${at(0.95).toFixed(2)} ms`);
  assert.ok(at(0.5) < 2, `médiane ${at(0.5)} ms`);
});
