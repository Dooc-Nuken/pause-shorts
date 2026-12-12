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
