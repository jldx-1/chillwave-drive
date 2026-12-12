import * as THREE from 'three';
import type { VehicleParts, VehicleSurface } from './reference-coachwork';

type Point = [number, number, number];
type Section = [z: number, halfWidth: number, deck: number, shoulder: number];
const sections: Section[] = [
  [-2.265,.82,.432,.51], [-2.02,.918,.48,.595], [-1.73,.968,.52,.72],
  [-1.36,.99,.58,.835], [-1.04,.935,.69,.79], [-.68,.901,.74,.752],
  [-.10,.897,.72,.745], [.34,.92,.73,.788], [.79,.97,.78,.866],
  [1.36,1,.82,.935], [1.72,.982,.815,.9], [2.04,.941,.815,.865], [2.25,.875,.843,.857],
];
const front = sections[0][0], rear = sections[sections.length-1][0];
export const COBALT_EXHAUSTS: Point[] = [[-.116,.659,2.286],[.116,.659,2.286]];
const mix = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp;
const range = (count: number) => Array.from({length:count+1}, (_,i) => i/count);
const column = (z: number, k: 1|2|3) => {
  let i=1;
  while (i<sections.length-1 && sections[i][0]<z) i++;
  const a=sections[i-1], b=sections[i], prev=sections[Math.max(0,i-2)], next=sections[Math.min(i+1,sections.length-1)];
  const span=b[0]-a[0], t=clamp((z-a[0])/span,0,1);
  // Cubic Hermite interpolation gives continuous highlights along the body.
  const da=(b[k]-prev[k])/(b[0]-prev[0]), db=(next[k]-a[k])/(next[0]-a[0]);
  return mix(a[k],b[k],t*t*(3-2*t))+span*t*(1-t)*((1-t)*da-t*db);
};
const warpZ = (z:number,u:number) => z+(.205*Math.max(0,1-(z-front)/.48)**2-.092*Math.max(0,1-(rear-z)/.38)**2)*u*u;
function crown(z:number,u:number): Point {
  const a=Math.abs(u), deck=column(z,2), shoulder=column(z,3);
  const f=THREE.MathUtils.smoothstep(a,.28,.86);
  const hood=clamp((z+2.23)/1.16,0,1);
  const crease=.032*Math.sin(Math.PI*hood)*Math.exp(-((a-mix(.32,.64,hood))**2)/.008);
  return [column(z,1)*u, mix(deck+.009*(1-a*a),shoulder,f)+crease-.052*THREE.MathUtils.smoothstep(a,.88,1), warpZ(z,u)];
}

// Indexed strips share normals within a panel. Winding is chosen once per panel so
// mirrored patches still have outward-facing normals in single-sided glTF viewers.
function skin(p:VehicleParts, role:VehicleSurface, rows:Point[][], outward:Point, circuit=''):void {
  const positions:number[]=[], uv:number[]=[], index:number[]=[], columns=rows[0].length;
  const sum=new THREE.Vector3(), a=new THREE.Vector3(), b=new THREE.Vector3(), origin=new THREE.Vector3();
  for(let j=0;j<rows.length;j++) for(let i=0;i<columns;i++){
    const pt=rows[j][i];positions.push(...pt);uv.push(i/(columns-1),j/(rows.length-1));
    if(j+1===rows.length || i+1===columns) continue;
    const v=j*columns+i;
    index.push(v,v+columns,v+1,v+1,v+columns,v+columns+1);
    origin.fromArray(pt);
    a.fromArray(rows[j+1][i]).sub(origin);
    b.fromArray(rows[j][i+1]).sub(origin);
    sum.add(a.cross(b));
  }
  if(sum.dot(new THREE.Vector3(...outward))<0) for(let i=0;i<index.length;i+=3) [index[i+1],index[i+2]]=[index[i+2],index[i+1]];
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setIndex(index);geometry.computeVertexNormals();
  // At the pointed end of a light or inlet the two sides converge into one vertex.
  const normal=geometry.getAttribute('normal'),fallback=new THREE.Vector3(...outward).normalize();
  for(let i=0;i<normal.count;i++)if(a.fromBufferAttribute(normal,i).lengthSq()<.01) normal.setXYZ(i,fallback.x,fallback.y,fallback.z);
  p.add(role,geometry,circuit);
}
function tube(p:VehicleParts,role:VehicleSurface,points:Point[],radius:number,steps:number,sides=6):void {
  const path=new THREE.CatmullRomCurve3(points.map(point=>new THREE.Vector3(...point)));
  p.add(role,new THREE.TubeGeometry(path,steps,radius,sides,false));
}
function ellipsoid(p:VehicleParts,role:VehicleSurface,center:Point,radii:Point,segments:number):void {
  const geometry=new THREE.SphereGeometry(1,segments,Math.max(4,segments/2));
  p.shape(role,geometry,...center,...radii);geometry.dispose();
}
function archFloor(z:number,axles:readonly number[],r:number):number {
  const d=Math.min(...axles.map(axle=>Math.abs(axle-z))), clearance=r+.043;
  if(d<clearance) return r+.012+Math.sqrt(Math.max(0,clearance*clearance-d*d));
  return mix(r+.012,.195,clamp((d-clearance)/.016,0,1));
}
const scoopStart=.23,scoopEnd=.94;
function inlet(z:number):[number,number] {
  const t=clamp((z-scoopStart)/(scoopEnd-scoopStart),0,1), arc=Math.sin(Math.PI*t)**.78;
  return [.24+.5*t-.17*arc,.24+.5*t+.47*arc];
}
function flank(p:VehicleParts,z:number,t:number,side:number,recess=0):Point {
  const w=column(z,1), floor=archFloor(z,p.spec.axles,p.spec.wheelRadius);
  const waist=Math.exp(-((z-.18)**2)/.70);
  const endRoll=Math.max(THREE.MathUtils.smoothstep(z,1.78,rear),1-THREE.MathUtils.smoothstep(z,front,-1.83));
  const ground=floor+.045*endRoll;
  const bevel=(.058+.088*endRoll)*(1-t)**2;
  const tuck=bevel+(.016+.12*waist)*Math.sin(Math.PI*t)**2;
  const retreat=(z>0?-.082:.063)*endRoll*(1-t)**2;
  return [side*(w-tuck-recess),mix(ground,column(z,3)-.052,t),warpZ(z,1)+retreat];
}
function body(p:VehicleParts,lod:number):void {
  const detail=[32,18,0][lod], axles=p.spec.axles, clearance=p.spec.wheelRadius+.043;
  const stations=new Set([...sections.map(s=>s[0]),...(detail?range(detail).map(t=>mix(front,rear,t)):[]),
    ...range([12,8,3][lod]).map(t=>mix(scoopStart,scoopEnd,t)),scoopStart,scoopEnd,-1.065,1.78]);
  for(const axle of axles){
    for(const t of range([22,14,5][lod])) stations.add(axle-clearance*Math.cos(t*Math.PI));
    stations.add(axle-clearance-.016);stations.add(axle+clearance+.016);
  }
  const zs=Array.from(stations).sort((a,b)=>a-b).filter((z,i,arr)=>!i||z-arr[i-1]>.00001);
  for(const side of [-1,1]){
    const outside:Point=[side,0,0];
    for(const [lo,hi] of [[front,scoopStart],[scoopEnd,rear]]){
      skin(p,'paint',zs.filter(z=>z>=lo&&z<=hi).map(z=>(lod===2?[0,.54,1]:[0,.17,.44,.72,1]).map(t=>flank(p,z,t,side))),outside);
    }
    const opening=zs.filter(z=>z>=scoopStart&&z<=scoopEnd);
    for(const upper of [false,true]){
      skin(p,'paint',opening.map(z=>{
        const [bottom,top]=inlet(z);
        return (lod===2?[0,1]:[0,.45,1]).map(t=>flank(p,z,upper?mix(top,1,t):bottom*t,side));
      }),outside);
    }
    skin(p,'trim',opening.map(z=>{
      const [bottom,top]=inlet(z);
      return (lod===2?[0,.5,1]:[0,.14,.5,.86,1]).map(t=>flank(p,z,mix(bottom,top,t),side,.107*Math.sin(Math.PI*t)**.6*Math.sin((z-scoopStart)/(scoopEnd-scoopStart)*Math.PI)));
    }),outside);
    // The sill rolls under the door and sweeps upward at the mouth of the intake.
    const sillZ=zs.filter(z=>z>axles[0]+clearance&&z<axles[1]-clearance);
    if(lod<2)skin(p,'carbon',sillZ.map(z=>{
      const [x,y,zz]=flank(p,z,0,side);
      return [[x,y+.028,zz],[x+side*.048,y-.004,zz],[x+side*.037,y-.032,zz],[x-side*.09,y-.039,zz]];
    }),[side,.3,0]);
    if(lod<2)for(const axle of axles){
      const arch=range([24,14,8][lod]).map(t=>{
        const z=axle-clearance*Math.cos(Math.PI*t), y=p.spec.wheelRadius+.012+clearance*Math.sin(Math.PI*t);
        const x=side*(column(z,1)-.058);
        return [[x,y,z],[x-side*.13,y+.003,z]] as Point[];
      });
      skin(p,'trim',arch,[0,-1,0]);
    }
    // Continuous outer fenders; the inner edge bounds a real opening for the cabin and motor.
    skin(p,'paint',zs.map(z=>(lod===2?[.72,.88,1]:[.72,.79,.855,.91,.965,1]).map(u=>crown(z,u*side))),[side,.8,0]);
  }
  for(const [lo,hi] of [[front,-1.065],[1.78,rear]]){
    skin(p,'paint',zs.filter(z=>z>=lo&&z<=hi).map(z=>range(lod===2?6:12).map(t=>crown(z,mix(-.72,.72,t)))),[0,1,0]);
  }
  p.box(lod===2?'trim':'carbon',0,.185,.015,1.34,.065,4.11);
}

const canopy: [number,number,number][] = [
  [-1.065,.665,.748],[-.85,.65,.91],[-.54,.606,1.116],[-.35,.568,1.197],
  [-.14,.545,1.224],[.19,.547,1.219],[.36,.537,1.201],[.68,.502,1.138],
  [1.08,.482,1.025],[1.46,.456,.931],[1.78,.435,.836],
];
function canopyEdge(z:number):Point {
  let i=1;
  while(i<canopy.length-1&&canopy[i][0]<z) i++;
  const a=canopy[i-1], b=canopy[i], t=clamp((z-a[0])/(b[0]-a[0]),0,1);
  return [mix(a[1],b[1],t),mix(a[2],b[2],t),z];
}
function glassTop(z:number,u:number):Point {
  const [x,y]=canopyEdge(z);
  return [u*x,y+.026*(1-u*u),z];
}
function cabin(p:VehicleParts,lod:number):void {
  const xs=range([12,8,4][lod]).map(t=>2*t-1);
  const panel=(role:VehicleSurface,start:number,end:number,umin=-1,umax=1)=>{
    const zlist=[start,...canopy.map(row=>row[0]).filter(z=>z>start&&z<end),end];
    skin(p,role,zlist.map(z=>xs.map(u=>glassTop(z,mix(umin,umax,(u+1)/2)))),[0,1,0]);
  };
  panel('glass',-1.065,-.35);
  panel(lod===2?'trim':'carbon',-.35,.36);
  panel(lod===2?'glass':'lens',.36,1.78,-.84,.84);
  for(const side of [-1,1]){
    panel('trim',.36,1.78,side*.84,side);
    const wall=(z:number,t:number):Point=>{
      const base=crown(z,side*.72),[x,y]=canopyEdge(z);
      return [mix(base[0],side*x,t)+side*.025*Math.sin(t*Math.PI),mix(base[1],y,t),z];
    };
    for(const [start,end,role] of [[-1.065,-.35,'glass'],[-.35,.30,'glass'],[.80,1.78,'paint']] as const){
      const zs=[start,...canopy.map(row=>row[0]).filter(z=>z>start&&z<end),end];
      skin(p,role,zs.map(z=>[0,.4,.8,1].map(t=>wall(z,t))),[side,.15,0]);
    }
    // The rear quarter window tapers into the intake shoulder.
    const quarter=[.30,.43,.56,.68,.80];
    for(const glazed of [true,false]){
      skin(p,glazed?'glass':'paint',quarter.map(z=>{
        const cut=(.80-z)/.50;
        return [0,.5,1].map(t=>wall(z,glazed?mix(0,cut,t):mix(cut,1,t)));
      }),[side,.2,0]);
    }
    const bends=canopy.map(row=>glassTop(row[0],side));
    tube(p,'paint',bends,lod===2?.022:.024,[30,19,6][lod],lod===2?3:6);
    if(lod<2)tube(p,'trim',[-.35,.02,.37,.56].map(z=>wall(z,.02)),.012,8);
    if(lod<2){
      tube(p,'trim',quarter.map(z=>wall(z,(.80-z)/.50)),.012,8);
      const housing:Point=[side*1.005,.925,-.602];
      tube(p,'carbon',[wall(-.64,.18),[side*.87,.85,-.62],housing],.024,6);
      ellipsoid(p,'paint',housing,[.118,.054,.114],12);
      // A flat rear-facing silver inset fits inside the painted mirror shell.
      ellipsoid(p,'metal',[housing[0],housing[1],-.524],[.086,.036,.018],10);
      for(let i=0;i<(lod===0?11:6);i++){
        const z=mix(.51,1.62,i/(lod===0?10:5));
        skin(p,'carbon',[[glassTop(z,side*.86),glassTop(z,side*.988)],
          [glassTop(z+.035,side*.86),glassTop(z+.035,side*.988)]].map(row=>row.map(([x,y,zz]):Point=>[x,y+.012,zz])),[0,1,0]);
      }
    }
  }
  // Close the transverse joins where the windscreen and engine lid meet the deck.
  for(const z of [-1.065,1.78]){
    skin(p,'paint',[xs.map(u=>crown(z,.72*u)),xs.map(u=>glassTop(z,u))],[0,1,z<0?-1:1]);
  }
  if(lod===2)return;
  const bayZ=[.36,.68,1.08,1.46,1.78];
  for(const side of [-1,1]){
    skin(p,'trim',bayZ.map(z=>[glassTop(z,side*.84),[side*.39,.71,z]]),[-side,.3,0]);
  }
  p.box('carbon',0,.686,1.065,.84,.08,1.42);
  p.box('trim',0,.815,.52,.93,.23,.085);
  skin(p,'lens',[[[-.505,.906,.52],[.505,.906,.52]],[[-.494,1.151,.57],[.494,1.151,.57]]],[0,0,1]);
  // Twin cylinder banks below the glazed deck, with a ribbed central intake plenum.
  for(const side of [-1,1]){
    ellipsoid(p,'rotor',[side*.179,.775,1.147],[.108,.091,.406],lod===0?16:8);
    ellipsoid(p,'caliper',[side*.189,.826,1.139],[.080,.057,.349],lod===0?16:8);
    if(lod<2) for(let i=0;i<6;i++){
      const z=.916+i*.098;
      tube(p,'metal',[[side*.068,.856,z],[side*.114,.89,z-.014],[side*.17,.857,z-.034]],.014,4,5);
    }
    if(lod<2)tube(p,'metal',[[side*.35,.83,.78],[side*.225,.915,.905],[side*.07,.947,1.012]],.016,5);
  }
  ellipsoid(p,'carbon',[0,.852,1.16],[.114,.088,.398],lod===0?16:8);
  if(lod===0)for(let i=0;i<9;i++)p.box('rotor',0,.935,1.003+i*.041,.133,.009,.015);
}

// Cross-car stations from the centreline to the outer fender, viewed from each end.
// Upper valance, recessed grilles and lower lips all follow the same curved perimeter.
function fascia(p:VehicleParts,lod:number):void {
  for(const side of [-1,1]){
    for(const nose of [true,false]){
      const z=nose?front:rear, direction=nose?-1:1;
      const coords=nose?
        [[0,.319,.178],[.35,.334,.18],[.46,.349,.188],[.515,.39,.203],[.625,.428,.193],[.835,.432,.216],[.927,.373,.238],[1,.31,.245]]:
        [[0,.785,.552],[.32,.775,.56],[.60,.801,.579],[.84,.80,.577],[.95,.76,.588],[1,.732,.61]];
      const rows=coords.map(([u,upper,lower])=>{
        const top=crown(z,side*u),x=top[0],zz=top[2],corner=u**5;
        return {top,upper:[x*(1-.012*corner),upper,zz-direction*.014*corner] as Point,
          lower:[x*(1-.084*corner),lower,zz-direction*.054*corner] as Point,u};
      });
      const outward:Point=[0,0,direction];
      skin(p,'paint',rows.map(r=>[r.top,r.upper]),outward);
      skin(p,'trim',rows.map(({upper,lower})=>{
        const back=(pt:Point,dy:number):Point=>[pt[0]*.994,pt[1]+dy,pt[2]-direction*.066];
        return [upper,back(upper,-.033),back(lower,.024),lower];
      }),outward);
      if(nose){
        skin(p,lod===2?'trim':'carbon',rows.map(({lower,u})=>[lower,[lower[0]*1.025,.15+.025*u,lower[2]-.025],
          [lower[0]*1.018,.127+.024*u,lower[2]+.023]]),[0,.4,-1]);
        for(const [start,end] of [[2,3],[6,7]]){
          skin(p,'paint',rows.slice(start,end+1).map(({upper,lower},i)=>{
            const dx=side*(i?1:-1)*.021;
            return [upper,[upper[0]+dx*.3,mix(upper[1],lower[1],.45),upper[2]-.013],
              [lower[0]+dx,lower[1],lower[2]-.011]];
          }),outward);
        }
      }else{
        skin(p,'paint',rows.map(({lower,u})=>[lower,[lower[0]*1.018,.48+.035*u,lower[2]+.008],
          [lower[0],.391-.097*u**4,lower[2]-.03]]),outward);
        skin(p,lod===2?'trim':'carbon',rows.map(({lower,u})=>[[lower[0],.391-.097*u**4,lower[2]-.03],
          [lower[0]*.987,.364-.094*u**4,lower[2]-.009],[lower[0]*.955,.311-.091*u**4,lower[2]-.074],
          [lower[0]*.92,.174+.055*u**4,lower[2]-.15]]),outward);
        if(lod<2)for(const x of [.215,.515,.726]){
          for(const face of [-1,1]){
            const xx=side*x+face*.012;
            skin(p,'carbon',[[[xx,.263,1.81],[xx,.162,1.86]],[[xx,.343,2.189],[xx,.143,2.212]]],[face,0,0]);
          }
          skin(p,'carbon',[[[side*x-.012,.343,2.189],[side*x+.012,.343,2.189]],
            [[side*x-.012,.143,2.212],[side*x+.012,.143,2.212]]],outward);
        }
      }
      // Close the corners back to the sill behind the curved bumper edge.
      const last=rows[rows.length-1];
      const rim:Point[]=[last.top,last.upper,last.lower,[last.lower[0]*(nose?1.018:.955),nose?.151:.247,last.lower[2]+(nose?.023:-.074)]];
      skin(p,'paint',rim.map(point=>{
        const t=clamp((point[1]-.195)/(column(z,3)-.052-.195),0,1);
        return [flank(p,z,t,side),point];
      }),[side*.4,0,direction]);
      if(lod===0) for(let i=0;i<(nose?22:27);i++){
        const u=(i+.5)/(nose?22:27);
        if(nose&&((u>.46&&u<.515)||u>.927))continue;
        let j=1;while(coords[j][0]<u)j++;
        const [u0,h0,l0]=coords[j-1],[u1,h1,l1]=coords[j], t=(u-u0)/(u1-u0);
        const pt=crown(z,side*u),zz=pt[2]-direction*.055;
        p.line('carbon',[pt[0]-.015,mix(l0,l1,t)+.029,zz],[pt[0]+.015,mix(h0,h1,t)-.033,zz],.004,.005);
      }
    }
  }
}

function lighting(p:VehicleParts,lod:number):void {
  const segments=[32,20,12][lod];
  const ring=lod===2?new THREE.RingGeometry(.84,1.15,segments):new THREE.TorusGeometry(1,.135,lod===0?8:5,segments);
  const bezel=new THREE.TorusGeometry(1,.12,5,segments);
  const backing=new THREE.CircleGeometry(1,segments);
  const emitterPath=[
    [-2.24,.49,.55],[-2.19,.591,.703],[-2.08,.69,.819],[-1.94,.775,.887],[-1.80,.832,.905],[-1.65,.875,.886],
  ];
  for(const side of [-1,1]){
    const circuit=side<0?'left':'right';
    const lensPoint=(z:number,u:number,h:number):Point=>{
      const [x,y,zz]=crown(z,side*u);return [x,y+h,zz];
    };
    skin(p,'trim',emitterPath.map(([z,inner,outer])=>[lensPoint(z,inner,.009),lensPoint(z,(inner+outer)/2,.024),lensPoint(z,outer,.011)]),[side,.9,-.35]);
    tube(p,'head',emitterPath.map(([z,,u])=>lensPoint(z,u,.019)),lod===2?.019:.011,[18,12,7][lod]);
    if(lod<2){
      tube(p,'accent',[lensPoint(-2.224,.485,.018),lensPoint(-2.19,.60,.025),lensPoint(-2.12,.67,.021)],.006,8);
      // Recessed projector pair has a dark surround behind the daytime-running blade.
      for(const [z,u] of [[-2.034,.767],[-1.954,.812]]){
        const center=lensPoint(z,u,.029);
        ellipsoid(p,'metal',center,[.032,.02,.03],10);
        ellipsoid(p,'head',[center[0],center[1]+.009,center[2]-.01],[.016,.013,.017],8);
      }
    }
    for(const x of [.511,.729]){
      const u=x/column(rear,1),z=warpZ(rear,u)+.016,y=.688+.009*u,angle=side*.17;
      p.shape(lod===2?'trim':'carbon',backing,side*x,y,z+.002,.105,.105,1,0,angle);
      if(lod<2){
        p.shape('trim',bezel,side*x,y,z+.004,.098,.098,.098,0,angle);
        p.shape('metal',bezel,side*x,y,z+.009,.054,.054,.054,0,angle);
        p.shape('lens',backing,side*x,y,z+.018,.067,.067,1,0,angle);
      }
      p.shape('brake',ring,side*x,y,z+.015,.079,.079,.079,0,angle);
    }
    if(lod<2){
      p.box('turn',side*.717,.406,2.16,.14,.019,.023,0,side*.13,0,circuit);
      const indicator=lensPoint(-2.14,.756,.023);
      p.box('turn',...indicator,.05,.017,.034,0,side*.38,0,circuit);
      p.box('reverse',side*.624,.414,2.172,.059,.014,.015,0,side*.12);
    }
  }
  ring.dispose();bezel.dispose();backing.dispose();
  const exhaustProfile=lod===2?[[.08,-.045],[.08,0],[.063,0]]:[[.067,-.088],[.081,-.036],[.081,-.006],[.077,0],[.066,0],[.062,-.010],[.060,-.083]];
  const tip=new THREE.LatheGeometry(exhaustProfile.map(([r,d])=>new THREE.Vector2(r,d)),segments);
  const bore=new THREE.CircleGeometry(.061,segments);
  for(const [x,y,z] of COBALT_EXHAUSTS){
    p.shape('metal',tip,x,y,z,1,1,1,Math.PI/2);
    p.shape('rubber',bore,x,y,z-.077);
  }
  tip.dispose();bore.dispose();
}

export function cobaltCoachwork(p:VehicleParts,lod:0|1|2):void {
  body(p,lod);cabin(p,lod);fascia(p,lod);lighting(p,lod);
  if(lod<2)for(const side of [-1,1]){
    const hood:Point[]=range(19).map(t=>{
      const [x,y,z]=crown(mix(-2.144,-1.074,t),side*mix(.39,.682,t));
      return [x,y+.003,z];
    });
    tube(p,'trim',hood,.0035,18,4);
    const door:Point[]=[[-.73,.96],[-.828,.69],[-.788,.24],[-.61,.105],[.013,.11],[.22,.20]].map(([z,t])=>{
      const [x,y,zz]=flank(p,z,t,side);return [x+side*.003,y,zz];
    });
    tube(p,'trim',door,.005,18,4);
    const [x,y,z]=flank(p,.198,.853,side);
    ellipsoid(p,'carbon',[x+side*.006,y,z],[.009,.014,.062],10);
  }
  p.group.userData.referenceModel={version:3,body:'Cobalt mid-engine coupe',frame:'metres, +Y up, -Z forward',lod};
}

// Five forged Y-spokes. Each fork shares a solid root and has a machined outer bevel.
export function cobaltSpokes(p:VehicleParts,face:number,side:number,r:number):void {
  for(let i=0;i<5;i++){
    const angle=2*Math.PI*i/5;
    for(const fork of [-1,1]){
      const stations=[[.14,0,.047],[.37,.034,.048],[.55,.048+fork*.085,.033],[.73,.07+fork*.149,.027]];
      const strips=stations.map(([rad,twist,width])=>{
        const a=angle+twist, c=Math.cos(a),s=Math.sin(a);
        return [-1,-.65,.65,1].map(offset=>[face+side*(.014*(1-Math.abs(offset))-.022*(1-rad)),c*rad*r-s*offset*width/2,s*rad*r+c*offset*width/2] as Point);
      });
      skin(p,'metal',strips,[side,0,0]);
    }
  }
}
