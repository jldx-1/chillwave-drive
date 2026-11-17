import * as THREE from 'three';

interface Variant {material:THREE.MeshStandardMaterial;version:number}
interface Saved {mesh:THREE.Mesh|null;material:THREE.Material|THREE.Material[]|null}
interface Frame {saved:Saved[];count:number;synced:Set<THREE.Material>}
/** Retain renderer material state per camera/geometry path instead of invalidating it on every reflection. */
export class PassMaterials {
  private variants=new WeakMap<THREE.Material,Map<number,Variant>>();
  private originals=new WeakMap<THREE.Material,THREE.MeshStandardMaterial>();
  private frames:Frame[]=[];
  private depth=0;
  apply(root:THREE.Object3D,camera:THREE.Camera):void {
    const frame=this.frames[this.depth]??(this.frames[this.depth]={saved:[],count:0,synced:new Set()});this.depth++;
    const {saved,synced}=frame;
    const tag=camera.userData.viewBatchSlot,slot=typeof tag==='number'?tag:4;
    let key=slot*3;
    const replace=(material:THREE.Material):THREE.Material=>{
      const source=this.originals.get(material)??material;
      if(!(source instanceof THREE.MeshStandardMaterial))return material;
      let variants=this.variants.get(source);
      if(!variants){
        variants=new Map();this.variants.set(source,variants);
        source.addEventListener('dispose',()=>{for(const v of variants!.values())v.material.dispose();variants!.clear();});
      }
      let variant=variants.get(key);
      if(!variant){
        const clone=source.clone();
        clone.onBeforeCompile=(shader,renderer)=>source.onBeforeCompile.call(source,shader,renderer);
        clone.customProgramCacheKey=()=>source.customProgramCacheKey();
        variant={material:clone,version:source.version};variants.set(key,variant);this.originals.set(clone,source);
      }
      if(!synced.has(variant.material)){
        // Standard/physical copy retains current paint, glass, lamps and texture references.
        // Shader hooks stay attached; renderer-owned program/light state stays on the variant.
        variant.material.copy(source);Reflect.set(variant.material,'defines',Reflect.get(source,'defines'));
        if(variant.version!==source.version){variant.material.needsUpdate=true;variant.version=source.version;}
        synced.add(variant.material);
      }
      return variant.material;
    };
    root.traverseVisible(object=>{
      if(!(object instanceof THREE.Mesh))return;
      key=slot*3+((object as THREE.InstancedMesh).isInstancedMesh?1:(object as THREE.BatchedMesh).isBatchedMesh?2:0);
      const original=object.material;
      const material=Array.isArray(original)?original.map(replace):replace(original);
      if(material!==original){const entry=saved[frame.count]??(saved[frame.count]={mesh:null,material:null});entry.mesh=object;entry.material=original;frame.count++;object.material=material;}
    });
  }
  restore():void {
    if(!this.depth)return;
    const frame=this.frames[--this.depth];
    for(let i=frame.count-1;i>=0;i--){const entry=frame.saved[i];entry.mesh!.material=entry.material!;entry.mesh=null;entry.material=null;}
    frame.count=0;frame.synced.clear();
  }
  restoreAll():void {while(this.depth)this.restore();}
}
