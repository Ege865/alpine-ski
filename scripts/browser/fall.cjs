const { chromium } = require('playwright');
const [name, expr, reason, speed, frames] = JSON.parse(process.argv[2]);
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text().slice(0, 300)) });
  await page.addInitScript(() => localStorage.setItem('alpenglow.settings.v1', JSON.stringify({ dynamicTime: false })));
  await page.goto('http://127.0.0.1:5173/');
  for (let i = 0; i < 120; i++) { await page.waitForTimeout(1000); if ((await page.evaluate(() => document.body.innerText)).includes('Oyna')) break; }
  await page.getByText('Oyna').click();
  await page.waitForTimeout(1500);
  await page.evaluate(async (expr) => {
    
    const F = window.__player.world.features;
    window.__game.playerState.teleport = eval(expr);
  }, expr);
  await page.waitForTimeout(2500);
  await page.evaluate(([reason, speed]) => {
    const b = window.__player.body;
    b.vel.set(Math.sin(b.heading) * speed, 0, Math.cos(b.heading) * speed);
    b.preStepVel.copy(b.vel);
    b.fall(reason);
  }, [reason, speed]);
  let k = 0;
  for (const f of frames) {
    const t0 = await page.evaluate(() => window.__player.rag.time);
    while ((await page.evaluate(() => window.__player.ragState.phase === 'none' ? 99 : (window.__player.ragState.phase === 'getup' ? 50 + window.__player.ragState.t : window.__player.rag.time))) < f) await page.waitForTimeout(150);
    await page.screenshot({ path: `shots/${name}_${k++}.png` });
    console.log('shot', f, await page.evaluate(() => JSON.stringify({ ph: window.__player.ragState.phase, t: window.__player.rag.time.toFixed(2), mode: window.__game.telemetry.mode, sp: window.__game.telemetry.speed.toFixed(1), y: (window.__player.rag.p ? 0 : 0) })));
  }
  console.log(logs.join('\n') || 'no errors');
  await browser.close();
})();
