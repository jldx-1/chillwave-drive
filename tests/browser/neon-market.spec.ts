import {test, expect} from '@playwright/test';
import {roadSignForChunk} from '../../src/drive/environment-collisions';
import {projectedSamples} from '../helpers/png-luminance';
import {startDrive} from './helpers';

test('Neon Market landmarks on the highway approach in both driving views', async ({page},info) => {
  test.setTimeout(180000);
  await page.setViewportSize({width:1600,height:900});
  await page.addInitScript(()=>localStorage.setItem('chillwave-drive:settings:v1',JSON.stringify({quality:'ultra',density:'normal',musicEnabled:false})));
  const errors:string[]=[]; page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' && m.text().includes('WebGL'))errors.push(m.text());});
  await page.clock.install(); await page.clock.pauseAt(new Date());
  await page.goto('/?qa&seed=MARKET59'); await startDrive(page);
  await page.keyboard.down('w');
  for (const [stage,distance] of [['advance-sign',524],['fork',810],['canopy',864]] as const) {
    const state = await page.evaluate(distance=>{
      let state=window.__drive.inspect();
      while(state.s<distance && state.state==='playing' && state.elapsed<40) {
        window.__drive.advance(Math.min(1,Math.max(1/60,(distance-state.s)/Math.max(15,state.speed))));
        state=window.__drive.inspect();
      }
      return {s:state.s,state:state.state,speed:state.speed};
    },distance);
    expect(state.state).toBe('playing'); expect(state.s).toBeCloseTo(distance,-1);
    expect(state.speed).toBeGreaterThan(22);
    for(const view of ['chase','cockpit'] as const) {
      if((await page.evaluate(()=>window.__drive.inspect().view))!==view) await page.keyboard.press('c');
      await page.clock.runFor(34);
      expect(await page.evaluate(()=>window.__drive.inspect().view)).toBe(view);
      const png = await page.screenshot({path:info.outputPath(stage+'-'+view+'.png')});
      if(stage!=='canopy') {
        const advance=stage==='advance-sign', sign=roadSignForChunk(advance?4:7)!;
        // Sample the pink awning, ivory arrow and dark field in the final image, including mirrors/HUD.
        const probes=advance?[[.108,.39],[.917,.529],[.17,.90]]:[[.279,.266],[.721,.657],[.13,.82]];
        const points=await page.evaluate(({sign,probes})=>probes.map(([u,v])=>
          window.__drive.projectPoint(sign.x+(u-.5)*sign.width,sign.top-v*(sign.top-sign.bottom),sign.s-.2)),{sign,probes});
        const [red,green,blue,arrowR,arrowG,arrowB,bgR,bgG,bgB]=projectedSamples(png,points);
        expect(red-green,stage+' '+view+' awning').toBeGreaterThan(.22);
        expect(blue-green).toBeGreaterThan(.12);
        expect(Math.min(arrowR,arrowG,arrowB)-Math.max(bgR,bgG,bgB),stage+' '+view+' arrow').toBeGreaterThan(.28);
      }
    }
  }
  await page.keyboard.up('w'); expect(errors).toEqual([]);
});

for(const view of ['chase','cockpit'] as const) test('1440p Ultra Neon Market drive in '+view, async ({page})=>{
  test.setTimeout(240000);
  await page.setViewportSize({width:2560,height:1440});
  await page.addInitScript(view=>localStorage.setItem('chillwave-drive:settings:v1',JSON.stringify({quality:'ultra',density:'normal',musicEnabled:false,view})),view);
  await page.goto('/?qa&seed=MARKET59');
  const start=page.getByRole('button',{name:'START DRIVE'});await expect(start).toBeEnabled({timeout:120000});
  await start.click();await page.keyboard.down('w');
  const result=await page.evaluate(async()=>{
    const frames:number[]=[];
    let previous=0, started=false, startS=0;
    for(let i=0;i<3600;i++){
      const now=await new Promise<number>(resolve=>requestAnimationFrame(resolve));
      if(started)frames.push(now-previous);
      previous=now;
      if(i%10!==0)continue;
      const state=window.__drive.inspect();
      if(state.state!=='playing'||state.s>=920)break;
      if(!started && state.s>=410){started=true;startS=state.s;}
    }
    const state=window.__drive.inspect(), elapsed=frames.reduce((a,b)=>a+b,0);
    frames.sort((a,b)=>a-b);
    return {view:state.view,state:state.state,startS,endS:state.s,samples:frames.length,
      fps:1000*frames.length/elapsed,p50:frames[Math.floor(frames.length*.5)],p95:frames[Math.floor(frames.length*.95)],
      over25:frames.filter(ms=>ms>25).length,timing:state.performance};
  });
  await page.keyboard.up('w');
  console.log('NEON_MARKET_DRIVE',JSON.stringify(result));
  expect(result.view).toBe(view);expect(result.state).toBe('playing');expect(result.startS).toBeLessThan(500);
  expect(result.endS).toBeGreaterThanOrEqual(920);expect(result.samples).toBeGreaterThan(100);
  if(result.timing.renderer.includes('RTX 4070 Ti')){
    expect(result.p95).toBeLessThan(20);
    expect(result.over25/result.samples).toBeLessThan(.02);
  }
});
