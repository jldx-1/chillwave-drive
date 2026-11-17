import {expect,it} from 'vitest';
import {districtPassagesAt,road} from '../src/drive/road';
import {roadSignForChunk} from '../src/drive/environment-collisions';
import {rainSheltered} from '../src/drive/weather';
import {cityChunk} from '../src/drive/world-layout';

it('puts both signs and the canopy on each market approach, including rebased and negative chunks',()=>{
  for(const cycle of [-3,0,1,2,3,99]){
    const exit=cycle*road.interval+road.exitAt;
    const cues=Array.from({length:5},(_,i)=>roadSignForChunk(Math.floor(exit/120)-2+i))
      .filter(s=>s?.face.startsWith('market'));
    const roof=districtPassagesAt(exit+96).find(p=>p.kind==='market-canopy');
    if(cycle%3!==0){
      expect(cues).toHaveLength(0);expect(roof).toBeUndefined();continue;
    }
    expect(cues.map(s=>s!.face)).toEqual(['market-approach','market-turn']);
    const [advance,turn]=cues;
    expect(exit-advance!.s).toBeGreaterThan(210);
    expect(road.sampleDetour(turn!.s)?.phase).toBe('deceleration');
    const lane=road.sampleDetour(turn!.s)!;
    expect(turn!.x-turn!.width/2).toBeGreaterThan(lane.x+lane.width/(2*lane.tangentS));
    expect(roof!.s).toBeGreaterThan(turn!.s);
    expect(rainSheltered(road.branchCenter(roof!.s)!,roof!.s)).toBe(true);
    expect(rainSheltered(roof!.x,roof!.s+roof!.length/2+1)).toBe(false);
    const plots=cityChunk('MARKET',Math.floor(roof!.s/120)).parcels;
    for(const p of plots) {
      if(Math.abs(p.s-roof!.s)<(p.depth+roof!.length)/2)
        expect(Math.abs(p.x-roof!.x)).toBeGreaterThan((p.width+roof!.width)/2);
    }
  }
});
