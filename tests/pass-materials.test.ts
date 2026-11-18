import * as THREE from 'three';
import {it,expect,vi} from 'vitest';
import {PassMaterials} from '../src/drive/pass-materials';

it('retains independent camera/geometry state and restores original materials after nested reflections',()=>{
  const passes=new PassMaterials(),source=new THREE.MeshPhysicalMaterial({color:'#35aacd',roughness:.24,clearcoat:1}),root=new THREE.Group();
  const geometry=new THREE.BoxGeometry(),mesh=new THREE.Mesh(geometry,source),instances=new THREE.InstancedMesh(geometry,source,2);root.add(mesh,instances);
  const main=new THREE.PerspectiveCamera(),reflection=new THREE.PerspectiveCamera();main.userData.viewBatchSlot=0;reflection.userData.viewBatchSlot=2;
  const compile=vi.fn();source.onBeforeCompile=compile;source.customProgramCacheKey=()=>'custom-finish';Reflect.set(source,'defines',{SURFACE:3});
  passes.apply(root,main);const first=mesh.material,instanced=instances.material;
  expect(first).not.toBe(source);expect(instanced).not.toBe(first);expect(first.color.equals(source.color)).toBe(true);expect(first.clearcoat).toBe(1);
  passes.apply(root,reflection);expect(mesh.material).not.toBe(first);const reflected=mesh.material;
  passes.restore();expect(mesh.material).toBe(first);expect(instances.material).toBe(instanced);
  passes.restore();expect(mesh.material).toBe(source);expect(instances.material).toBe(source);
  // Uniform-only edits do not bump Material.version.
  source.roughness=.68;source.clearcoatRoughness=.42;source.emissive.set('#ad2172');
  expect(first.roughness).toBe(.68);expect(reflected.clearcoatRoughness).toBe(.42);
  expect(first.emissive.equals(source.emissive)).toBe(true);
  source.color.set('#ff3344');source.emissiveIntensity=4;source.opacity=.4;source.needsUpdate=true;
  passes.apply(root,main);expect(mesh.material).toBe(first);expect(first.color.equals(source.color)).toBe(true);expect(first.emissiveIntensity).toBe(4);expect(first.opacity).toBe(.4);expect(first.version).toBeGreaterThan(0);expect(Reflect.get(first,'defines')).toEqual({SURFACE:3});
  first.onBeforeCompile({}as THREE.WebGLProgramParametersWithUniforms,{}as THREE.WebGLRenderer);expect(compile).toHaveBeenCalledOnce();expect(first.customProgramCacheKey()).toBe('custom-finish');
  passes.restoreAll();expect(mesh.material).toBe(source);
  const disposed=[first,instanced,reflected].map(material=>{const spy=vi.fn();material.addEventListener('dispose',spy);return spy;});source.dispose();disposed.forEach(spy=>expect(spy).toHaveBeenCalledOnce());geometry.dispose();instances.dispose();
});

it('leaves unlit effects unchanged and safely unwinds an interrupted render',()=>{
  const passes=new PassMaterials(),scene=new THREE.Scene(),geometry=new THREE.BoxGeometry(),physical=new THREE.MeshStandardMaterial(),unlit=new THREE.ShaderMaterial();
  const mesh=new THREE.Mesh(geometry,[physical,unlit]);scene.add(mesh);
  try{passes.apply(scene,new THREE.PerspectiveCamera());expect(mesh.material[1]).toBe(unlit);throw new Error('interrupted');}catch{}finally{passes.restoreAll();}
  expect(mesh.material).toEqual([physical,unlit]);physical.dispose();unlit.dispose();geometry.dispose();
});
