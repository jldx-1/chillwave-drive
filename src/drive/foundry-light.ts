import * as THREE from 'three';
import {districtPassagesAt,upcomingDistrict,sceneZ} from './road';

/** One world-space fixture drives the paint, rain and air under the nearest deck.
 * The two decks are 288 m apart, beyond the falloff of either fixture. */
export class FoundryLight {
  readonly fixture=new THREE.Vector4(0,0,0,0);
  readonly air:THREE.InstancedMesh<THREE.PlaneGeometry,THREE.ShaderMaterial>;
  private chunk=NaN;
  private passages:ReturnType<typeof districtPassagesAt>=[];
  constructor(){
    const material=new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,forceSinglePass:true,
      uniforms:{lamp:{value:this.fixture},clock:{value:0}},
      vertexShader:`
        uniform vec4 lamp;
        varying vec2 st;
        varying float haze,fade;
        void main(){
          st=uv;
          haze=step(2.5,float(gl_InstanceID));
          float side=gl_InstanceID==3?-1.:1.;
          vec3 local=vec3((float(gl_InstanceID)-1.)*4.+position.x*5.,-(1.-uv.y)*lamp.y,0.);
          if(haze>.5)local=vec3(side*6.4+position.x*3.,.48-lamp.y+uv.y*4.5,2.25);
          vec4 view=modelViewMatrix*vec4(local,1.);
          fade=lamp.w*smoothstep(.75,5.,-view.z);
          gl_Position=projectionMatrix*view;
        }`,
      fragmentShader:`
        uniform float clock;
        varying vec2 st;
        varying float haze,fade;
        void main(){
          float x=st.x*2.-1.,h=st.y;
          float width=mix(.88,.48,h);
          float alpha=.07*smoothstep(.03,.7,h)*(1.-smoothstep(.93,1.,h));
          if(haze>.5){
            x+=h*.26*sin(6.*h-clock);
            width=.12+.72*h;
            alpha=.14*smoothstep(0.,.15,h)*(1.-smoothstep(.14,1.,h))
              *(.64+.36*sin(18.*h-clock*2.+3.*sin(5.*x+clock)));
          }
          gl_FragColor=vec4(mix(vec3(1.,.42,.10),vec3(.83,.62,.42),haze),
            fade*alpha*(1.-smoothstep(0.,width,abs(x))));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.air=new THREE.InstancedMesh(new THREE.PlaneGeometry(),material,5);
    this.air.frustumCulled=false;
    this.air.userData.colorOnly=true;
    this.air.visible=false;
  }
  update(s:number,origin:number,time:number,reduced:boolean,enabled:boolean):void {
    const chunk=Math.floor(s/120);
    if(chunk!==this.chunk){
      const center=chunk*120+60;
      this.chunk=chunk;
      this.passages=[];
      if(upcomingDistrict(center).landmark==='foundry'){
        for(const at of [center-60,center+60]){
          for(const p of districtPassagesAt(at)){
            if(!this.passages.some(prev=>prev.id===p.id))this.passages.push(p);
          }
        }
      }
    }
    const p=this.passages.find(p=>Math.abs(s-p.s)<110);
    this.air.visible=!!p&&enabled;
    if(!p){this.fixture.w=0;return;}
    const z=sceneZ(p.s,origin);
    this.fixture.set(p.x,p.underside-.2,z,1-THREE.MathUtils.smoothstep(Math.abs(s-p.s),65,110));
    this.air.position.set(p.x,p.underside-.2,z);
    this.air.material.uniforms.clock.value=reduced?0:time;
  }
}

// Intersect the clearcoat reflection ray with the luminous strip. A rougher
// surface broadens its angular footprint without another scene capture.
export const reflectedDeckGLSL=`
  if(worksLight.w>0.){
    vec3 V=normalize(vViewPosition);
    vec3 p=cameraPosition-inverseTransformDirection(V,viewMatrix)*length(vViewPosition);
    vec3 ray=inverseTransformDirection(reflect(-V,normal),viewMatrix);
    vec3 delta=worksLight.xyz-p;
    float t=delta.y/max(.1,ray.y);
    vec2 d=abs(ray.xz*t-delta.xz);
    float spread=.24+roughnessFactor*max(0.,t)*.24;
    float strip=(1.-smoothstep(5.,5.+spread,d.x))*(1.-smoothstep(.4,.4+spread,d.y));
    float falloff=1.-smoothstep(9.,24.,length(delta));
    outgoingLight+=vec3(1.12,.48,.09)*worksLight.w*falloff*strip*smoothstep(.1,.24,ray.y);
  }
  #include <opaque_fragment>
`;
