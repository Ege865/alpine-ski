const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 300)) });
  await page.addInitScript(() => localStorage.setItem('alpenglow.settings.v1', JSON.stringify({ dynamicTime: false, dynamicWeather: false })));
  await page.goto('http://127.0.0.1:5173/');
  for (let i = 0; i < 120; i++) { await page.waitForTimeout(1000); if ((await page.evaluate(() => document.body.innerText)).includes('Oyna')) break; }
  await page.getByText('Oyna').click();
  await page.waitForTimeout(1500);
  const info = await page.evaluate(async () => {
    const { ghost, race } = window.__game;
    const { getCourses } = await import('/src/race/courses.ts');
    const w = window.__player.world;
    const c = getCourses()[0];
    // synthetic ghost: follows the course path at 12 m/s, starting 40 m down the course
    const pts = c.path; const data = [];
    let seg = 0, along = 0, t = 0;
    const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let k = 0; k < 15 * 60 && seg < pts.length - 1; k++) {
      const a = pts[seg], b = pts[seg + 1], L = len(a, b);
      const x = a[0] + (b[0] - a[0]) * along / L, z = a[1] + (b[1] - a[1]) * along / L;
      const h = Math.atan2(b[0] - a[0], b[1] - a[1]);
      data.push(x, w.height(x, z), z, h, 0.4, 0.2, Math.sin(k / 10) * 0.5, 0, 0, 0, 0, 0, 1, 0, 0);
      along += 12 / 15; while (seg < pts.length - 1 && along > len(pts[seg], pts[seg + 1])) { along -= len(pts[seg], pts[seg + 1]); seg++ }
    }
    ghost.play = { course: c.id, total: 60, time: data.length / 15 / 15, splits: [], data, date: 0 };
    const k = Math.round(3.5 * 15) * 15;
    // player stands 6 m to the side of the ghost, camera override behind both
    const gx = data[k], gz = data[k + 2], gh = data[k + 3];
    const px = gx + Math.cos(gh) * 5, pz = gz - Math.sin(gh) * 5;
    window.__game.playerState.teleport = { x: px, z: pz, heading: gh };
    window.__setup = () => { race.state = 'running'; race.course = c; race.time = 3.5; ghost.play = ghost.play || null };
    const cx = gx - Math.sin(gh) * 9 + Math.cos(gh) * 2.5, cz = gz - Math.cos(gh) * 9 - Math.sin(gh) * 2.5;
    window.__camOverride = { pos: [cx, w.height(cx, cz) + 3, cz], look: [gx + Math.cos(gh) * 2.5, w.height(gx, gz) + 0.8, gz - Math.sin(gh) * 2.5] };
    window.__race = race;
    return { course: c.name, n: data.length / 15 };
  });
  console.log(JSON.stringify(info));
  await page.waitForTimeout(2500);
  console.log(await page.evaluate(() => { window.__setup(); return JSON.stringify({ cam: !!window.__camOverride }) }));
  // keep race clock frozen-ish: re-set time each poll so ghost stays in frame
  for (let i = 0; i < 25; i++) { await page.evaluate(() => { window.__race.time = 3.5 }); await page.waitForTimeout(800); }
  await page.screenshot({ path: 'shots/ghost.png' });
  console.log(await page.evaluate(() => JSON.stringify({ st: window.__race.state, cam: window.__game.state.camera.position.toArray().map(Math.round) })));
  console.log(logs.join('\n') || 'no errors');
  await browser.close();
})();
