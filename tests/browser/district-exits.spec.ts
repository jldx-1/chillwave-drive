import {test, expect, type Page} from '@playwright/test';
import {roadSignForChunk} from '../../src/drive/environment-collisions';
import {districtPassagesAt} from '../../src/drive/road';
import {projectedSamples} from '../helpers/png-luminance';
import {waitForDrive} from './helpers';

const routes = [
  {name:'Neon Market', seed:'MARKET59', exit:800, landmark:'market', structure:'canopy', finalOffset:120},
  {name:'Foundry Block Run', seed:'FOUNDRY0', exit:2600, landmark:'foundry', structure:'gantry', finalOffset:180},
] as const;
type TestRoute = typeof routes[number];

async function approach(page:Page,route:TestRoute) {
  // Begin at a fixed physics step, independent of the browser's input-event timing.
  const state = await page.evaluate(landmark=>{
    document.querySelector<HTMLButtonElement>('.start-button')!.click();
    let state=window.__drive.inspect();
    if(landmark==='foundry') {
      // Cruise the first 2 km with live traffic and ordinary vehicle physics.
      while(state.state==='playing' && state.s<2050 && state.elapsed<150) {
        window.dispatchEvent(new KeyboardEvent(state.speed<28?'keydown':'keyup',{code:'KeyW'}));
        window.__drive.advance(1);
        state=window.__drive.inspect();
      }
    }
    window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW'}));
    return {s:state.s,state:state.state};
  },route.landmark);
  expect(state.state).toBe('playing');
  if(route.landmark==='foundry') expect(state.s).toBeGreaterThanOrEqual(2050);
}

for(const route of routes) {
  const {name,seed,exit,landmark,structure,finalOffset}=route;
  test(name+' landmarks on the highway approach in both driving views', async ({page},info) => {
    test.setTimeout(180000);
    await page.setViewportSize({width:2560,height:1440});
    await page.addInitScript(()=>localStorage.setItem('chillwave-drive:settings:v1',JSON.stringify({quality:'ultra',density:'normal',musicEnabled:false})));
    const errors:string[]=[]; page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error' && m.text().includes('WebGL'))errors.push(m.text());});
    await page.clock.install(); await page.clock.pauseAt(new Date());
    await page.goto('/?qa&seed='+seed); await waitForDrive(page); await approach(page,route);
    for (const [stage,distance] of [['advance-sign',exit-276],['fork',exit+10],[structure,exit+(landmark==='market'?64:88)]] as const) {
      const state = await page.evaluate(distance=>{
        let state=window.__drive.inspect();
        while(state.s<distance && state.state==='playing' && state.elapsed<180) {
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
        if(stage==='gantry') {
          const gantry=districtPassagesAt(distance).find(p=>p.kind==='foundry-gantry')!;
          const points=await page.evaluate(p=>[0,1.4].map(dx=>window.__drive.projectPoint(
            p.x-p.width/3+dx,p.underside+p.thickness/2,p.s-p.length/2-.3)),gantry);
          const [r,g,b,br,bg,bb]=projectedSamples(png,points);
          expect(r-b,view+' illuminated I-beam').toBeGreaterThan(.25);
          expect(r+g+b-br-bg-bb,view+' gantry contrast').toBeGreaterThan(.7);
        } else if(stage==='advance-sign'||stage==='fork') {
          const advance=stage==='advance-sign', sign=roadSignForChunk(Math.floor((exit+(advance?-224:48))/120))!;
          // Sample the district emblem, ivory arrow and dark field through the final HUD and mirrors.
          const probes=advance?[[.108,.39],[.917,.529],[.17,.90]]:[[.279,.266],[.721,.657],[.13,.82]];
          const points=await page.evaluate(({sign,probes})=>probes.map(([u,v])=>
            window.__drive.projectPoint(sign.x+(u-.5)*sign.width,sign.top-v*(sign.top-sign.bottom),sign.s-.2)),{sign,probes});
          const [r,g,b,ar,ag,ab,br,bg,bb]=projectedSamples(png,points);
          if(landmark==='market') {
            expect(r-g,stage+' '+view+' awning').toBeGreaterThan(.22);
            expect(b-g).toBeGreaterThan(.12);
          } else {
            expect(r-b,stage+' '+view+' amber beam').toBeGreaterThan(.30);
            expect(g-b).toBeGreaterThan(.14);
          }
          expect(Math.min(ar,ag,ab)-Math.max(br,bg,bb),stage+' '+view+' arrow').toBeGreaterThan(.28);
        }
      }
    }
    await page.keyboard.up('w'); expect(errors).toEqual([]);
  });

  for(const view of ['chase','cockpit'] as const) test('1440p Ultra '+name+' drive in '+view, async ({page})=>{
    test.setTimeout(240000);
    await page.setViewportSize({width:2560,height:1440});
    await page.addInitScript(view=>localStorage.setItem('chillwave-drive:settings:v1',JSON.stringify({quality:'ultra',density:'normal',musicEnabled:false,view})),view);
    await page.goto('/?qa&seed='+seed);
    const start=page.getByRole('button',{name:'START DRIVE'});await expect(start).toBeEnabled({timeout:120000});
    await approach(page,route);
    const result=await page.evaluate(async({exit,finalOffset})=>{
      const frames:number[]=[], stalls:{s:number;ms:number}[]=[];
      let previous=0, started=false, startS=0;
      for(let i=0;i<3600;i++){
        const now=await new Promise<number>(resolve=>requestAnimationFrame(resolve));
        if(started){
          const ms=now-previous;
          frames.push(ms);
          if(ms>=50 && stalls.length<16) stalls.push({s:Math.round(window.__drive.inspect().s),ms:Math.round(ms)});
        }
        previous=now;
        if(i%10!==0)continue;
        const state=window.__drive.inspect();
        if(state.state!=='playing'||state.s>=exit+finalOffset)break;
        if(!started && state.s>=exit-390){started=true;startS=state.s;}
      }
      const state=window.__drive.inspect(), elapsed=frames.reduce((a,b)=>a+b,0);
      const canvas=document.querySelector<HTMLCanvasElement>('#world')!;
      frames.sort((a,b)=>a-b);
      return {view:state.view,state:state.state,startS,endS:state.s,samples:frames.length,
        size:[canvas.width,canvas.height],quality:state.graphics.quality,
        fps:1000*frames.length/elapsed,p50:frames[Math.floor(frames.length*.5)],p95:frames[Math.floor(frames.length*.95)],
        over25:frames.filter(ms=>ms>25).length,worst:frames[frames.length-1],stalls,timing:state.performance};
    },{exit,finalOffset});
    await page.keyboard.up('w');
    console.log('DISTRICT_DRIVE',name,JSON.stringify(result));
    expect(result.size).toEqual([2560,1440]); expect(result.quality).toBe('ultra');
    expect(result.view).toBe(view);expect(result.state).toBe('playing');expect(result.startS).toBeGreaterThanOrEqual(exit-390);
    expect(result.startS).toBeLessThan(exit-300);expect(result.endS).toBeGreaterThanOrEqual(exit+finalOffset);
    expect(result.samples).toBeGreaterThan(100);
    if(result.timing.renderer.includes('RTX 4070 Ti')){
      expect(result.worst,'first-use shader or streaming hitch').toBeLessThan(100);
      expect(result.p95).toBeLessThan(20);
      expect(result.over25/result.samples).toBeLessThan(.02);
    }
  });
}
