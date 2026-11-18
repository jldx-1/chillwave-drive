import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CITY_MIST_START } from './atmosphere';
import type { Quality } from './config';
export class Presentation {
  readonly composer: EffectComposer;
  readonly sceneTarget:THREE.WebGLRenderTarget;
  private renderPass: RenderPass;
  private resolvePass:TexturePass;
  private ao: GTAOPass;
  private normals = new THREE.WebGLRenderTarget(1,1,{
    type:THREE.HalfFloatType,depthBuffer:false,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,
  });
  private normalPass:FullScreenQuad;
  private bloom: UnrealBloomPass;
  private bloomEnabled={value:true};
  private sampleLimit: number;
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    // Canvas antialiasing does not apply to the composer's offscreen scene buffers.
    this.sampleLimit = Math.min(4, renderer.capabilities.maxSamples);
    this.sceneTarget=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:this.sampleLimit});
    this.sceneTarget.depthTexture=new THREE.DepthTexture(1,1,THREE.UnsignedIntType);
    // Geometry keeps MSAA. Full-screen effects consume a resolved image and need no multisample/depth buffers.
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer:false });
    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.resolvePass=new TexturePass(this.sceneTarget.texture);
    const renderScene=this.renderPass.render.bind(this.renderPass);
    this.renderPass.render=(renderer,write,read,delta,mask)=>{
      const screen=this.renderPass.renderToScreen;this.renderPass.renderToScreen=false;
      try {
        renderScene(renderer,write,this.sceneTarget,delta,mask);
        if(!this.ao.enabled){
          this.resolvePass.renderToScreen=screen;this.resolvePass.render(renderer,write,read,delta,mask);
        }
      } finally {this.renderPass.renderToScreen=screen;}
    };
    this.composer.addPass(this.renderPass);
    // Reuse resolved scene depth instead of drawing the entire city again for a normal/depth buffer.
    this.ao = new GTAOPass(scene,camera,320,200);
    this.ao.updateGtaoMaterial({radius:2,thickness:1.5,samples:16});
    this.ao.updatePdMaterial({radius:4,depthPhi:2,normalPhi:3});
    // A two-pixel baseline stabilizes depth-derived normals with the cockpit's .035m near plane.
    // Keep the discontinuity-aware side selection, so silhouettes remain sharp.
    for(const material of [this.ao.gtaoMaterial,this.ao.pdMaterial]) {
      for(const [from,to] of [['ivec2(2, 0)','ivec2(4, 0)'],['ivec2(0, 2)','ivec2(0, 4)'],['ivec2(1, 0)','ivec2(2, 0)'],['ivec2(0, 1)','ivec2(0, 2)'],['vec2(1.0 / size.x, 0.0)','vec2(2.0 / size.x, 0.0)'],['vec2(0.0, 1.0 / size.y)','vec2(0.0, 2.0 / size.y)']])
        material.fragmentShader=material.fragmentShader.replaceAll(from,to);
    }
    this.ao.gtaoMaterial.fragmentShader=this.ao.gtaoMaterial.fragmentShader.replace(
      'ao = pow(ao, scale);',
      `ao = pow(ao, scale);ao=mix(1.,ao,1.-smoothstep(160.,${CITY_MIST_START.toFixed(1)},length(viewPos)));`);
    // Composite resolved HDR color and denoised AO together. This avoids two
    // full-resolution transfers while preserving the original neon protection.
    this.ao.output=GTAOPass.OUTPUT.Diffuse;
    const composite=this.ao.copyMaterial;
    composite.uniforms.tOcclusion={value:this.ao.pdRenderTarget.texture};
    composite.uniforms.intensity={value:this.ao.blendIntensity};
    composite.fragmentShader=`
      uniform sampler2D tDiffuse, tOcclusion;
      uniform float intensity;
      varying vec2 vUv;
      void main(){
        vec4 sceneColor=texture2D(tDiffuse,vUv), ao=texture2D(tOcclusion,vUv);
        float lightProtection=smoothstep(.02,.12,max(sceneColor.r,max(sceneColor.g,sceneColor.b)));
        gl_FragColor=sceneColor*vec4(mix(vec3(1.),ao.rgb,intensity*(1.-lightProtection)),ao.a);
      }`;
    // The denoiser samples sixteen normals per AO pixel. Reconstruct each native
    // depth texel once with the same silhouette-aware kernel, then share the result.
    const source=this.ao.gtaoMaterial;
    const normalMaterial=new THREE.ShaderMaterial({
      name:'ResolvedDepthNormals',vertexShader:source.vertexShader,
      uniforms:{tDepth:{value:this.sceneTarget.depthTexture},cameraProjectionMatrixInverse:{value:this.camera.projectionMatrixInverse}},
      defines:{...source.defines,DEPTH_SWIZZLING:'x'},depthTest:false,depthWrite:false,
      fragmentShader:source.fragmentShader.slice(0,source.fragmentShader.indexOf('void main()'))+`
        void main(){
          gl_FragColor=vec4(computeNormalFromDepth(vUv),1.);
        }`,
    });
    this.normalPass=new FullScreenQuad(normalMaterial);
    this.ao.setGBuffer(this.sceneTarget.depthTexture,this.normals.texture);
    for(const material of [source,this.ao.pdMaterial]){
      material.defines.NORMAL_VECTOR_TYPE=2;
      // At fractional UVs the three reconstructed points shear together along
      // the perspective ray. Apply its inverse transpose to the stored normal.
      material.fragmentShader=material.fragmentShader.replace('return normalize(textureLod(tNormal, uv, 0.).rgb);',`
        vec2 size=vec2(textureSize(tNormal,0));
        vec2 offset=(fract(uv*size)-.5)*2./size;
        vec3 n=textureLod(tNormal,uv,0.).rgb;
        n.z+=dot(n.xy,offset*vec2(cameraProjectionMatrixInverse[0][0],cameraProjectionMatrixInverse[1][1]));
        return normalize(n);`);
    }
    this.ao.depthRenderMaterial.uniforms.tDepth.value=this.sceneTarget.depthTexture;
    const renderAO=this.ao.render.bind(this.ao);
    this.ao.render=(renderer,write,_read,delta,mask)=>{
      renderer.setRenderTarget(this.normals);
      this.normalPass.render(renderer);
      composite.uniforms.intensity.value=this.ao.blendIntensity;
      renderAO(renderer,write,this.sceneTarget,delta,mask);
    };
    this.composer.addPass(this.ao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(640,400),.48,.55,.95);
    for(const target of [this.ao.gtaoRenderTarget,this.ao.pdRenderTarget,this.bloom.renderTargetBright,
      ...this.bloom.renderTargetsHorizontal,...this.bloom.renderTargetsVertical])target.depthBuffer=false;
    for(const blur of this.bloom.separableBlurMaterials){
      // Two adjacent Gaussian taps have exactly the weight and position of one
      // bilinear sample when input and output texel centers align. Horizontal
      // downsampling between differently sized mips retains the original taps.
      const weights=blur.uniforms.gaussianCoefficients.value as number[];
      const pairs:string[]=[];
      for(let i=1;i<weights.length;i+=2){
        const weight=weights[i]+weights[i+1],offset=i+weights[i+1]/weight;
        pairs.push(`diffuseSum += (texture2D(colorTexture,vUv+stepUV*${offset.toFixed(8)}).rgb
          + texture2D(colorTexture,vUv-stepUV*${offset.toFixed(8)}).rgb)*${weight.toFixed(9)};`);
      }
      const sum=weights[0]+2*weights.slice(1).reduce((a,b)=>a+b,0);
      blur.fragmentShader=blur.fragmentShader.replace('for( int i = 1;',`
        if(direction.y>0.5 || abs(float(textureSize(colorTexture,0).x)*invSize.x-1.)<.00001){
          vec2 stepUV=direction*invSize;
          ${pairs.join('\n')}
          weightSum=${sum.toFixed(9)};
        }else for( int i = 1;`);
    }
    this.composer.addPass(this.bloom);
    // Combine the bloom pyramid with HDR scene color during output conversion.
    // Three's non-premultiplied additive blend uses SRC_ALPHA, ONE for RGB.
    this.bloom.blendMaterial.visible=false;
    const output=new OutputPass();
    output.material.uniforms.tBloom={value:this.bloom.renderTargetsHorizontal[0].texture};
    output.material.uniforms.bloomEnabled=this.bloomEnabled;
    output.material.fragmentShader=output.material.fragmentShader.replace('uniform sampler2D tDiffuse;',
      'uniform sampler2D tDiffuse, tBloom; uniform bool bloomEnabled;').replace('// tone mapping',`
      if(bloomEnabled){
        vec4 bloom=texture2D(tBloom,vUv);
        gl_FragColor+=vec4(bloom.rgb*bloom.a,bloom.a);
      }
      // tone mapping`);
    this.composer.addPass(output);
  }
  configure(quality: Quality, width: number, height: number, ratio: number): void {
    const samples = Math.min(quality === 'high' || quality === 'ultra' ? 4 : 2, this.sampleLimit);
    if(this.sceneTarget.samples!==samples){this.sceneTarget.dispose();this.sceneTarget.samples=samples;}
    this.sceneTarget.setSize(Math.max(1,Math.floor(width*ratio)),Math.max(1,Math.floor(height*ratio)));
    this.composer.setPixelRatio(ratio); this.composer.setSize(width, height);
    this.ao.enabled = quality === 'ultra' || quality === 'high'; this.ao.setSize(Math.max(1, Math.floor(width * ratio / 2)), Math.max(1, Math.floor(height * ratio / 2)));
    this.normals.setSize(this.ao.enabled?this.sceneTarget.width:1,this.ao.enabled?this.sceneTarget.height:1);
    this.bloomEnabled.value=this.bloom.enabled = quality !== 'low' && quality !== 'potato';
  }
  render(): void {
    // Keep diagnostics and all AO projections current even when this preset bypasses AO.
    const uniforms = this.ao.gtaoMaterial.uniforms;
    uniforms.cameraProjectionMatrix.value.copy(this.camera.projectionMatrix);
    uniforms.cameraProjectionMatrixInverse.value.copy(this.camera.projectionMatrixInverse);
    uniforms.cameraNear.value = this.camera.near; uniforms.cameraFar.value = this.camera.far;
    this.ao.depthRenderMaterial.uniforms.cameraNear.value = this.camera.near;
    this.ao.depthRenderMaterial.uniforms.cameraFar.value = this.camera.far;
    this.composer.render();
  }
  dispose():void {this.normalPass.material.dispose();this.normalPass.dispose();this.normals.dispose();this.composer.passes.forEach(pass=>pass.dispose());this.composer.dispose();this.resolvePass.dispose();this.sceneTarget.dispose();}
  get diagnostics() {
    return { samples: this.sceneTarget.samples, ao: this.ao.enabled,
      projectionMatches: this.ao.gtaoMaterial.uniforms.cameraProjectionMatrix.value.equals(this.camera.projectionMatrix) &&
        this.ao.gtaoMaterial.uniforms.cameraProjectionMatrixInverse.value.equals(this.camera.projectionMatrixInverse),
      near: this.ao.gtaoMaterial.uniforms.cameraNear.value };
  }
}
