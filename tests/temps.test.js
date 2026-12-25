/* Temps compté comparé au temps réellement regardé, scénario par scénario (horloge simulée). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { world } = require('./faux-navigateur.js');

const YT = 'https://www.youtube.com/shorts/a';
const TT = 'https://www.tiktok.com/foryou';
const noon = () => new Date(2026, 11, 10, 12, 0, 0);

const results = [];
function scenario(name, fn, tolerance = 2) {
  test(name, () => {
    const { real, counted } = fn();
    results.push({ scenario: name, reel: real, compte: counted, ecart: counted - real });
    assert.ok(Math.abs(counted - real) <= tolerance, `réel ${real} s, compté ${counted} s`);
  });
}
test.after(() => {
  if (!process.env.PS_MESURE) return;
  console.table(results);
  console.log('écart absolu total (s) :', results.reduce((n, r) => n + Math.abs(r.ecart), 0));
});

function one(fn) {
  return () => {
    const w = world(noon());
    const tab = w.open(YT);
    const real = fn(w, tab);
    return { real, counted: w.counted() };
  };
}

scenario('10 min de lecture régulière', one((w) => { w.run(600); return 600; }));

scenario('page chargée : la minuterie bat toutes les 1,3 s', one((w) => { w.run(600, 1300); return 600; }));

scenario('onglet caché 10 min au milieu', one((w, tab) => {
  w.run(60);
  tab.hide();
  w.run(600);
  tab.show();
  w.run(60);
  return 120;
}));

scenario('onglet caché, minuterie ralentie à une par minute', one((w, tab) => {
  w.run(60);
  tab.hide();
  w.run(600, 60e3);
  tab.show();
  w.run(60);
  return 120;
}));

scenario('vidéo en pause 5 min', one((w, tab) => {
  w.run(60);
  tab.videos[0].pause();
  w.run(300);
  tab.videos[0].play();
  w.run(60);
  return 120;
}));

scenario('changement de vidéo sans changement de page', one((w, tab) => {
  for (let i = 0; i < 20; i++) {
    tab.videos[0].currentSrc = `blob:${i}`;
    tab.videos[0].currentTime = 0;
    w.run(30);
  }
  return 600;
}));

scenario('PC en veille 8 h au milieu', one((w) => {
  w.run(60);
  w.now += 8 * 3600e3;
  w.run(60);
  return 120;
}));

scenario('deux fenêtres qui jouent côte à côte', () => {
  const w = world(noon());
  w.open(YT);
  w.open(TT);
  w.run(600);
  return { real: 600, counted: w.counted() };
});

scenario('deux onglets, un seul visible à la fois', () => {
  const w = world(noon());
  const a = w.open(YT);
  const b = w.open(TT);
  b.hide();
  w.run(300);
  a.hide();
  b.show();
  w.run(300);
  return { real: 600, counted: w.counted() };
});

/* Frontière de la journée : ce qui est regardé avant 4 h reste à la veille. Écart mesuré sur la veille. */
scenario('passage de 4 h pendant la lecture', () => {
  const w = world(new Date(2026, 11, 10, 3, 59, 57));
  w.open(YT);
  w.run(60);
  w.counted();
  return { real: 3, counted: (w.get('days')['2026-12-09'] || { sec: 0 }).sec };
}, 1);

scenario('veille du PC à 3 h, réveil après 4 h', () => {
  const w = world(new Date(2026, 11, 10, 3, 0, 0));
  w.open(YT);
  w.run(64);
  w.now += 6 * 3600e3;
  w.run(60);
  w.counted();
  return { real: 64, counted: (w.get('days')['2026-12-09'] || { sec: 0 }).sec };
}, 1);

test('les jours déjà enregistrés ne changent pas', () => {
  const old = { sec: 900, byPlatform: { tiktok: 900 }, videos: 9 };
  const w = world(noon(), { days: { '2026-12-01': old } });
  w.open(YT);
  w.run(30);
  w.counted();
  assert.deepEqual(w.get('days')['2026-12-01'], old);
});
