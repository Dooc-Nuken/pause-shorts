/* Deux ans d'usage d'une version déjà installée : ce que les tests de non-perte relisent. */
const C = require('../pause-shorts.user.js');

const TODAY = '2026-12-25';

function history() {
  const days = {};
  const bp = {};
  for (let i = 730; i > 0; i--) {
    const day = C.shiftDay(TODAY, -i);
    days[day] = {
      sec: 600 + ((i * 137) % 3000), byPlatform: { youtube: 300, tiktok: 200, instagram: 100 }, videos: 40,
      opens: 3, continues: 1, stops: 1, sessions: 2, controlled: 1, goal: 30, longest: 500, nightSec: 0, morningSec: 10,
    };
    bp[day] = { budget: 50, stop: 20, spontaneous: 20 };
  }
  return {
    days,
    bp,
    bpDay: C.shiftDay(TODAY, -1),
    badges: { brake: '2025-01-02', tourist: '2025-01-01', comeback: '2025-03-01' },
    control: { acc: 40 * 86400e3, from: new Date(2026, 11, 24, 12).getTime(), lastDay: C.shiftDay(TODAY, -1), paid: 13, best: 20 },
  };
}

module.exports = { history, TODAY };
