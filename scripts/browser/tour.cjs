// usage: node tour.cjs <settingsJSON> <name> [x z heading hour weather]...
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()) });
  page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
  await page.addInitScript((v) => localStorage.setItem('alpenglow.settings.v1', v), process.argv[2]);
  await page.goto('http://127.0.0.1:5173/');
  for (let i = 0; i < 90; i++) { await page.waitForTimeout(1000); if ((await page.evaluate(() => document.body.innerText)).includes('Oyna')) break; }
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'shots/tour_menu.png' });
  await page.getByText('Oyna').click();
  await page.waitForTimeout(2000);
  const stops = JSON.parse(process.argv[3] || '[]');
  for (const st of stops) {
    await page.evaluate((st) => {
      const g = window.__game;
      if (st.x !== undefined) g.playerState.teleport = { x: st.x, z: st.z, heading: st.h ?? 0 };
    }, st);
    if (st.keys) {
      for (const k of st.keys) { await page.keyboard.down(k[0]); await page.waitForTimeout(k[1]); await page.keyboard.up(k[0]); }
    }
    if (st.eval) await page.evaluate(st.eval);
    await page.waitForTimeout(st.wait ?? 3500);
    console.log(st.name, await page.evaluate(() => { const t = window.__game.telemetry; const i = window.__game.state.gl.info; return JSON.stringify({ mode: t.mode, prompt: t.liftPrompt, info: t.liftInfo, alt: Math.round(t.altitude), x: Math.round(t.x), z: Math.round(t.z), calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries, tex: i.memory.textures }) }));
    await page.screenshot({ path: `shots/tour_${st.name}.png` });
  }
  console.log(logs.join('\n'));
  await browser.close();
})();
