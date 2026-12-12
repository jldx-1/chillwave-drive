import * as THREE from 'three';
import {road} from './road';
import {UrbanBatch} from './world-geometry';

/** The same clipped asphalt footprint shares one planar reflection capture.
 * Branch coordinates are local to the exit. Only the shader offset changes as we drive. */
export function glazeGeometry(variant:number):THREE.BufferGeometry {
  const exit=road.interval*variant+road.exitAt;
  const batch=new UrbanBatch(),material=new THREE.MeshBasicMaterial();
  batch.ribbon(material,[-3000,3000].map(s=>({x:0,z:-s,tx:0,tz:-1,s,width:33})),0,-Infinity,true);
  const branch=[];
  for(let s=0;s<=road.detourLength;s+=2){
    const p=road.sampleDetour(exit+s)!;
    branch.push({x:p.x,z:-s,tx:p.tangentX,tz:-p.tangentS,s,width:p.width});
  }
  batch.ribbon(material,branch,0,16.5,true);
  const geometry=(batch.build().children[0] as THREE.Mesh).geometry;
  material.dispose();
  // Reflector expects an XY plane facing +Z.
  return geometry.rotateX(Math.PI/2);
}

/** Coarse drainage bands also drive tire spray, independent of frame rate. */
export function roadWater(x:number,s:number):number {
  return .5+.5*Math.cos(s*.19+x*.47);
}

/** Shared world-space wetness field for PBR asphalt and its reflection glaze. No time input. */
export const wetSurfaceGLSL = `
float wetHash(vec2 p) { p=fract(p*vec2(.1031,.11369)); p+=dot(p,p.yx+19.19); return fract(p.x*p.y); }
float wetNoise(vec2 p) {
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(wetHash(i),wetHash(i+vec2(1.,0.)),f.x),mix(wetHash(i+vec2(0.,1.)),wetHash(i+vec2(1.)),f.x),f.y);
}
// x = surface saturation, y = irregular standing water, z = physical roughness.
vec3 roadWetState(vec2 p,float crossRoad) {
  float broad=wetNoise(p*vec2(.17,.065));
  float detail=wetNoise(p*vec2(.47,.23)+vec2(18.,32.));
  float branch=smoothstep(16.5,19.,p.x);
  float curb=mix(smoothstep(13.8,16.4,abs(p.x)),smoothstep(3.3,4.75,abs(crossRoad)),branch);
  float lane=mix(abs(p.x)-2.9,crossRoad,branch);
  float tire=abs(mod(lane+1.8,3.6)-1.8)-.80;
  float wheelWear=exp(-tire*tire*15.);
  float drainage=.5+.5*cos(p.y*.19+p.x*.47);
  float puddle=smoothstep(.52,.77,broad*.64+detail*.23+drainage*.13+curb*.20-wheelWear*.11);
  float saturation=.38+.43*broad+.13*drainage-.12*wheelWear;
  float rough=mix(.32+.24*(1.-detail)+.075*wheelWear,.055+.065*detail,puddle);
  return vec3(saturation,puddle,rough);
}
`;
