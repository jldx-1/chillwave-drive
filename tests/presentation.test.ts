import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { describe, expect, it, vi } from 'vitest';
import { Presentation } from '../src/drive/post';

function presentation(maxSamples = 4) {
  const renderer = { capabilities: { maxSamples }, getPixelRatio: () => 1 } as THREE.WebGLRenderer;
  const camera = new THREE.PerspectiveCamera(54, 1.6, .2, 2400);
  const post = new Presentation(renderer, new THREE.Scene(), camera);
  post.configure('high', 640, 400, 1);
  vi.spyOn(post.composer, 'render').mockImplementation(() => {});
  const ao = post.composer.passes.find(pass => pass instanceof GTAOPass)! as GTAOPass;
  const dispose = () => post.dispose();
  return { post, camera, ao, dispose };
}

describe('presentation stability', () => {
  it('draws geometry once and only copies resolved HDR color on presets without AO',()=>{
    const {post,dispose}=presentation(),pass=post.composer.passes.find(p=>p instanceof RenderPass)!;
    const render=vi.fn(),target=vi.fn();
    const renderer={setRenderTarget:target,render,clear:vi.fn(),getClearColor:(color:THREE.Color)=>color.set(0),getClearAlpha:()=>1,setClearColor:vi.fn(),setClearAlpha:vi.fn(),autoClear:true,autoClearColor:true,autoClearDepth:true,autoClearStencil:true} as unknown as THREE.WebGLRenderer;
    pass.render(renderer,post.composer.renderTarget2,post.composer.renderTarget1,0,false);
    expect(target.mock.calls.map(([value])=>value)).toEqual([post.sceneTarget]);
    expect(render).toHaveBeenCalledTimes(1);
    post.configure('medium',640,400,1);target.mockClear();render.mockClear();
    pass.render(renderer,post.composer.renderTarget2,post.composer.renderTarget1,0,false);
    expect(target.mock.calls.map(([value])=>value)).toEqual([post.sceneTarget,post.composer.renderTarget1]);
    expect(render.mock.calls.filter(([object])=>object instanceof THREE.Scene)).toHaveLength(1);
    expect(render).toHaveBeenCalledTimes(2);expect(post.sceneTarget.samples).toBe(2);expect(renderer.autoClear).toBe(true);
    dispose();
  });
  it('uses resolved geometry depth through composer buffer swaps without drawing city geometry again',()=>{
    const {post,ao,dispose}=presentation(),render=vi.fn();
    const renderer={getClearColor:(color:THREE.Color)=>color.set(0),getClearAlpha:()=>1,setRenderTarget:vi.fn(),setClearColor:vi.fn(),setClearAlpha:vi.fn(),clear:vi.fn(),render,autoClear:true} as unknown as THREE.WebGLRenderer;
    for(const [read,write] of [[post.composer.renderTarget1,post.composer.renderTarget2],[post.composer.renderTarget2,post.composer.renderTarget1]]) {
      expect(post.sceneTarget.depthTexture).toBeInstanceOf(THREE.DepthTexture);
      ao.render(renderer,write,read,0,false);
      expect(ao.gtaoMaterial.uniforms.tDepth.value).toBe(post.sceneTarget.depthTexture);
      expect(ao.pdMaterial.uniforms.tDepth.value).toBe(post.sceneTarget.depthTexture);
      const normals=ao.gtaoMaterial.uniforms.tNormal.value;
      expect(normals).toBe(ao.pdMaterial.uniforms.tNormal.value);
      expect(normals.image.width).toBe(post.sceneTarget.width);
      expect(normals.image.height).toBe(post.sceneTarget.height);
      expect(ao.copyMaterial.uniforms.tDiffuse.value).toBe(post.sceneTarget.texture);
      expect(ao.copyMaterial.uniforms.tOcclusion.value).toBe(ao.pdRenderTarget.texture);
    }
    expect(render.mock.calls.length).toBeGreaterThan(0);
    expect(render.mock.calls.every(([object])=>!(object instanceof THREE.Scene))).toBe(true);
    dispose();
  });
  it('tracks live camera projection through acceleration and cockpit/chase transitions without a resize', () => {
    const { post, camera, ao, dispose } = presentation();
    for (const [fov, near] of [[59, .2], [65, .2], [71, .035], [61, .2]]) {
      camera.fov = fov; camera.near = near; camera.updateProjectionMatrix(); post.render();
      expect(ao.gtaoMaterial.uniforms.cameraProjectionMatrix.value.equals(camera.projectionMatrix)).toBe(true);
      expect(ao.gtaoMaterial.uniforms.cameraProjectionMatrixInverse.value.equals(camera.projectionMatrixInverse)).toBe(true);
      expect(ao.gtaoMaterial.uniforms.cameraNear.value).toBe(near);
      expect(ao.depthRenderMaterial.uniforms.cameraNear.value).toBe(near);
    }
    dispose();
  });
  it('antialiases geometry within the device sample limit and keeps full-screen buffers single-sampled', () => {
    for (const maximum of [0, 2, 4, 8]) {
      const { post, dispose } = presentation(maximum);
      expect(post.sceneTarget.samples).toBe(Math.min(4, maximum));
      expect(post.composer.renderTarget1.samples).toBe(0);
      expect(post.composer.renderTarget1.depthBuffer).toBe(false);
      expect(post.composer.renderTarget2.samples).toBe(0);
      expect(post.composer.renderTarget2.depthBuffer).toBe(false);
      expect(post.composer.renderTarget1.texture.type).toBe(THREE.HalfFloatType);
      dispose();
    }
  });
  it('uses whole AO texels at fractional display scale and after a quality change', () => {
    const { post, ao, dispose } = presentation();
    post.configure('high', 641, 401, 1.25);
    expect([post.sceneTarget.width,post.sceneTarget.height]).toEqual([801,501]);
    expect(ao.gtaoRenderTarget.width).toBe(400); expect(ao.gtaoRenderTarget.height).toBe(250);
    expect(ao.gtaoMaterial.uniforms.resolution.value.toArray()).toEqual([400, 250]);
    post.configure('medium', 641, 401, 1.25); expect(ao.enabled).toBe(false);
    post.configure('ultra', 480, 270, 1); expect(ao.enabled).toBe(true);
    expect(ao.gtaoRenderTarget.width).toBe(240); expect(ao.gtaoRenderTarget.height).toBe(135);
    dispose();
  });
});
