import * as THREE from "three/webgpu";
import { pass, vec3, vec4, float, mix, dot, smoothstep, length, screenUV, Fn, clamp, normalView, vec2, int, textureSize, rtt } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { depthAwareBlur } from "three/addons/tsl/display/depthAwareBlur.js";

/** Post-processing pipeline: half-res contact shading (GTAO + separable depth-aware blur), bloom, and color grade. */
export function createPipeline(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const col = scenePass.getTextureNode("output");
  const bloomPass = bloom(col, 0.28, 0.35, 0.92);
  // ambient occlusion at half resolution. The antialiased scene pass has a multisampled depth buffer the effect
  // cannot read, so a small pre-pass draws depth and normals with one flat material (no lighting, no shadows).
  const prePass = pass(scene, camera, { samples: 0 });
  prePass.transparent = false;
  const depthMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  depthMat.colorNode = normalView;
  prePass.overrideMaterial = depthMat;
  prePass.setResolutionScale(0.5);
  const aoPass = ao(prePass.getTextureNode("depth"), prePass.getTextureNode("output"), camera);
  aoPass.resolutionScale = 0.5; aoPass.samples.value = 16; aoPass.radius.value = 0.9; aoPass.scale.value = 3.5;
  // sixteen samples a pixel are still grainy: two depth-aware blur passes (across, then down) smooth the grain without
  // letting the shading leak over silhouettes
  const preDepth = prePass.getTextureNode("depth"), aoTex = aoPass.getTextureNode();
  const texel = vec2(1).div(vec2(textureSize(aoTex, int(0)) as any));
  const half = { resolutionScale: 0.5 };
  const aoAcross = rtt(depthAwareBlur(aoTex, preDepth, vec2(texel.x, 0), camera, float(2), float(0.5)), null, null, half);
  const aoDown = rtt(depthAwareBlur(aoAcross, preDepth, vec2(0, texel.y), camera, float(2), float(0.5)), null, null, half);
  const occlusion = aoDown.r;
  const grade = (shade: boolean) => Fn(() => {
    const lit = shade ? col.rgb.mul(mix(vec3(0.42, 0.5, 0.62), vec3(1), occlusion)) : col.rgb;
    const c = lit.add(bloomPass.rgb).toVar();
    const l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c.assign(mix(vec3(l), c, float(1.14)));                      // a touch more saturation
    c.assign(c.add(vec3(0.028, 0.03, 0.034).mul(float(1).sub(smoothstep(0.0, 0.45, l)))));  // lift the shadows, keep them teal
    const shadowTint = vec3(0.9, 1.0, 1.05), highTint = vec3(1.05, 1.0, 0.93);
    c.assign(c.mul(mix(shadowTint, highTint, smoothstep(0.1, 0.8, l))));
    const d = length(screenUV.sub(0.5));
    c.assign(c.mul(mix(float(1), float(0.82), smoothstep(0.45, 0.85, d))));
    return vec4(clamp(c, 0, 50), 1);
  })();
  // both versions are built once; the plain one never touches the occlusion passes, so switching it off saves their cost
  const graded = { shaded: grade(true), plain: grade(false) };
  let shaded: boolean | null = null;
  function setShading(on: boolean) {
    if (shaded === on) return;
    shaded = on;
    pipeline.outputNode = on ? graded.shaded : graded.plain;
    pipeline.needsUpdate = true;
  }
  return { pipeline, setShading };
}
