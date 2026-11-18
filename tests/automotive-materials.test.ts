import * as THREE from 'three';
import {describe,it,expect} from 'vitest';
import {buildPlayerCar,rigCanonicalPlayer} from '../src/drive/car-asset';
import {cyberPlayerPrefab,cyberPrefab} from '../src/drive/cyber-prefabs';
import {rigFleetCar,animateFleetRig,disposeFleetRig} from '../src/drive/fleet-asset';
import {fleetRenderSource,fleetSurfaceMaterial} from '../src/drive/fleet-surfaces';
import {VEHICLE_LAMPS} from '../src/drive/lamp-levels';

describe('automotive finishes and visible lighting',()=>{
  it('batches rigid wheel surfaces with their original colors, emission, roughness and metalness',()=>{
    const source=cyberPrefab('nebula'),renderSource=fleetRenderSource(source);
    expect(fleetRenderSource(source)).toBe(renderSource);
    const spin=source.getObjectByName('Spin')!, rendered=renderSource.getObjectByName('Spin')!;
    const parts=spin.children as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>[];
    const mesh=rendered.children[0] as THREE.Mesh<THREE.BufferGeometry,THREE.MeshPhysicalMaterial>;
    expect(parts.length).toBeGreaterThan(3);expect(rendered.children.length).toBe(1);
    expect(mesh.material).toBe(fleetSurfaceMaterial);
    const attr=mesh.geometry.attributes;
    let offset=0,indices=0;
    for(const part of parts) {
      const m=part.material;
      expect(attr.color.getX(offset)).toBeCloseTo(m.color.r);
      expect(attr.surfaceFinish.getX(offset)).toBeCloseTo(m.roughness);
      expect(attr.surfaceFinish.getY(offset)).toBeCloseTo(m.metalness);
      expect(attr.surfaceEmission.getZ(offset)).toBeCloseTo(m.emissive.b*m.emissiveIntensity);
      offset+=part.geometry.attributes.position.count;indices+=part.geometry.index!.count;
    }
    expect(offset).toBe(attr.position.count);expect(indices).toBe(mesh.geometry.index?.count);
    const rig=rigFleetCar(renderSource,'nebula','#00a8d6');
    expect((rig.spins[0].children[0] as THREE.Mesh).material).toBe(mesh.material);
    expect(rig.unique).not.toContain(mesh.material);disposeFleetRig(rig);
  });
  it('shares unchanged finishes while keeping paint and animated lamps independent through recycling',()=>{
    const source=cyberPrefab('nebula'),a=rigFleetCar(source,'nebula','#00a8d6'),b=rigFleetCar(source,'nebula','#ff7733');
    const surface=(group:THREE.Group,role:string)=>{let material:THREE.Material|undefined;group.traverse(o=>{if(o instanceof THREE.Mesh&&!Array.isArray(o.material)&&o.material.userData.vehicleRole===role)material=o.material;});return material!;};
    const trim=surface(a.group,'trim');expect(trim).toBe(surface(b.group,'trim'));expect(a.unique).not.toContain(trim);
    expect(a.paint[0]).not.toBe(b.paint[0]);expect(a.paint[0].color.equals(b.paint[0].color)).toBe(false);
    expect(a.lamps.brake[0]).not.toBe(b.lamps.brake[0]);
    animateFleetRig(a,.1,.1,15,.2,true,false);expect(a.lamps.brake[0].emissiveIntensity).toBe(VEHICLE_LAMPS.brake);expect(b.lamps.brake[0].emissiveIntensity).toBe(VEHICLE_LAMPS.tail);
    let disposed=false;trim.addEventListener('dispose',()=>disposed=true);disposeFleetRig(a);expect(disposed).toBe(false);
    const replacement=rigFleetCar(source,'nebula','#ffffff');expect(surface(replacement.group,'trim')).toBe(trim);disposeFleetRig(b);disposeFleetRig(replacement);expect(disposed).toBe(false);
  });
  it('keeps layered paint, glass and alloy physically distinct on independent rigs',()=>{
    const rig=rigFleetCar(cyberPrefab('nebula'),'nebula','#00a8d6');
    const materials:THREE.Material[]=[];rig.group.traverse(o=>{if(o instanceof THREE.Mesh)materials.push(...(Array.isArray(o.material)?o.material:[o.material]));});
    expect(rig.paint.every(m=>m.clearcoat>.9&&m.roughness<.3&&m.metalness<.7)).toBe(true);
    const glass=materials.find(m=>m.userData.vehicleRole==='glass') as THREE.MeshPhysicalMaterial;
    const alloy=materials.find(m=>m.userData.vehicleRole==='metal') as THREE.MeshPhysicalMaterial;
    expect(glass.metalness).toBeLessThan(.2);expect(glass.roughness).toBeLessThan(.1);
    expect(alloy.metalness).toBeGreaterThan(.85);
    const accent=materials.find(m=>m.userData.vehicleRole==='accent') as THREE.MeshStandardMaterial;
    expect(accent.emissiveIntensity).toBeGreaterThan(2);
    expect(VEHICLE_LAMPS.brake).toBeGreaterThan(VEHICLE_LAMPS.tail*2);
    disposeFleetRig(rig);
  });
  it('draws each playable wheel in one batch and keeps its shared finish alive across drives',async()=>{
    const first=await buildPlayerCar('#0737a2'),second=await buildPlayerCar('#224477');
    for(const spin of [...first.spins,...second.spins]){
      expect(spin.children).toHaveLength(1);
      expect((spin.children[0] as THREE.Mesh).material).toBe(fleetSurfaceMaterial);
    }
    for(const rig of [first,second]){
      expect(rig.unique).not.toContain(fleetSurfaceMaterial);
      expect(rig.windows.every(m=>m.forceSinglePass)).toBe(true);
      rig.unique.forEach(m=>m.dispose());
    }
  });
  it('preserves player damage and wet paint hooks alongside the metallic finish',()=>{
    const rig=rigCanonicalPlayer(cyberPlayerPrefab(),'#00a8d6');
    const shader={uniforms:{},vertexShader:THREE.ShaderLib.physical.vertexShader,fragmentShader:THREE.ShaderLib.physical.fragmentShader};
    rig.paint[0].onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms,{} as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('damageAmount');
    expect(shader.fragmentShader).toContain('roughnessFactor=mix');
    expect(shader.fragmentShader).toContain('finishAA');
    expect(rig.windows.every(m=>m.transparent&&m.metalness<.2)).toBe(true);
    rig.unique.forEach(m=>m.dispose());
  });
});
