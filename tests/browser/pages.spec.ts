import { createHash } from 'node:crypto';
import { startDrive, waitForDrive } from './helpers';
import { test, expect } from '@playwright/test';

for (const prefix of ['/chillwave-drive/', '/vaporwave-parkour/']) {
  test(`Pages serves compiled game, models, textures and music under ${prefix}`, async ({ page, request }) => {
    await page.setViewportSize({ width: 800, height: 500 });
    const host = 'http://127.0.0.1:4174', errors: string[] = [], loaded: string[] = [];
    const html = await request.get(host + prefix);
    expect(html.status()).toBe(200);
    expect(await html.text()).not.toContain('src/main.ts');
    const entry = (await html.text()).match(/<script\b[^>]*\bsrc="([^"]+\.js)"/)?.[1];
    expect(entry).toBeTruthy();
    const script = await request.get(new URL(entry!, host + prefix).href);
    expect(script.status()).toBe(200);
    expect(script.headers()['content-type']).toMatch(/(?:application|text)\/(?:javascript|ecmascript)/);
    expect(await script.text()).not.toContain('/src/main.ts');
    expect(await html.text()).toMatch(/type="module"[^>]*src="[^"]+\.js"/);
    // This server cannot compile source or fall back to Vite's dev index.
    expect((await request.get(host + prefix + 'src/main.ts')).status()).toBe(404);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', r => {
      // The radio thumbnail is hosted by YouTube, outside the Pages root.
      const url=new URL(r.url());
      if(url.origin!==host)return;
      const path=url.pathname;
      if (r.status() >= 400) errors.push(`${r.status()} ${path}`);
      if (r.status() === 200) loaded.push(path);
    });
    await page.addInitScript(() => localStorage.setItem('chillwave-drive:settings:v1', JSON.stringify({ quality: 'low', density: 'low', musicEnabled: false })));
    await page.clock.install(); await page.clock.pauseAt(new Date());
    await page.goto(`${host}${prefix}?qa&seed=PAGES`);
    await waitForDrive(page);
    await startDrive(page);
    // The drive uses the procedural cockpit and streaming radio. Exercise the
    // packaged audio independently of third-party playback and autoplay policy.
    for(const style of ['chillwave','vaporwave'])for(const stem of ['atmosphere','bass','melody','lift']){
      const track=await request.get(host+prefix+'audio/'+style+'-'+stem+'.wav');
      expect(track.status()).toBe(200);
      expect((await track.body()).toString('ascii',0,4)).toBe('RIFF');
      await track.dispose();
    }
    await page.keyboard.down('w');
    await page.evaluate(() => window.__drive.advance(2));
    await page.keyboard.up('w');
    const speed = await page.evaluate(() => window.__drive.inspect().speed);
    expect(speed).toBeGreaterThan(8);
    const state=await page.evaluate(()=>window.__drive.inspect());
    expect(state.modelReady).toBe(true);expect(state.fleetReady).toBe(true);
    expect(loaded.some(p => p.endsWith('/textures/venice-sunset.hdr'))).toBe(true);
    expect(loaded.some(p => p.endsWith('/textures/asphalt-diff.jpg'))).toBe(true);
    expect(loaded.filter(p => /\.(?:js|css|woff2?|wav|glb|hdr|jpg)$/.test(p)).every(p => p.startsWith(prefix))).toBe(true);
    expect((await request.get(host + prefix + 'favicon.svg')).headers()['content-type']).toMatch(/image\/svg\+xml/);
    const audit = await (await request.get(host + prefix + 'assets/vehicles/geometry-audit.json')).json();
    const manifest=await (await request.get(host+prefix+'models/cyber/manifest.json')).json();
    const models=manifest.models as {file:string;sha256:string}[];
    expect(models.some(m=>m.file==='nebula-player.glb')).toBe(true);
    const legacy=Object.values(audit.files) as {path:string;sha256:string}[];
    expect(legacy.some(m=>m.path==='assets/vehicles/player/sports-car.glb')).toBe(true);
    for(const {path,sha256} of [...legacy,...models.map(m=>({...m,path:'models/cyber/'+m.file}))]){
      const asset=await request.get(host+prefix+path);
      expect(asset.status(),path).toBe(200);
      expect(createHash('sha256').update(await asset.body()).digest('hex'),path).toBe(sha256);
      await asset.dispose();
    }
    expect(errors).toEqual([]);
  });
}
