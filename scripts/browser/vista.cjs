// usage: node vista.cjs '[{name, x, z, up(height above terrain), yaw(deg, 0=+z), pitch(deg), hour, weather}]'
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.text().slice(0, 300)) });
  page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
  await page.addInitScript(() => localStorage.setItem('alpenglow.settings.v1', JSON.stringify({ dynamicTime: false, dynamicWeather: false })));
  await page.goto('http://127.0.0.1:5173/');
  for (let i = 0; i < 120; i++) { await page.waitForTimeout(1000); if ((await page.evaluate(() => document.body.innerText)).includes('Oyna')) break; }
  await page.getByText('Oyna').click();
  await page.waitForTimeout(1500);
  for (const st of JSON.parse(process.argv[2])) {
    await page.evaluate((st) => {
      const g = window.__game, w = window.__player.world;
      g.playerState.teleport = { x: st.x, z: st.z, heading: 0 };
      const y = w.heightRaw(st.x, st.z) + (st.up ?? 3);
      const yaw = st.yaw * Math.PI / 180, p = (st.pitch ?? 4) * Math.PI / 180;
      window.__camOverride = { pos: [st.x, y, st.z], look: [st.x + Math.sin(yaw) * Math.cos(p) * 100, y + Math.sin(p) * 100, st.z + Math.cos(yaw) * Math.cos(p) * 100] };
      if (st.hour !== undefined) g.store.getState().setTimeOfDay(st.hour);
      if (st.weather) { g.store.getState().setWeather(st.weather); }
      document.querySelector('.ui-layer') && (document.querySelector('.ui-layer').style.display = st.ui ? '' : 'none');
    }, st);
    await page.waitForTimeout(st.wait ?? 5000);
    await page.screenshot({ path: `shots/vista_${st.name}.png` });
    console.log(st.name);
  }
  console.log(logs.slice(0, 12).join('\n') || 'no errors');
  await browser.close();
})();
