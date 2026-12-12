import * as THREE from 'three';

// Reorder opaque triangles once. A common camera-side interval then skips
// whole runs of back faces before vertex shading, with no extra draw calls.
function faceRanges(geometry:THREE.BufferGeometry) {
  const index=geometry.index!,p=geometry.getAttribute('position');
  const back:number[]=[],middle:number[]=[],top:number[]=[];
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    const x=p.getX(a),y=p.getY(a),z=p.getZ(a);
    const dx=p.getX(b)-x,dy=p.getY(b)-y,dz=p.getZ(b)-z;
    const ex=p.getX(c)-x,ey=p.getY(c)-y,ez=p.getZ(c)-z;
    if(dz===0 && ez===0 && dx*ey-dy*ex<0)back.push(i);
    else if(dy===0 && ey===0 && dz*ex-dx*ez>0)top.push(i);
    else middle.push(i);
  }
  const z=(i:number)=>p.getZ(index.getX(i)),y=(i:number)=>p.getY(index.getX(i));
  back.sort((a,b)=>z(a)-z(b));top.sort((a,b)=>y(a)-y(b));
  const planes={back:Float32Array.from(back,z),top:Float32Array.from(top,y)};
  const ordered=index.array.slice();
  let at=0;
  for(const list of [back,middle,top])for(const i of list){
    ordered[at++]=index.getX(i);ordered[at++]=index.getX(i+1);ordered[at++]=index.getX(i+2);
  }
  index.array.set(ordered);
  return planes;
}
function lowerBound(planes:Float32Array,value:number):number {
  let a=0,b=planes.length;
  while(a<b){
    const mid=(a+b)>>>1;
    if(planes[mid]<value)a=mid+1;
    else b=mid;
  }
  return a;
}

interface CameraView {mesh:THREE.InstancedMesh<THREE.BufferGeometry,THREE.Material>;ids:Int32Array;count:number;capacity:number;revision:number}
/** Sibling batches share a parent transform. Reuse the six clip planes for
 * that whole run of buildings, independently for the color and shadow passes. */
class BatchFrustum {
  readonly frustum=new THREE.Frustum();
  readonly view=new THREE.Matrix4();
  private clip=new THREE.Matrix4();
  private lastWorld=new THREE.Matrix4();
  private valid=false;
  reset():void {this.valid=false;}
  update(camera:THREE.Camera,world:THREE.Matrix4):void {
    if(this.valid && this.lastWorld.equals(world))return;
    this.lastWorld.copy(world);this.valid=true;
    this.view.multiplyMatrices(camera.matrixWorldInverse,world);
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix,this.view));
  }
}

/** Camera-specific native instancing. Geometry attributes are shared; matrices and VAOs remain independent per pass. */
export class ViewBatch extends THREE.Group {
  readonly geometry:THREE.BufferGeometry;
  material:THREE.Material;
  shadowOnly=false;
  readonly hiddenPlots:Uint8Array;
  boundingSphere:THREE.Sphere|null=null;
  boundingBox:THREE.Box3|null=null;
  private used=0;private allocated=0;private revision=0;
  private transforms:Float32Array;
  private bounds:Float32Array;
  private sourceSphere:THREE.Sphere;
  private halfSize=new THREE.Vector3();
  private extents:Float32Array;
  private records:{index:number;z:number}[]=[];
  private list:{index:number;z:number}[]=[];
  private submissions=new WeakMap<THREE.Camera,number>();
  private views=new Map<number,CameraView>();
  private current:CameraView;
  private shadowMaterial?:THREE.MeshBasicMaterial;
  private static colorFrustum=new BatchFrustum();
  private static shadowFrustum=new BatchFrustum();
  private ranges?:ReturnType<typeof faceRanges>;
  /** Only axis-aligned plots with positive scales, opaque and undisplaced. */
  optimizePlotFaces():void {
    const m=this.material;
    if(m instanceof THREE.MeshStandardMaterial && !m.transparent && !m.displacementMap &&
       m.side===THREE.FrontSide && this.geometry.index && this.geometry.index.count>=900)
      this.ranges=faceRanges(this.geometry);
  }
  private directFrustum=new BatchFrustum();
  private sphere=new THREE.Sphere();private scratchMatrix=new THREE.Matrix4();private box=new THREE.Box3();
  constructor(geometry:THREE.BufferGeometry,material:THREE.Material,readonly maxInstanceCount=256) {
    super();this.hiddenPlots=new Uint8Array(maxInstanceCount);this.geometry=geometry.clone();geometry.dispose();this.material=material;
    this.geometry.computeBoundingSphere();this.geometry.computeBoundingBox();this.sourceSphere=this.geometry.boundingSphere!.clone();
    this.geometry.boundingBox!.getSize(this.halfSize).multiplyScalar(.5);
    this.extents=new Float32Array(maxInstanceCount*3);
    this.transforms=new Float32Array(maxInstanceCount*16);this.bounds=new Float32Array(maxInstanceCount*4);
    for(let i=0;i<maxInstanceCount;i++)new THREE.Matrix4().toArray(this.transforms,i*16);
    this.frustumCulled=false;this.current=this.createView(0);
  }
  static prepare(_renderer:THREE.WebGLRenderer,root:THREE.Object3D,camera?:THREE.Camera,shadowCamera?:THREE.Camera):void {
    if(!camera)return;
    this.colorFrustum.reset();this.shadowFrustum.reset();
    root.traverseVisible(object=>{
      if(!(object instanceof ViewBatch))return;
      object.views.forEach(view=>{view.mesh.visible=false;});
      if(!object.used){object.submissions.set(camera,0);return;}
      if(!object.shadowOnly){
        const color=object.select(camera,undefined,this.colorFrustum);
        color.mesh.visible=color.count>0;color.mesh.receiveShadow=object.receiveShadow;color.mesh.castShadow=false;
      }
      if(shadowCamera&&object.castShadow) {
        const shadow=object.select(shadowCamera,5,this.shadowFrustum);shadow.mesh.visible=shadow.count>0;shadow.mesh.castShadow=true;
      }
    });
  }
  private createView(key:number):CameraView {
    const geometry=new THREE.BufferGeometry();
    for(const [name,attribute] of Object.entries(this.geometry.attributes))geometry.setAttribute(name,attribute);
    geometry.setIndex(this.geometry.index);geometry.boundingBox=this.geometry.boundingBox;geometry.boundingSphere=this.geometry.boundingSphere;
    const mesh=new THREE.InstancedMesh(geometry,this.material,Math.min(4,this.maxInstanceCount));
    mesh.count=0;mesh.visible=false;mesh.frustumCulled=false;mesh.matrixAutoUpdate=false;mesh.matrixWorldAutoUpdate=false;
    const view:CameraView={mesh,ids:new Int32Array(this.maxInstanceCount),count:-1,capacity:Math.min(4,this.maxInstanceCount),revision:-1};
    if(key===5){mesh.onBeforeRender=()=>{mesh.count=0;};mesh.onBeforeShadow=()=>{mesh.count=view.count;};}
    this.views.set(key,view);this.add(mesh);return view;
  }
  private shadowOnlyMaterial():THREE.MeshBasicMaterial {
    if(!this.shadowMaterial){
      const proxy=new THREE.MeshBasicMaterial({fog:false,toneMapped:false});
      proxy.name='shadow-only-proxy';
      // The color pass has zero instances. Forward every option consumed by Three's depth-material
      // builder, while avoiding PBR/light-program setup for this otherwise empty color submission.
      for(const name of ['visible','side','shadowSide','wireframe','alphaMap','alphaTest','alphaToCoverage','map','clipShadows','clippingPlanes','clipIntersection','displacementMap','displacementScale','displacementBias','wireframeLinewidth','linewidth'])
        Object.defineProperty(proxy,name,{configurable:true,get:()=>Reflect.get(this.material,name)});
      this.shadowMaterial=proxy;
    }
    return this.shadowMaterial;
  }
  get instanceMatrix():THREE.InstancedBufferAttribute{return this.current.mesh.instanceMatrix;}
  invalidateGPU():void {for(const view of this.views.values()){view.revision=-1;view.mesh.instanceMatrix.needsUpdate=true;}}
  get instanceCount():number{return this.allocated;}
  get activeCount():number{return this.used;}
  set activeCount(value:number) {
    if(value<0||value>this.maxInstanceCount||!Number.isInteger(value))throw new RangeError('City batch capacity exceeded');
    while(this.allocated<value){const index=this.allocated++;this.records.push({index,z:0});this.cacheBounds(index);}
    this.used=value;
  }
  setMatrixAt(index:number,matrix:THREE.Matrix4):void {
    if(index<0||index>=this.maxInstanceCount)throw new RangeError('Invalid instance index');
    matrix.toArray(this.transforms,index*16);this.cacheBounds(index);this.revision++;
  }
  getMatrixAt(index:number,matrix:THREE.Matrix4):void {matrix.fromArray(this.transforms,index*16);}
  private cacheBounds(index:number):void {
    this.scratchMatrix.fromArray(this.transforms,index*16);this.sphere.copy(this.sourceSphere).applyMatrix4(this.scratchMatrix);
    // Three centers its static bounding sphere on the local AABB. Transform its
    // half-extents once per placement, including rotations and uneven plot scales.
    const m=this.scratchMatrix.elements,h=this.halfSize;
    for(let axis=0;axis<3;axis++)
      this.extents[index*3+axis]=(Math.abs(m[axis])*h.x+Math.abs(m[axis+4])*h.y+Math.abs(m[axis+8])*h.z)*1.000001+.0001;
    const at=index*4;this.bounds[at]=this.sphere.center.x;this.bounds[at+1]=this.sphere.center.y;this.bounds[at+2]=this.sphere.center.z;this.bounds[at+3]=this.sphere.radius*1.000001;
  }
  place(matrix:THREE.Matrix4):void {const index=this.used;this.activeCount=index+1;this.setMatrixAt(index,matrix);}
  visibleFor(camera:THREE.Camera):number{return this.submissions.get(camera)??0;}
  override onBeforeRender(...args:Parameters<THREE.Object3D['onBeforeRender']>):void {this.select(args[2]);}
  override onBeforeShadow(...args:Parameters<THREE.Object3D['onBeforeShadow']>):void {this.select(args[3],5);}
  private select(camera:THREE.Camera,forcedKey?:number,shared?:BatchFrustum):CameraView {
    const tag=camera.userData.viewBatchSlot,key=forcedKey??(typeof tag==='number'&&tag>=0&&tag<4?tag:4);
    const view=this.views.get(key)??this.createView(key);this.current=view;
    const clip=shared??this.directFrustum;
    if(!shared)clip.reset();
    clip.update(camera,this.matrixWorld);
    const matrix=clip.view.elements;this.list.length=0;
    instances: for(let i=0;i<this.used;i++) {
      if(key!==5&&this.hiddenPlots[i])continue;
      const at=i*4,x=this.bounds[at],y=this.bounds[at+1],z=this.bounds[at+2],radius=this.bounds[at+3];
      const offset=i*3,ex=this.extents[offset],ey=this.extents[offset+1],ez=this.extents[offset+2];
      for(const plane of clip.frustum.planes){
        const n=plane.normal,d=x*n.x+y*n.y+z*n.z+plane.constant;
        if(d < -radius || (d<0 && -d>Math.abs(n.x)*ex+Math.abs(n.y)*ey+Math.abs(n.z)*ez))continue instances;
      }
      const record=this.records[i];record.z=-(matrix[2]*x+matrix[6]*y+matrix[10]*z+matrix[14]);this.list.push(record);
    }
    if(this.ranges && key!==5 && this.list.length && camera instanceof THREE.PerspectiveCamera){
      // All procedural buildings share a translation-only parent. Use the
      // least restrictive cut over every submitted instance, per pass.
      const eyeY=camera.matrixWorld.elements[13]-this.matrixWorld.elements[13];
      const eyeZ=camera.matrixWorld.elements[14]-this.matrixWorld.elements[14];
      let maxY=-Infinity,minZ=Infinity;
      for(const item of this.list){
        const k=item.index*16;
        maxY=Math.max(maxY,(eyeY-this.transforms[k+13])/this.transforms[k+5]);
        minZ=Math.min(minZ,(eyeZ-this.transforms[k+14])/this.transforms[k+10]);
      }
      const {back,top}=this.ranges;
      const first=lowerBound(back,minZ-.01)*3;
      const last=this.geometry.index!.count-(top.length-lowerBound(top,maxY+.01))*3;
      view.mesh.geometry.setDrawRange(first,last-first);
    }else view.mesh.geometry.setDrawRange(0,Infinity);
    this.list.sort(this.material.transparent?(a,b)=>b.z-a.z:(a,b)=>a.z-b.z);
    this.submissions.set(camera,this.list.length);view.mesh.matrixWorld.copy(this.matrixWorld);view.mesh.material=key===5?this.shadowOnlyMaterial():this.material;
    let changed=view.revision!==this.revision||view.count!==this.list.length;
    if(!changed)for(let i=0;i<this.list.length;i++)if(view.ids[i]!==this.list[i].index){changed=true;break;}
    if(changed) {
      if(this.list.length>view.capacity) {
        view.capacity=Math.min(this.maxInstanceCount,2**Math.ceil(Math.log2(this.list.length)));
        view.mesh.dispose();view.mesh.instanceMatrix=new THREE.InstancedBufferAttribute(new Float32Array(view.capacity*16),16).setUsage(THREE.DynamicDrawUsage);
      }
      const output=view.mesh.instanceMatrix.array;
      for(let i=0;i<this.list.length;i++) {
        const index=this.list[i].index,from=index*16,to=i*16;view.ids[i]=index;
        for(let k=0;k<16;k++)output[to+k]=this.transforms[from+k];
      }
      view.count=this.list.length;view.revision=this.revision;view.mesh.instanceMatrix.clearUpdateRanges();
      view.mesh.instanceMatrix.addUpdateRange(0,view.count*16);view.mesh.instanceMatrix.needsUpdate=true;view.mesh.boundingSphere=null;view.mesh.boundingBox=null;
    }
    view.mesh.count=view.count;return view;
  }
  computeBoundingSphere():void {
    this.boundingSphere??=new THREE.Sphere();this.boundingSphere.makeEmpty();
    for(let i=0;i<this.used;i++){const at=i*4;this.sphere.center.set(this.bounds[at],this.bounds[at+1],this.bounds[at+2]);this.sphere.radius=this.bounds[at+3];this.boundingSphere.union(this.sphere);}
  }
  computeBoundingBox():void {
    this.boundingBox??=new THREE.Box3();this.boundingBox.makeEmpty();
    for(let i=0;i<this.used;i++){this.getMatrixAt(i,this.scratchMatrix);this.box.copy(this.geometry.boundingBox!).applyMatrix4(this.scratchMatrix);this.boundingBox.union(this.box);}
  }
  dispose():this {for(const view of this.views.values()){view.mesh.dispose();view.mesh.geometry.dispose();}this.views.clear();this.shadowMaterial?.dispose();this.geometry.dispose();this.clear();return this;}
}
