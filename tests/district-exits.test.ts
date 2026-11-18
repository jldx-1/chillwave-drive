import {expect,it} from 'vitest';
import {districtPassagesAt,road} from '../src/drive/road';
import {roadSignForChunk} from '../src/drive/environment-collisions';
import {rainSheltered} from '../src/drive/weather';
import {cityChunk} from '../src/drive/world-layout';

it.each([
  {landmark:'market', offset:96, kind:'market-canopy', index:0},
  {landmark:'foundry', offset:162, kind:'foundry-gantry', index:1},
] as const)('places $landmark signs and structure on the correct repeated exit',({landmark,offset,kind,index})=>{
  for(const cycle of [-3,-2,0,1,2,3,4,99,100]){
    const exit=cycle*road.interval+road.exitAt;
    const cues=Array.from({length:5},(_,i)=>roadSignForChunk(Math.floor(exit/120)-2+i))
      .filter(s=>s?.landmark===landmark);
    const roof=districtPassagesAt(exit+offset).find(p=>p.kind===kind);
    if((cycle%3+3)%3!==index){
      expect(cues).toHaveLength(0);expect(roof).toBeUndefined();continue;
    }
    expect(cues.map(s=>s!.face)).toEqual(['approach','turn']);
    const [advance,turn]=cues;
    expect(exit-advance!.s).toBe(224);
    const lane=road.sampleDetour(turn!.s)!;
    expect(lane.phase).toBe('deceleration');
    expect(turn!.x-turn!.width/2).toBeGreaterThan(lane.x+lane.width/(2*lane.tangentS));
    expect(roof!.s).toBeGreaterThan(turn!.s);
    expect(rainSheltered(road.branchCenter(roof!.s)!,roof!.s)).toBe(true);
    expect(rainSheltered(roof!.x,roof!.s+roof!.length/2+1)).toBe(false);
    if(landmark==='foundry'){
      for(const at of [roof!.s-roof!.length/2,roof!.s,roof!.s+roof!.length/2]){
        const [highway,branch]=road.corridorAt(at);
        const left=roof!.x-roof!.width/2,right=roof!.x+roof!.width/2;
        expect(left).toBeGreaterThan(highway[1]);
        expect(left+1.7).toBeLessThan(branch[0]);
        expect(right-1.7).toBeGreaterThan(branch[1]);
      }
    }
    const plots=cityChunk('DISTRICT',Math.floor(roof!.s/120)).parcels;
    for(const p of plots) {
      if(Math.abs(p.s-roof!.s)<(p.depth+roof!.length)/2)
        expect(Math.abs(p.x-roof!.x)).toBeGreaterThan((p.width+roof!.width)/2);
    }
  }
});
