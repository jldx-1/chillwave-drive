import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const prepared=new WeakMap<THREE.Group,THREE.Group>();
const staticRoles=new Set(['trim','metal','carbon','rubber','rotor','livery','accent','interior']);
export const fleetSurfaceMaterial=new THREE.MeshPhysicalMaterial({vertexColors:true});
fleetSurfaceMaterial.name='Fleet solid finishes';
fleetSurfaceMaterial.onBeforeCompile=shader=>{
  shader.vertexShader='attribute vec2 surfaceFinish; attribute vec3 surfaceEmission; varying vec2 vFinish; varying vec3 vEmission;\n'+shader.vertexShader;
  shader.vertexShader=shader.vertexShader.replace('#include <color_vertex>',
    '#include <color_vertex>\n vFinish=surfaceFinish; vEmission=surfaceEmission;');
  shader.fragmentShader='varying vec2 vFinish; varying vec3 vEmission;\n'+shader.fragmentShader;
  shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>','float roughnessFactor=vFinish.x;')
    .replace('#include <metalnessmap_fragment>','float metalnessFactor=vFinish.y;')
    .replace('#include <emissivemap_fragment>','totalEmissiveRadiance=vEmission;');
};
fleetSurfaceMaterial.customProgramCacheKey=()=>'fleet-solid-finishes-v1';

type Surface = THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
function canBatch(part:THREE.Object3D):part is Surface {
  if(!(part instanceof THREE.Mesh) || !part.name.startsWith('Surface_') || part.children.length)return false;
  const m=part.material;
  return m instanceof THREE.MeshStandardMaterial && !!m.userData.cyber && staticRoles.has(m.userData.vehicleRole)
    && !m.transparent && !m.map && !m.envMap && !m.normalMap && m.side===THREE.FrontSide;
}

function bakeSurface(mesh:Surface):THREE.BufferGeometry {
  const g=mesh.geometry.clone(), m=mesh.material;
  mesh.updateMatrix();g.applyMatrix4(mesh.matrix);
  const count=g.getAttribute('position').count;
  const colors=new Float32Array(count*3),emission=new Float32Array(count*3),finish=new Float32Array(count*2);
  const light=m.emissive.clone().multiplyScalar(m.emissiveIntensity);
  for(let i=0;i<count;i++){
    m.color.toArray(colors,i*3);light.toArray(emission,i*3);
    finish[i*2]=m.roughness;finish[i*2+1]=m.metalness;
  }
  g.setAttribute('color',new THREE.BufferAttribute(colors,3));
  g.setAttribute('surfaceEmission',new THREE.BufferAttribute(emission,3));
  g.setAttribute('surfaceFinish',new THREE.BufferAttribute(finish,2));
  return g;
}

/** One opaque draw per rigid assembly. Wheels, articulated trailers, glazing and animated lamps retain their pivots/materials. */
export function fleetRenderSource(source:THREE.Group):THREE.Group {
  const cached=prepared.get(source);if(cached)return cached;
  const root=source.clone(true);
  root.traverse(parent=>{
    const parts=parent.children.filter(canBatch);if(parts.length<2)return;
    const geometries=parts.map(bakeSurface),merged=mergeGeometries(geometries,false);
    geometries.forEach(g=>g.dispose());
    if(!merged)return;
    const mesh=new THREE.Mesh(merged,fleetSurfaceMaterial);
    mesh.castShadow=true;mesh.receiveShadow=true;
    parent.remove(...parts);parent.add(mesh);
  });
  prepared.set(source,root);return root;
}
