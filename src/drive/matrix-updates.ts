import * as THREE from 'three';

/** All views in a frame share the same world pose; cameras and camera-relative effects update themselves. */
export function withSceneMatrices<T>(scene:THREE.Scene,render:()=>T):T {
  const automatic=scene.matrixWorldAutoUpdate;
  try {
    scene.updateMatrixWorld();
    scene.matrixWorldAutoUpdate=false;
    return render();
  } finally {scene.matrixWorldAutoUpdate=automatic;}
}

/** Bake rigid parts' local transforms once. Animated pivots still propagate their world transforms. */
export function freezeMeshTransforms(root:THREE.Object3D,animated:readonly THREE.Object3D[]):void {
  const moving=new Set(animated);
  root.traverse(object=>{
    if(object instanceof THREE.Mesh&&!moving.has(object)&&object.matrixAutoUpdate){object.updateMatrix();object.matrixAutoUpdate=false;}
  });
}
