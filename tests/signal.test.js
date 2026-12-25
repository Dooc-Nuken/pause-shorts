/* Quand le script ne peut pas compter ou enregistrer, il le dit, sans rien perdre. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { world, fakeVideo } = require('./faux-navigateur.js');

const noon = () => new Date(2026, 11, 10, 12, 0, 0);
const TODAY = '2026-12-10';

function open(href, seed) {
  const w = world(noon(), seed);
  return { w, tab: w.open(href) };
}

test('Instagram : changer de Reel sans changer d’adresse compte une nouvelle vidéo', () => {
  const { w, tab } = open('https://www.instagram.com/reels/');
  tab.videos = [fakeVideo('blob:a'), fakeVideo('blob:b'), fakeVideo('blob:c')];
  tab.videos[1].paused = tab.videos[2].paused = true;
  for (let i = 0; i < 3; i++) {
    tab.videos.forEach((v, j) => { v.paused = i !== j; });
    w.run(10);
  }
  assert.equal(w.get('days')[TODAY].videos, 3);
});

for (const url of ['https://www.youtube.com/shorts/a', 'https://www.instagram.com/reels/', 'https://www.tiktok.com/foryou']) {
  test(`aucune vidéo trouvée sur ${url} : le badge le dit au lieu de compter zéro en silence`, () => {
    const { w, tab } = open(url);
    tab.videos = [];
    w.run(10);
    assert.doesNotMatch(tab.badge(), /non compté/); // le temps de charger
    w.run(20);
    assert.match(tab.badge(), /aucune vidéo trouvée : temps non compté/);
    tab.videos = [fakeVideo()];
    w.run(2);
    assert.doesNotMatch(tab.badge(), /non compté/);
  });
}

test('vidéo en pause, ou page TikTok sans lecteur : pas d’alerte', () => {
  const paused = open('https://www.youtube.com/shorts/a');
  paused.tab.videos[0].paused = true;
  paused.w.run(60);
  assert.doesNotMatch(paused.tab.badge(), /non compté/);
  const profile = open('https://www.tiktok.com/@quelquun');
  profile.tab.videos = [];
  profile.w.run(60);
  assert.doesNotMatch(profile.tab.badge(), /non compté/);
});

test('stockage plein : le badge le dit, et le temps en attente est écrit ensuite, une seule fois', () => {
  const { w, tab } = open('https://www.youtube.com/shorts/a');
  w.run(10);
  w.failWrites = true;
  w.run(30);
  assert.match(tab.badge(), /enregistrement impossible/);
  w.failWrites = false;
  w.run(10);
  assert.doesNotMatch(tab.badge(), /enregistrement impossible/);
  assert.equal(w.counted(), 50);
  assert.equal(w.get('session').sec, 50);
});

for (const [name, bad] of [
  ['illisibles', 'n’importe quoi'],
  ['avec un temps qui n’est pas un nombre', { '2026-12-01': { sec: 'abc', videos: 4 }, '2026-12-02': { sec: 120 } }],
]) {
  test(`jours ${name} : une copie est gardée, le comptage reprend`, () => {
    const { w, tab } = open('https://www.youtube.com/shorts/a', { days: bad });
    w.run(10);
    assert.match(tab.badge(), /données abîmées : copie gardée/);
    assert.doesNotMatch(tab.badge(), /NaN|abc/);
    assert.deepEqual(w.get('daysAbimes'), [bad]);
    w.counted();
    assert.equal(w.get('days')[TODAY].sec, 10);
    if (typeof bad === 'object') {
      assert.equal(w.get('days')['2026-12-02'].sec, 120);
      assert.equal(w.get('days')['2026-12-01'].videos, 4);
    }
  });
}

test('grille d’un son Instagram (/reels/audio/) : pas d’alerte', () => {
  const { w, tab } = open('https://www.instagram.com/reels/audio/123456/');
  tab.videos = [];
  w.run(60);
  assert.doesNotMatch(tab.badge(), /non compté/);
});

test('deux onglets : l’alerte d’enregistrement disparaît quand un autre onglet enregistre', () => {
  const { w, tab: a } = open('https://www.youtube.com/shorts/a');
  const b = w.open('https://www.tiktok.com/foryou');
  b.videos[0].paused = true;
  w.run(10);
  w.failWrites = true;
  w.run(30);
  assert.match(a.badge(), /enregistrement impossible/);
  w.failWrites = false;
  a.videos[0].paused = true;
  b.videos[0].paused = false;
  w.run(15);
  assert.doesNotMatch(a.badge(), /enregistrement impossible/);
  assert.doesNotMatch(b.badge(), /enregistrement impossible/);
});

test('jours abîmés par un autre onglet après le chargement : repérés et mis de côté', () => {
  const { w, tab } = open('https://www.youtube.com/shorts/a');
  w.run(10);
  w.write('days', 'abîmé');
  w.run(10);
  assert.match(tab.badge(), /données abîmées : copie gardée/);
  assert.deepEqual(w.get('daysAbimes'), ['abîmé']);
});
