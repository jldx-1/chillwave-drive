import * as THREE from 'three';
import {describe,it,expect} from 'vitest';
import {ViewBatch} from '../src/drive/view-batch';
import {ViewCameras} from '../src/drive/view-cameras';

function camera(back=false) {
  const c=new THREE.PerspectiveCamera(60,1,.1,100);c.lookAt(0,0,back?10:-10);c.updateMatrixWorld();return c;
}
function submit(batch:ViewBatch,camera:THREE.PerspectiveCamera) {
  batch.updateMatrixWorld(true);
  batch.onBeforeRender({} as THREE.WebGLRenderer,new THREE.Scene(),camera,batch.geometry,batch.material,null!);
}
describe('camera-specific batched visibility',()=>{
  it('keeps shadow depth options live without submitting PBR lighting for the empty color proxy',()=>{
    const material=new THREE.MeshStandardMaterial({side:THREE.DoubleSide}),batch=new ViewBatch(new THREE.BoxGeometry(),material,8),root=new THREE.Group();
    root.add(batch);batch.castShadow=true;batch.place(new THREE.Matrix4().makeTranslation(0,0,-12));batch.place(new THREE.Matrix4().makeTranslation(0,0,15));root.updateMatrixWorld(true);
    const front=camera(),rear=camera(true);front.userData.viewBatchSlot=0;
    ViewBatch.prepare({}as THREE.WebGLRenderer,root,front,rear);
    const shadow=batch.children.find(o=>o.castShadow) as THREE.InstancedMesh;
    const proxy=shadow.material as THREE.MeshBasicMaterial;expect(proxy).toBeInstanceOf(THREE.MeshBasicMaterial);expect(proxy.side).toBe(material.side);
    material.alphaTest=.35;material.map=new THREE.Texture();material.clippingPlanes=[new THREE.Plane()];
    expect(proxy.alphaTest).toBe(.35);expect(proxy.map).toBe(material.map);expect(proxy.clippingPlanes).toBe(material.clippingPlanes);
    expect(shadow.count).toBe(1);shadow.onBeforeRender({}as THREE.WebGLRenderer,new THREE.Scene(),front,shadow.geometry,proxy,null!);expect(shadow.count).toBe(0);
    shadow.onBeforeShadow({}as THREE.WebGLRenderer,new THREE.Scene(),front,rear,shadow.geometry,proxy,null!);expect(shadow.count).toBe(1);
    expect(batch.visibleFor(front)).toBe(1);expect(batch.visibleFor(rear)).toBe(1);
    let disposed=false;proxy.addEventListener('dispose',()=>disposed=true);batch.dispose();expect(disposed).toBe(true);material.map.dispose();material.dispose();
  });
  it('builds separate command lists for front, rear and shadow views without changing transforms',()=>{
    const batch=new ViewBatch(new THREE.BoxGeometry(2,2,2),new THREE.MeshStandardMaterial(),8);
    const positions=[-12,-20,15,250];
    positions.forEach(z=>batch.place(new THREE.Matrix4().makeTranslation(0,0,z)));
    const front=camera(),rear=camera(true);
    submit(batch,front);expect(batch.visibleFor(front)).toBe(2);
    batch.onBeforeShadow({} as THREE.WebGLRenderer,new THREE.Scene(),front,rear,batch.geometry,batch.material,null!);
    expect(batch.visibleFor(rear)).toBe(1);
    submit(batch,front);expect(batch.visibleFor(front)).toBe(2);
    const matrix=new THREE.Matrix4();batch.getMatrixAt(2,matrix);expect(matrix.elements[14]).toBe(15);
    batch.activeCount=0;batch.place(new THREE.Matrix4().makeTranslation(0,0,-30));
    submit(batch,front);expect(batch.visibleFor(front)).toBe(1);
    expect(batch.instanceCount).toBe(4); // Reuse the allocated slots instead of growing each frame.
    batch.dispose();batch.material.dispose();
  });
  it('preserves visibility after an origin shift and retains rear-camera objects for preloading',()=>{
    const views=new ViewCameras(),front=camera(),rear=camera(true);
    views.capture([front]);expect(views.contains(0,0,-20,1)).toBe(true);expect(views.contains(0,0,40,1)).toBe(false);
    expect(views.projectedDiameter(0,0,-10,1)).toBeGreaterThan(views.projectedDiameter(0,0,-50,1));
    views.capture([front,rear]);expect(views.contains(0,0,40,1)).toBe(true);
    views.rebase(1000);expect(views.contains(0,0,980,1)).toBe(true);expect(views.contains(0,0,1040,1)).toBe(true);
  });
});


it('retains independent camera matrices and avoids uploading unchanged transforms',()=>{
  const batch=new ViewBatch(new THREE.BoxGeometry(2,2,2),new THREE.MeshStandardMaterial(),8),root=new THREE.Group();root.add(batch);
  for(const z of [-12,-20,15,250])batch.place(new THREE.Matrix4().makeTranslation(0,0,z));
  const front=camera(),rear=camera(true);front.userData.viewBatchSlot=0;rear.userData.viewBatchSlot=1;root.updateMatrixWorld(true);
  ViewBatch.prepare({}as THREE.WebGLRenderer,root,front);const first=batch.instanceMatrix,version=first.version;
  expect(first.array[14]).toBe(-12);expect(first.array[30]).toBe(-20);
  ViewBatch.prepare({}as THREE.WebGLRenderer,root,rear);const second=batch.instanceMatrix;expect(second).not.toBe(first);expect(second.array[14]).toBe(15);
  ViewBatch.prepare({}as THREE.WebGLRenderer,root,front);expect(batch.instanceMatrix).toBe(first);expect(first.version).toBe(version);
  const matrix=new THREE.Matrix4();batch.getMatrixAt(2,matrix);expect(matrix.elements[14]).toBe(15);expect(batch.matrix.equals(new THREE.Matrix4())).toBe(true);
  batch.dispose();batch.material.dispose();
});

it('culls narrow tower batches outside the view even when their height crosses a sphere plane',()=>{
  const geometry=new THREE.BoxGeometry(1,1,1),material=new THREE.MeshStandardMaterial();
  const batch=new ViewBatch(geometry,material,8),matrix=new THREE.Matrix4().makeScale(1,45,1);
  batch.place(matrix.setPosition(17,5,-15));batch.place(matrix.setPosition(0,5,-15));
  const front=camera();submit(batch,front);expect(batch.visibleFor(front)).toBe(1);
  batch.dispose();material.dispose();
});

it('submits a combined building caster only to the active shadow pass',()=>{
  const material=new THREE.MeshBasicMaterial(),batch=new ViewBatch(new THREE.BoxGeometry(),material,4);
  batch.castShadow=batch.shadowOnly=true;
  batch.place(new THREE.Matrix4().makeTranslation(0,0,12));batch.updateMatrixWorld(true);
  const front=camera(),shadow=camera(true);
  ViewBatch.prepare({}as THREE.WebGLRenderer,batch,front,shadow);
  expect(batch.visibleFor(front)).toBe(0);expect(batch.visibleFor(shadow)).toBe(1);
  expect(batch.children.filter(o=>o.visible&&o.castShadow)).toHaveLength(1);
  ViewBatch.prepare({}as THREE.WebGLRenderer,batch,front);
  expect(batch.children.some(o=>o.visible)).toBe(false);
  batch.dispose();material.dispose();
});
