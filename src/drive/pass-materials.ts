import * as THREE from 'three';

interface Saved {mesh:THREE.Mesh|null;material:THREE.Material|THREE.Material[]|null}
interface Frame {saved:Saved[];count:number}
/** Retain renderer material state per camera/geometry path instead of invalidating it on every reflection. */
export class PassMaterials {
  private variants=new WeakMap<THREE.Material,Map<number,THREE.MeshStandardMaterial>>();
  private originals=new WeakMap<THREE.Material,THREE.MeshStandardMaterial>();
  private frames:Frame[]=[];
  private depth=0;
  apply(root:THREE.Object3D,camera:THREE.Camera):void {
    const frame=this.frames[this.depth]??(this.frames[this.depth]={saved:[],count:0});this.depth++;
    const {saved}=frame;
    const tag=camera.userData.viewBatchSlot,slot=typeof tag==='number'?tag:4;
    let key=slot*3;
    const replace=(material:THREE.Material):THREE.Material=>{
      const source=this.originals.get(material)??material;
      if(!(source instanceof THREE.MeshStandardMaterial))return material;
      let variants=this.variants.get(source);
      if(!variants){
        variants=new Map();this.variants.set(source,variants);
        source.addEventListener('dispose',()=>{for(const v of variants!.values())v.dispose();variants!.clear();});
      }
      let variant=variants.get(key);
      if(!variant){
        // Three keeps program and light state per material identity. Read all appearance
        // fields from the live source, including animated uniforms, without copying its
        // maps, clipping planes and userData for every mirror and reflection pass.
        const identity=new THREE.Material();
        let localVersion=0,localSide:THREE.Side|undefined;
        const view:THREE.MeshStandardMaterial=Object.create(source,{
          id:{value:Reflect.get(identity,'id')}, uuid:{value:identity.uuid},
          // Three flips transparent glazing for front/back draws and increments
          // its version. Keep those temporary writes private to this pass.
          side:{get:()=>localSide??source.side,set:(side:THREE.Side)=>{localSide=side===source.side?undefined:side;}},
          version:{get:()=>localVersion+source.version,set:(v:number)=>{localVersion=v-source.version;}},
          _listeners:{value:undefined,writable:true},
        });
        variants.set(key,view);this.originals.set(view,source);variant=view;
      }
      return variant;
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
    frame.count=0;
  }
  restoreAll():void {while(this.depth)this.restore();}
}
