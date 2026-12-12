import {expect,it} from 'vitest';
import * as THREE from 'three';
import {FoundryLight} from '../src/drive/foundry-light';
import {ViewBatch} from '../src/drive/view-batch';
import {behindSolid} from '../src/drive/procedural-city';
import {glazeGeometry} from '../src/drive/wet-surface';
import {road} from '../src/drive/road';

it('keeps the reflected detour stitched to the road and off the main carriageway',()=>{
  for(let variant=0;variant<3;variant++){
    const geometry=glazeGeometry(variant);
    const p=geometry.getAttribute('position'),side=geometry.getAttribute('roadSide');
    let branch=0;
    expect(side.count).toBe(p.count);
    for(let i=0;i<p.count;i++){
      if(Math.abs(side.getX(i))>5)continue;
      branch++;
      if(p.getX(i)<16.5||Math.abs(p.getZ(i))>.001)throw new Error('Unclipped reflection vertex');
      const s=p.getY(i);
      if(s===450)expect(p.getX(i)-side.getX(i)).toBeCloseTo(road.branchCenter(variant*1800+1250)!,4);
    }
    expect(branch).toBeGreaterThan(1000);
    geometry.dispose();
  }
});

it('tracks the working lights through rebase, reduced motion and subsequent districts',()=>{
  const light=new FoundryLight();
  light.update(2762,2000,17,false,true);
  expect(light.air.visible).toBe(true);
  expect(light.fixture.x).toBeCloseTo(road.branchCenter(2762)!);
  expect(light.fixture.w).toBe(1);
  light.update(3001,3000,20,true,true);
  expect(light.fixture.z).toBe(-50);
  expect(light.air.material.uniforms.clock.value).toBe(0);
  light.update(3500,3000,21,false,true);
  expect(light.fixture.w).toBe(0);
  expect(light.air.visible).toBe(false);
  light.update(4850,4000,22,false,true);
  expect(light.air.visible).toBe(false);
  light.update(8162,8000,23,false,true);
  expect(light.fixture.z).toBe(-162);
  expect(light.air.visible).toBe(true);
  light.air.geometry.dispose();light.air.material.dispose();light.air.dispose();
});

it('rejects only plots fully hidden by a concrete face, including in reverse',()=>{
  const eye=new THREE.Vector3(0,1,0);
  for(const sign of [-1,1]){
    const box=(z:number,height:number,x=0)=>new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(x,height/2,sign*z),new THREE.Vector3(6,height,4));
    const wall=box(15,15);
    expect(behindSolid(eye,box(33,16),wall)).toBe(true);
    expect(behindSolid(eye,box(33,16,6),wall)).toBe(false);
    expect(behindSolid(eye,box(33,42),wall)).toBe(false);
    expect(behindSolid(eye,box(8,5),wall)).toBe(false);
    expect(behindSolid(new THREE.Vector3(0,-2,0),box(33,16),wall)).toBe(false);
  }
});

it('skips only back-facing triangles of every visible plot and restores full shadow ranges',()=>{
  const batch=new ViewBatch(new THREE.BoxGeometry(4,12,4,6,6,6),new THREE.MeshStandardMaterial());
  batch.optimizePlotFaces();
  const root=new THREE.Group();root.add(batch);
  const poses=[new THREE.Matrix4().makeScale(1,2,1).setPosition(-3,10,-24),new THREE.Matrix4().makeTranslation(3,0,-10)];
  for(const pose of poses)batch.place(pose);
  const camera=new THREE.PerspectiveCamera(85,2,.1,100);
  camera.userData.viewBatchSlot=0;
  const sun=new THREE.OrthographicCamera(-60,60,60,-60,.1,100);
  batch.castShadow=true;
  ViewBatch.prepare({} as THREE.WebGLRenderer,root,camera,sun);
  expect(batch.visibleFor(camera)).toBe(2);
  const [view,shadow]=batch.children as THREE.InstancedMesh[];
  expect(shadow.geometry.drawRange.count).toBe(Infinity);
  const g=view.geometry,range=g.drawRange,p=g.getAttribute('position'),idx=g.index!;
  expect(range.count).toBeLessThan(idx.count);
  const triangle=new THREE.Triangle();
  for(const pose of poses){
    const eye=new THREE.Vector3().applyMatrix4(pose.clone().invert());
    for(let i=0;i<idx.count;i+=3){
      if(i>=range.start&&i<range.start+range.count)continue;
      triangle.a.fromBufferAttribute(p,idx.getX(i));
      triangle.b.fromBufferAttribute(p,idx.getX(i+1));
      triangle.c.fromBufferAttribute(p,idx.getX(i+2));
      expect(triangle.getPlane(new THREE.Plane()).distanceToPoint(eye)).toBeLessThan(0);
    }
  }
  batch.dispose();batch.material.dispose();
});
