import * as THREE from 'three';
import {it,expect,vi} from 'vitest';
import {withSceneMatrices,freezeMeshTransforms} from '../src/drive/matrix-updates';

it('updates the world pose once for multiple views and restores automatic updates after errors',()=>{
  const scene=new THREE.Scene(),car=new THREE.Group();car.position.set(3,2,8);scene.add(car);
  const update=vi.spyOn(scene,'updateMatrixWorld');
  const renderView=()=>{if(scene.matrixWorldAutoUpdate)scene.updateMatrixWorld();expect(car.matrixWorld.elements.slice(12,15)).toEqual([3,2,8]);};
  withSceneMatrices(scene,()=>{expect(scene.matrixWorldAutoUpdate).toBe(false);renderView();renderView();renderView();});
  expect(update).toHaveBeenCalledTimes(1);expect(scene.matrixWorldAutoUpdate).toBe(true);
  expect(()=>withSceneMatrices(scene,()=>{throw new Error('render failed');})).toThrow('render failed');expect(scene.matrixWorldAutoUpdate).toBe(true);
  scene.matrixWorldAutoUpdate=false;withSceneMatrices(scene,()=>{});expect(scene.matrixWorldAutoUpdate).toBe(false);
});

it('retains baked part transforms while animated pivots and explicitly animated meshes continue moving',()=>{
  const root=new THREE.Group(),pivot=new THREE.Group(),geometry=new THREE.BoxGeometry(),material=new THREE.MeshBasicMaterial();
  const rigid=new THREE.Mesh(geometry,material),animated=new THREE.Mesh(geometry,material),manual=new THREE.Mesh(geometry,material);rigid.position.set(2,.4,1);rigid.rotation.z=.2;rigid.scale.set(2,1,1);pivot.add(rigid);root.add(pivot,animated,manual);
  manual.matrixAutoUpdate=false;manual.matrix.makeTranslation(3,2,1);manual.position.x=99;const authored=manual.matrix.clone();
  root.updateMatrixWorld(true);const before=rigid.matrixWorld.clone(),local=rigid.matrix.clone();
  freezeMeshTransforms(root,[animated]);expect(rigid.matrixAutoUpdate).toBe(false);expect(pivot.matrixAutoUpdate).toBe(true);expect(animated.matrixAutoUpdate).toBe(true);expect(manual.matrix.equals(authored)).toBe(true);
  const compose=vi.spyOn(rigid,'updateMatrix');root.updateMatrixWorld(true);expect(rigid.matrixWorld.equals(before)).toBe(true);
  pivot.rotation.y=.7;animated.position.x=4;root.updateMatrixWorld(true);
  expect(rigid.matrix.equals(local)).toBe(true);expect(rigid.matrixWorld.equals(before)).toBe(false);expect(rigid.matrixWorld.equals(pivot.matrixWorld.clone().multiply(local))).toBe(true);expect(animated.matrixWorld.elements[12]).toBe(4);expect(compose).not.toHaveBeenCalled();
  geometry.dispose();material.dispose();
});
