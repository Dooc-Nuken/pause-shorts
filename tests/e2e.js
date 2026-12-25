/*
 * Test de bout en bout dans un vrai navigateur (Chromium ou Edge), hors `node --test`.
 * Une fausse page https://www.youtube.com/shorts/... (interceptée, rien ne sort) joue une vidéo
 * générée par un canvas ; le script y est injecté avec un faux stockage GM_*.
 *
 *   PLAYWRIGHT_CORE=<chemin de playwright-core> node tests/e2e.js [dossier-captures]
 *   Variables : PS_CHANNEL=msedge (défaut) ou PS_EXECUTABLE=<chemin du navigateur>
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'pause-shorts.user.js'), 'utf8');
const SHOTS = process.argv[2] || null;

const FAKE = `<!doctype html><html><head><meta charset="utf-8"><title>faux shorts</title></head><body style="margin:0;background:#000">
<video id="v" muted autoplay playsinline style="width:400px;height:700px;display:block;margin:auto"></video>
<button id="next" style="position:fixed;right:10px;top:10px">vidéo suivante</button>
<script>
  const c = document.createElement('canvas'); c.width = 200; c.height = 350;
  const g = c.getContext('2d'); let t = 0;
  setInterval(() => { g.fillStyle = 'hsl(' + (t++ * 7 % 360) + ',70%,50%)'; g.fillRect(0, 0, 200, 350); }, 50);
  const v = document.getElementById('v'); v.srcObject = c.captureStream(20); v.play();
  let n = Number(location.pathname.split('test')[1]) || 1;
  document.getElementById('next').onclick = () => history.pushState({}, '', '/shorts/test' + (++n));
</script></body></html>`;

function dayKey(date, startHour = 4) {
  const d = new Date(date.getTime() - startHour * 3600e3);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const results = [];
function check(name, ok, detail) {
  results.push([ok ? 'OK ' : 'KO ', name, ok ? '' : ` → ${JSON.stringify(detail)}`]);
}

async function newPage(browser, seed, screen) {
  const ctx = await browser.newContext(screen || { viewport: { width: 1000, height: 780 } });
  await ctx.route('https://www.youtube.com/shorts/**', (r) => r.fulfill({ contentType: 'text/html', body: FAKE }));
  await ctx.addInitScript({
    content: `
    if (${JSON.stringify(seed || null)} && !sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      for (const [k, v] of Object.entries(${JSON.stringify(seed || {})})) localStorage.setItem('gm:' + k, JSON.stringify(v));
    }
    window.GM_getValue = (k) => { const v = localStorage.getItem('gm:' + k); return v === null ? undefined : JSON.parse(v); };
    window.GM_setValue = (k, v) => localStorage.setItem('gm:' + k, JSON.stringify(v));
    window.GM_registerMenuCommand = () => {};
    window.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('script');
      s.textContent = ${JSON.stringify(SRC)};
      document.documentElement.appendChild(s);
    });`,
  });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto('https://www.youtube.com/shorts/test1');
  return page;
}

const ui = (page) => page.evaluate(() => {
  const r = document.querySelector('pause-shorts')?.shadowRoot;
  if (!r) return null;
  const card = r.querySelector('.layer:not(.hidden) .card');
  return {
    badge: r.querySelector('.badge')?.textContent || '',
    card: card ? card.innerText : null,
    paused: document.getElementById('v').paused,
    filter: getComputedStyle(document.documentElement).filter,
  };
});

/** Clic sur un bouton de la carte par son texte (dans le Shadow DOM). */
async function clickText(page, text) {
  const loc = page.locator('pause-shorts').locator('button, .chip', { hasText: text }).first();
  await loc.click();
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

(async () => {
  const opts = { headless: true };
  if (process.env.PS_EXECUTABLE) opts.executablePath = process.env.PS_EXECUTABLE;
  else opts.channel = process.env.PS_CHANNEL || 'msedge';
  const browser = await chromium.launch(opts);
  const today = dayKey(new Date());
  const recent = Date.now(); // pas de nouvelle ouverture : pas d'écran d'entrée

  // 1. Écran d'entrée à la première vidéo, puis intention dans le badge.
  {
    const page = await newPage(browser, { settings: { entryBreath: 1 } });
    await page.waitForTimeout(2500);
    let u = await ui(page);
    check("écran d'entrée affiché", u && /Un instant avant de commencer/.test(u.card || ''), u);
    check("vidéo en pause sous l'écran d'entrée", u && u.paused, u);
    await page.waitForTimeout(800);
    await shot(page, '1-entree');
    await clickText(page, 'Faire une pause');
    await clickText(page, '5 min');
    await clickText(page, 'Continuer');
    await page.waitForTimeout(1500);
    u = await ui(page);
    check('intention visible dans le badge', /pour : Faire une pause/.test(u.badge), u);
    check('vidéo relancée', !u.paused, u);
    check('aucune erreur JS (entrée)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 2. Point d'arrêt à la vidéo suivante, jamais au milieu.
  {
    const page = await newPage(browser, { lastSeen: recent, break: { day: today, nextAt: 1, count: 0 } });
    await page.waitForTimeout(3000);
    let u = await ui(page);
    check("pas d'arrêt au milieu de la vidéo", u.card === null, u);
    await page.click('#next');
    await page.waitForTimeout(1500);
    u = await ui(page);
    check("point d'arrêt à la vidéo suivante", /Point d'arrêt/.test(u.card || ''), u);
    check("citation ou question présente", /\?|—/.test(u.card || ''), u);
    check("vidéo en pause pendant l'arrêt", u.paused, u);
    await shot(page, '2-point-arret');
    await clickText(page, 'Continuer');
    await page.waitForTimeout(800);
    u = await ui(page);
    check('Continuer relance la vidéo', u.card === null && !u.paused, u);
    check('aucune erreur JS (arrêt)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 3. Objectif dépassé : message, Continuer grisé le temps de lire.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      settings: { dailyGoal: 30, readDelay: 3 },
      days: { [today]: { sec: 2400, byPlatform: { youtube: 2400 }, videos: 40, opens: 2, continues: 3 } },
      break: { day: today, nextAt: 1, count: 4 },
    });
    await page.waitForTimeout(2000);
    await page.click('#next');
    await page.waitForTimeout(1200);
    const u = await ui(page);
    check('avertissement objectif', /objectif 30 min/.test(u.card || ''), u);
    const disabled = await page.locator('pause-shorts').locator('button', { hasText: /^Continuer \(/ }).first().isDisabled();
    check('Continuer grisé pendant la lecture', disabled, null);
    check('noir et blanc proposé après 3 « continuer »', /Continuer en noir et blanc/.test(u.card || ''), u);
    await shot(page, '3-depassement');
    await clickText(page, 'Continuer en noir et blanc');
    await page.waitForTimeout(1500);
    const g = await ui(page);
    check('filtre gris appliqué', /grayscale\(1\)/.test(g.filter), g);
    check('aucune erreur JS (dépassement)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 4. Blocage : appui long, écran calme, persiste au rechargement.
  {
    const page = await newPage(browser, { lastSeen: recent, break: { day: today, nextAt: 1, count: 0 } });
    await page.waitForTimeout(2000);
    await page.click('#next');
    await page.waitForTimeout(1200);
    await clickText(page, 'Bloquer…');
    await page.waitForTimeout(300);
    await page.locator('pause-shorts').locator('label', { hasText: '15 minutes' }).click();
    const hold = page.locator('pause-shorts').locator('button.hold');
    await hold.click({ delay: 500 }); // appui court : rien ne doit se passer
    let u = await ui(page);
    check('appui court ne bloque pas', /Bloquer les vidéos courtes/.test(u.card || ''), u);
    await shot(page, '4-choix-blocage');
    const box = await hold.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(3300);
    await page.mouse.up();
    await page.waitForTimeout(500);
    u = await ui(page);
    check('appui long 3 s bloque', /Tu as choisi une pause/.test(u.card || ''), u);
    await page.reload();
    await page.waitForTimeout(2500);
    u = await ui(page);
    check('blocage actif après rechargement', /Tu as choisi une pause/.test(u.card || '') && u.paused, u);
    await shot(page, '5-bloque');
    await clickText(page, 'Lever le blocage…');
    const lift = page.locator('pause-shorts').locator('button', { hasText: /^Lever le blocage \(/ });
    check('levée du blocage différée', await lift.isDisabled(), null);
    check('aucune erreur JS (blocage)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 5. Panneau : stats et réglages.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      days: {
        [dayKey(new Date(Date.now() - 2 * 86400e3))]: { sec: 900 },
        [dayKey(new Date(Date.now() - 86400e3))]: { sec: 1200, byPlatform: { tiktok: 1200 } },
        [today]: { sec: 600, byPlatform: { youtube: 600 }, videos: 12, opens: 1 },
      },
    });
    await page.waitForTimeout(2000);
    await page.locator('pause-shorts').locator('.badge').click();
    await page.waitForTimeout(300);
    let u = await ui(page);
    check('onglet Stats', /14 derniers jours/i.test(u.card || ''), u);
    check('stats sans texte parasite', !/null|undefined|\[object/.test(u.card || ''), u);
    check('série affichée', /Meilleure série : 2 jours/.test(u.card || ''), u);
    await shot(page, '6-stats');
    await clickText(page, 'Réglages');
    await page.waitForTimeout(300);
    const input = page.locator('pause-shorts').locator('input[type=number]').first();
    await input.fill('25');
    await input.press('Tab');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:settings') || '{}').breakEvery);
    check('réglage enregistré', saved === 25, saved);
    await shot(page, '7-reglages');
    check('aucune erreur JS (panneau)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 6. BrainPoints : total, historique et état vide.
  {
    const yesterday = dayKey(new Date(Date.now() - 86400e3));
    const twoDaysAgo = dayKey(new Date(Date.now() - 2 * 86400e3));
    const page = await newPage(browser, {
      lastSeen: recent,
      bp: { [twoDaysAgo]: { budget: 50, stop: 20 }, [yesterday]: { refused: 15, control: 100 } },
    });
    await page.waitForTimeout(1000);
    await page.locator('pause-shorts').locator('.badge').click();
    await clickText(page, 'Points');
    let u = await ui(page);
    check('onglet Points affiche le total', /185 BP/.test(u.card || ''), u);
    check('onglet Points affiche la section Grade', /^Grade$/im.test(u.card || '') && /Pas encore de grade/.test(u.card || ''), u);
    check('historique Points affiche les deux journées et détails',
      /Historique/i.test(u.card || '') && new RegExp(twoDaysAgo.split('-').reverse().join('\\/')).test(u.card || '') &&
      new RegExp(yesterday.split('-').reverse().join('\\/')).test(u.card || '') &&
      /Arrêt dans le budget/.test(u.card || '') && /J'arrête là/.test(u.card || '') && /Finalement non/.test(u.card || '') && /Journée en contrôle/.test(u.card || ''), u);
    check('historique Points sans valeurs parasites', !/null|undefined|\[object/.test(u.card || ''), u);
    await page.context().close();
  }
  {
    const page = await newPage(browser, { lastSeen: recent, bp: {} });
    await page.waitForTimeout(1000);
    await page.locator('pause-shorts').locator('.badge').click();
    await clickText(page, 'Points');
    const u = await ui(page);
    check('onglet Points sans points', /Pas encore de points/.test(u.card || ''), u);
    check('onglet Points vide sans valeurs parasites', !/null|undefined|\[object/.test(u.card || ''), u);
    await page.context().close();
  }

  // Badges : contenu acquis, conditions à venir et annonce vue une seule fois.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      badges: { brake: '2026-12-20' },
      badgesNew: ['brake', 'unknown-badge'],
    });
    await page.waitForTimeout(1000);
    await page.locator('pause-shorts').locator('.badge').click();
    let u = await ui(page);
    check('annonce panneau visible une première fois', /Nouveau badge : Pied sur le frein/.test(u.card || ''), u);
    await clickText(page, 'Badges');
    u = await ui(page);
    check('onglet Badges ne montre pas de grade', !/Meilleur grade|Temps en contrôle|Prochain palier/.test(u.card || ''), u);
    check('onglet Badges affiche le badge obtenu et sa date', /Pied sur le frein/.test(u.card || '') && /Ton premier/.test(u.card || '') && /Obtenu le 20\/12\/2026/.test(u.card || ''), u);
    check('onglet Badges affiche les conditions à venir', /Demi-tour/.test(u.card || '') && /1er « Finalement non »/.test(u.card || ''), u);
    await shot(page, '8-badges');
    check('Badges sans valeurs parasites', !/null|undefined|\[object/.test(u.card || ''), u);
    await clickText(page, 'Points');
    u = await ui(page);
    check('annonce vue une fois, absente ensuite', !/Nouveau badge/.test(u.card || ''), u);
    await page.locator('pause-shorts').locator('button.close').click();
    await page.locator('pause-shorts').locator('.badge').click();
    u = await ui(page);
    check('annonce absente à la réouverture', !/Nouveau badge/.test(u.card || ''), u);
    await page.context().close();
  }

  // Un déblocage pendant une vidéo reste discret et est annoncé au prochain point d’arrêt.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      settings: { entryScreen: false },
      // Badges d'horaire déjà gagnés : sinon le test dépend de l'heure à laquelle il tourne.
      badges: { night: '2026-01-01', morning: '2026-01-01' },
      days: { [today]: { sec: 3599, byPlatform: { youtube: 3599 }, videos: 1 } },
      break: { day: today, nextAt: 1, count: 0 },
    });
    await page.waitForTimeout(6500);
    let u = await ui(page);
    const waiting = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:badgesNew') || '[]'));
    check('badge débloqué pendant la vidéo, sans écran ni annonce', waiting.includes('tourist') && u.card === null && !/Nouveau badge/.test(u.badge), { u, waiting });
    await page.click('#next');
    await page.waitForTimeout(1000);
    u = await ui(page);
    check('point d’arrêt annonce le badge débloqué', /Point d'arrêt/.test(u.card || '') && /Nouveau badge : Touriste/.test(u.card || ''), u);
    check('aucune erreur JS (annonce de badge)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 7. BrainPoints : arrêts immédiats et évaluation après 10 minutes.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      settings: { entryScreen: false },
      session: { start: recent, day: today, sec: 60, budget: 5, budgetMin: 5, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
      break: { day: today, nextAt: 1, count: 0 },
    });
    await page.waitForTimeout(1200);
    await page.click('#next');
    await page.waitForTimeout(700);
    await clickText(page, "J'arrête là");
    const stop = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('point d’arrêt crédite 20 stop', stop[today]?.stop === 20, stop);
    await page.waitForTimeout(5500);
    const won = await page.evaluate(() => ['gm:badges', 'gm:badgesNew'].map((k) => JSON.parse(localStorage.getItem(k) || 'null')));
    check('« J’arrête là » débloque Pied sur le frein, à annoncer', won[0]?.brake === today && won[1]?.includes('brake'), won);
    check('aucune erreur JS (BrainPoints)', page.errors.length === 0, page.errors);
    await page.context().close();
  }
  {
    const page = await newPage(browser, {
      settings: { entryBreath: 0 },
    });
    await page.waitForTimeout(1500);
    await clickText(page, 'Finalement non');
    const refused = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('Finalement non crédite 15 refused', refused[today]?.refused === 15, refused);
    check('aucune erreur JS (BrainPoints)', page.errors.length === 0, page.errors);
    await page.context().close();
  }
  {
    const old = Date.now() - 11 * 60e3;
    const page = await newPage(browser, {
      lastSeen: old,
      settings: { entryScreen: false },
      session: { start: old - 120000, day: today, sec: 120, budget: 5, budgetMin: 5, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
    });
    await page.waitForTimeout(1500);
    let bp = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('session expirée crédite 50 budget et 20 spontané au chargement', bp[today]?.budget === 50 && bp[today]?.spontaneous === 20, bp);
    await page.reload();
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('session évaluée reste identique après rechargement', JSON.stringify(bp) === JSON.stringify(after), after);
    check('aucune erreur JS (BrainPoints)', page.errors.length === 0, page.errors);
    await page.context().close();
  }
  {
    const yesterday = dayKey(new Date(Date.now() - 86400e3));
    const dayBefore = dayKey(new Date(Date.now() - 2 * 86400e3));
    const page = await newPage(browser, {
      bpDay: dayBefore,
      days: { [yesterday]: { sec: 600, videos: 1, sessions: 1, controlled: 1, goal: 30 } },
      settings: { entryScreen: false },
    });
    await page.waitForTimeout(1200);
    const bp = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('bonus quotidien contrôlé crédité 100', bp[yesterday]?.control === 100, bp);
    await page.reload();
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('bonus quotidien identique après rechargement', JSON.stringify(bp) === JSON.stringify(after), after);
    check('aucune erreur JS (bonus quotidien)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // Session d'hier encore ouverte : hier attend.
  {
    const yesterday = dayKey(new Date(Date.now() - 86400e3));
    const dayBefore = dayKey(new Date(Date.now() - 2 * 86400e3));
    const page = await newPage(browser, {
      lastSeen: recent,
      bpDay: dayBefore,
      days: { [yesterday]: { sec: 600, videos: 1, sessions: 1, controlled: 1, goal: 30 } },
      session: { start: recent, day: yesterday, sec: 60, budget: 5, budgetMin: 5, budgetFrom: 0, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
    });
    await page.waitForTimeout(1500);
    const st = await page.evaluate(() => ['gm:bp', 'gm:bpDay'].map((k) => JSON.parse(localStorage.getItem(k))));
    check('session d’hier encore ouverte : hier attend', st[0] === null && st[1] === dayBefore, st);
    await page.context().close();
  }

  // 7. Fin de budget : « Continuer sans limite » relance la vidéo et ne repose plus la question.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      session: { start: recent, day: today, sec: 300, budget: 5, budgetMin: 5, budgetFrom: 0, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
    });
    await page.waitForTimeout(2500);
    await page.click('#next');
    await page.waitForTimeout(1500);
    let u = await ui(page);
    check('fin de budget annoncée', /Tes 5 minutes sont passées/.test(u.card || ''), u);
    await clickText(page, 'Continuer sans limite');
    await page.waitForTimeout(2500);
    await page.click('#next');
    await page.waitForTimeout(1500);
    u = await ui(page);
    const sess = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:session')));
    check('sans limite : plus de rappel', u.card === null && sess.unlimited === true && sess.prompted === true, { u, sess });
    check('aucune erreur JS (budget)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 8. Deux onglets : la rallonge prise dans l'autre onglet fait taire le rappel de celui-ci.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      session: { start: recent, day: today, sec: 300, budget: 5, budgetMin: 5, budgetFrom: 0, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
    });
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('gm:session'));
      localStorage.setItem('gm:session', JSON.stringify({ ...s, extensions: 1, budgetFrom: s.sec }));
    });
    await page.click('#next');
    await page.waitForTimeout(1500);
    const u = await ui(page);
    check('rallonge prise dans un autre onglet : pas de second rappel', u.card === null, u);
    check('aucune erreur JS (deux onglets)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 9. Un badge gagné est enregistré une seule fois et garde sa date après rechargement.
  {
    const page = await newPage(browser, { days: { [today]: { sec: 3600, byPlatform: {}, videos: 1, opens: 0, continues: 0, stops: 0, sessions: 0, controlled: 0 } } });
    await page.waitForTimeout(1200);
    const first = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:badges') || '{}'));
    check('badge Touriste enregistré à la date du jour', first.tourist === today, first);
    await page.reload();
    await page.waitForTimeout(1200);
    const second = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:badges') || '{}'));
    check('date du badge conservée après rechargement', second.tourist === today, second);
    check('aucune erreur JS (badges)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 10. Les paliers atteints sont payés une seule fois, et jamais pendant une session.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      control: { acc: 0, from: Date.now() - 5 * 3600e3, lastDay: today, paid: 0, best: 0 },
      session: { start: recent, day: today, sec: 60, budget: 5, extensions: 0, unlimited: false, prompted: false, settled: true },
    });
    await page.waitForTimeout(1200);
    const first = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('grades 1 h, 2 h et 4 h payés : 20 BP', first[today]?.grade === 20, first);
    await page.reload();
    await page.waitForTimeout(1200);
    const second = await page.evaluate(() => JSON.parse(localStorage.getItem('gm:bp') || '{}'));
    check('paiement des grades identique après rechargement', JSON.stringify(first) === JSON.stringify(second), second);
    check('aucune erreur JS (grades)', page.errors.length === 0, page.errors);
    await page.context().close();

    const running = await newPage(browser, {
      lastSeen: recent,
      control: { acc: 0, from: Date.now() - 5 * 3600e3, lastDay: today, paid: 0, best: 0 },
      session: { start: recent, day: today, sec: 60, budget: 5, budgetMin: 5, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
    });
    await running.waitForTimeout(1200);
    const paid = await running.evaluate(() => JSON.parse(localStorage.getItem('gm:control')).paid);
    check('session en cours : grades pas encore payés', paid === 0, paid);
    await running.context().close();

    // Session sans budget, finie il y a 11 min : les paliers d'avant sont payés, puis le compteur repart.
    const end = Date.now() - 11 * 60e3;
    const start = end - 60e3;
    const lost = await newPage(browser, {
      lastSeen: end,
      control: { acc: 0, from: start - 5 * 3600e3, lastDay: dayKey(new Date(start)), paid: 0, best: 0 },
      session: { start, day: dayKey(new Date(start)), sec: 60, budget: 0, budgetMin: 0, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 3 },
    });
    await lost.waitForTimeout(1200);
    const after = await lost.evaluate(() => ({ bp: JSON.parse(localStorage.getItem('gm:bp') || '{}'), control: JSON.parse(localStorage.getItem('gm:control')) }));
    const won = Object.values(after.bp).reduce((n, d) => n + (d.grade || 0), 0);
    check('session non contrôlée : paliers d\'avant payés', won === 20, after);
    check('session non contrôlée : compteur à zéro, meilleur grade gardé', after.control.from === end && after.control.paid === 0 && after.control.best === 3, after.control);
    await lost.context().close();
  }

  // 11. Le panneau sépare le grade actuel et le meilleur grade conservé.
  {
    const page = await newPage(browser, {
      lastSeen: recent,
      control: { acc: 0, from: Date.now() - 5 * 3600e3, lastDay: today, paid: 3, best: 8 },
      bp: { [today]: { grade: 20, stop: 3 } },
    });
    await page.waitForTimeout(1000);
    await page.locator('pause-shorts').locator('.badge').click();
    await clickText(page, 'Points');
    let u = await ui(page);
    check('grade actuel de 4 h et meilleur grade séparés', /Scroll \? Connais pas/.test(u.card || '') && /Meilleur grade : Lune de miel avec le réel/.test(u.card || ''), u);
    check('temps en contrôle et prochain palier affichés', /Temps en contrôle : 5 h/.test(u.card || '') && /Prochain palier : Enfant du contrôle, dans 3 h/.test(u.card || ''), u);
    check('grade Points sans valeurs parasites', !/null|undefined|NaN/.test(u.card || ''), u);
    await shot(page, '9-grade');
    await page.context().close();
  }
  {
    const old = Date.now() - 11 * 60e3;
    const page = await newPage(browser, {
      lastSeen: old,
      settings: { entryScreen: false },
      control: { acc: 0, from: Date.now() - 5 * 3600e3, lastDay: today, paid: 3, best: 8 },
      bp: { [today]: { grade: 20, stop: 3 } },
      session: { start: old - 10 * 60e3, day: today, sec: 600, budget: 1, budgetMin: 1, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
    });
    await page.waitForTimeout(1000);
    await page.locator('pause-shorts').locator('.badge').click();
    await clickText(page, 'Points');
    const u = await ui(page);
    const stored = await page.evaluate(() => ({
      control: JSON.parse(localStorage.getItem('gm:control')),
      bp: JSON.parse(localStorage.getItem('gm:bp')),
    }));
    check('session non contrôlée remet le grade actuel à zéro et conserve le meilleur grade', /Pas encore de grade/.test(u.card || '') && /Meilleur grade : Lune de miel avec le réel/.test(u.card || ''), { u, stored });
    check('remise à zéro sans modifier le total de BP', stored.bp[today]?.grade === 20 && stored.bp[today]?.stop === 3 && stored.control.paid === 0, stored);
    check('session finie sans valeurs parasites', !/null|undefined|NaN/.test(u.card || ''), u);
    await page.context().close();
  }

  // 12. Barre intel / rot, à 100 % et à 150 % de zoom (fenêtre plus petite, pixels plus gros).
  for (const [zoom, viewport] of [[1, { width: 1000, height: 780 }], [1.5, { width: 667, height: 520 }]]) {
    const yesterday = dayKey(new Date(Date.now() - 86400e3));
    const page = await newPage(browser, {
      lastSeen: recent,
      settings: { entryScreen: false, dailyGoal: 30 },
      bp: { [yesterday]: { stop: 70 } },
      days: { [yesterday]: { sec: 2670, goal: 30, videos: 1 } },
      bpDay: yesterday,
    }, { viewport, deviceScaleFactor: zoom });
    await page.waitForTimeout(1200);
    await page.locator('pause-shorts').locator('.badge').click();
    await clickText(page, 'Points');
    const u = await ui(page);
    check(`barre intel / rot à ${zoom * 100} %`, /70 BP · 30 RP/.test(u.card || '') && /Cette semaine : 70 % intel, 30 % rot\./.test(u.card || ''), u);
    const fit = await page.locator('pause-shorts').locator('.card').evaluate((card) => ({
      wide: card.scrollWidth > card.clientWidth,
      bars: [...card.querySelectorAll('.bar')].map((b) => [...b.children].map((c) => Math.round((100 * c.offsetWidth) / b.offsetWidth))),
    }));
    check(`carte sans débordement à ${zoom * 100} %`, !fit.wide && fit.bars.length === 2 && Math.abs(fit.bars[0][0] - 70) <= 1, fit);
    await shot(page, `10-barre-${zoom * 100}`);
    await page.context().close();
  }

  // 13. Effacer du rot : rien sans geste, puis appui long au clavier, à 100 % et 150 %.
  for (const [zoom, viewport] of [[1, { width: 1000, height: 780 }], [1.5, { width: 667, height: 520 }]]) {
    const yesterday = dayKey(new Date(Date.now() - 86400e3));
    const page = await newPage(browser, {
      lastSeen: recent,
      settings: { entryScreen: false, dailyGoal: 30 },
      bp: { [yesterday]: { stop: 70 } },
      days: { [yesterday]: { sec: 2670, goal: 30, videos: 1 } },
      bpDay: yesterday,
    }, { viewport, deviceScaleFactor: zoom });
    await page.waitForTimeout(1200);
    await page.locator('pause-shorts').locator('.badge').click();
    await clickText(page, 'Points');
    const open = page.locator('pause-shorts').locator('.erase summary');
    await open.focus();
    await page.keyboard.press('Enter');
    await page.locator('pause-shorts').locator('.erase input').fill('10');
    const hold = page.locator('pause-shorts').locator('.erase button.hold');
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('gm:rebuy') || 'null'));
    await hold.evaluate((b) => {
      b.click();
      b.dispatchEvent(new PointerEvent('pointerdown'));
      b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    });
    await page.waitForTimeout(3300);
    check(`aucun effacement sans geste (${zoom * 100} %)`, (await saved()) === null, await saved());
    await hold.scrollIntoViewIfNeeded();
    await shot(page, `11-effacer-${zoom * 100}`);
    await hold.focus();
    await page.keyboard.down('Enter');
    await page.waitForTimeout(3300);
    await page.keyboard.up('Enter');
    await page.waitForTimeout(300);
    const u = await ui(page);
    const rebuy = await saved();
    check(`appui long au clavier : 10 RP contre 10 BP (${zoom * 100} %)`, rebuy?.spent === 10 && /70 BP · 20 RP/.test(u.card || ''), { u, rebuy });
    const after = await page.locator('pause-shorts').evaluate((host) => {
      const r = host.shadowRoot;
      return { open: r.querySelector('.erase').open, said: r.querySelector('.erase [role=status]').textContent, focus: r.activeElement && r.activeElement.className };
    });
    check(`effacement confirmé, section ouverte, focus sur le bouton (${zoom * 100} %)`,
      after.open && after.said === '10 RP effacés, il te reste 60 BP à dépenser.' && after.focus === 'hold', after);
    await shot(page, `11-efface-${zoom * 100}`);
    // Tout effacer, touche encore tenue après les 3 secondes : la confirmation reste visible.
    await page.locator('pause-shorts').locator('.erase input').fill('20');
    await hold.focus();
    await page.keyboard.down('Enter');
    await page.waitForTimeout(3300);
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await page.waitForTimeout(200);
    const all = await page.locator('pause-shorts').evaluate((host) => {
      const box = host.shadowRoot.querySelector('.erase');
      return { open: box.open, said: box.querySelector('[role=status]').textContent };
    });
    check(`tout effacé, touche encore tenue : confirmation visible (${zoom * 100} %)`,
      all.open && all.said === '20 RP effacés, il te reste 40 BP à dépenser.', all);
    await page.keyboard.press('Escape');
    const closed = await ui(page);
    check(`Échap ferme encore le panneau (${zoom * 100} %)`, closed.card === null, closed);
    check('aucune erreur JS (effacement)', page.errors.length === 0, page.errors);
    await page.context().close();
  }

  // 14. Record fêté et message de reprise à l'écran d'entrée, à 100 % et 150 %.
  for (const [zoom, viewport] of [[1, { width: 1000, height: 780 }], [1.5, { width: 667, height: 520 }]]) {
    const end = Date.now() - 11 * 60e3;
    const page = await newPage(browser, {
      lastSeen: end,
      settings: { entryBreath: 0, companion: 'glitch' },
      control: { acc: 0, from: end - 5 * 3600e3, lastDay: dayKey(new Date(end)), paid: 0, best: 0 },
      session: { start: end - 60e3, day: dayKey(new Date(end)), sec: 60, budget: 0, extensions: 0, unlimited: false, prompted: false, settled: false, videos: 1 },
    }, { viewport, deviceScaleFactor: zoom });
    await page.waitForTimeout(1500);
    const u = await ui(page);
    check(`record fêté et record rappelé (${zoom * 100} %)`,
      /Glitch fait la fête : nouveau record, « Scroll \? Connais pas »/.test(u.card || '') &&
      /Ton record reste : Scroll \? Connais pas\. Le compteur repart, c'est tout\./.test(u.card || ''), u);
    const wide = await page.locator('pause-shorts').locator('.card').evaluate((c) => c.scrollWidth > c.clientWidth);
    check(`reprise sans débordement (${zoom * 100} %)`, !wide, wide);
    await shot(page, `12-record-${zoom * 100}`);
    await page.context().close();
  }

  await browser.close();
  for (const r of results) console.log(r.join(''));
  const ko = results.filter((r) => r[0].startsWith('KO')).length;
  console.log(`${results.length - ko}/${results.length} vérifications OK`);
  process.exit(ko ? 1 : 0);
})().catch((e) => {
  for (const r of results) console.log(r.join(""));
  console.error(e);
  process.exit(2);
});
