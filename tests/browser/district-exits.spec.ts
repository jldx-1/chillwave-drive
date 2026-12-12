import {test, expect, type Page} from '@playwright/test';
import {roadSignForChunk} from '../../src/drive/environment-collisions';
import {steeringLimit} from '../../src/drive/vehicle';
import {TUNE} from '../../src/drive/config';
import {road,districtPassagesAt} from '../../src/drive/road';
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
        size:[canvas.width,canvas.height],quality:state.graphics.quality,draws:state.drawCalls,triangles:state.renderTriangles,
        fps:1000*frames.length/elapsed,p50:frames[Math.floor(frames.length*.5)],p95:frames[Math.floor(frames.length*.95)],p99:frames[Math.floor(frames.length*.99)],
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

// Feed the ordinary touch steering pad using the road graph. QA only advances
// fixed physics time, so turns, contacts, traffic and rebasing all stay live.
test('Foundry Block Run through the works and back to the highway',async({page},info)=>{
  test.setTimeout(180000);
  await page.setViewportSize({width:2560,height:1440});
  await page.addInitScript(()=>localStorage.setItem('chillwave-drive:settings:v1',JSON.stringify({quality:'ultra',density:'normal',musicEnabled:false})));
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' && m.text().includes('WebGL'))errors.push(m.text());});
  await page.clock.install();await page.clock.pauseAt(new Date());
  await page.goto('/?qa&seed=FOUNDRY0');await waitForDrive(page);await approach(page,routes[1]);
  const path=Array.from({length:901},(_,i)=>road.sampleDetour(2600+i)!);
  const limits=Array.from({length:101},(_,i)=>steeringLimit(i));
  for(const [name,distance] of [['turn-in',2712],['under-gantry',2760],['melt-shop',3012],['transfer',3050],['return',3260],['rejoin',3512]] as const){
    const state=await page.evaluate(({distance,path,limits,base})=>{
      const pad=document.querySelector<HTMLElement>('[data-steering-pad]')!;
      const {left,width}=pad.getBoundingClientRect();
      const set=(code:string,active:boolean)=>window.dispatchEvent(new KeyboardEvent(active?'keydown':'keyup',{code}));
      let p=window.__drive.inspect();
      pad.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:37}));
      for(let i=0;i<600 && p.state==='playing' && p.s<distance;i++){
        const ahead=14+Math.max(0,p.speed)*.45;
        const target=path[Math.round(p.s+ahead-2600)]?.x??(p.s<2410?p.x:14);
        const angle=Math.atan2(target-p.x,ahead)-p.yaw;
        const steer=Math.atan2(2*base*Math.sin(angle),ahead)/limits[Math.round(Math.abs(p.speed))];
        const clientX=left+width/2+Math.max(1,width/4)*(.12*Math.sign(steer)+.88*steer);
        pad.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:37,clientX}));
        const k=Math.round(p.s-2600);
        const speed=p.s<2380?45:Math.min(path[k]?.speedLimit??22,path[k+24]?.speedLimit??22);
        set('KeyW',p.speed<speed);set('KeyS',p.speed>speed+1);
        window.__drive.advance(Math.min(.125,Math.max(1/60,(distance-p.s)/Math.max(p.speed,1))));
        p=window.__drive.inspect();
      }
      set('KeyW',false);set('KeyS',false);
      pad.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:37}));
      return {s:p.s,x:p.x,state:p.state,damage:p.damage,quality:p.graphics.quality};
    },{distance,path,limits,base:TUNE.wheelbase});
    console.log('FOUNDRY_STREET',name,state);
    expect(state.state).toBe('playing');expect(state.quality).toBe('ultra');
    expect(state.s).toBeCloseTo(distance,-1);
    expect(Math.abs(state.x-(road.branchCenter(state.s)??14))).toBeLessThan(4.8);
    for(const view of ['chase','cockpit'] as const){
      if((await page.evaluate(()=>window.__drive.inspect().view))!==view)await page.keyboard.press('c');
      await page.clock.runFor(34);
      expect(await page.evaluate(()=>window.__drive.inspect().view)).toBe(view);
      await page.screenshot({path:info.outputPath(name+'-'+view+'.png')});
    }
  }
  expect(errors).toEqual([]);
});
