import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation';
import { createEmptyAnimation, makeVRMAGlb, upsertRotationKey } from '../src/vrma.js';

globalThis.ProgressEvent ??= class ProgressEvent extends Event {
  constructor(type, init = {}) {
    super(type);
    this.lengthComputable = Boolean(init.lengthComputable);
    this.loaded = init.loaded ?? 0;
    this.total = init.total ?? 0;
  }
};

const source = createEmptyAnimation(2);
upsertRotationKey(source, 'leftUpperArm', 0, new THREE.Quaternion());
upsertRotationKey(
  source,
  'leftUpperArm',
  1,
  new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, -0.2, 0.1)),
);
source.humanoidTracks.translation.set(
  'hips',
  new THREE.VectorKeyframeTrack('hips.position', [0, 2], [0, 1, 0, 0.1, 1, 0]),
);
source.expressionTracks.preset.set(
  'happy',
  new THREE.NumberKeyframeTrack('happy.weight', [0, 1, 2], [0, 1, 0]),
);
source.lookAtTrack = new THREE.QuaternionKeyframeTrack(
  'lookAt.quaternion',
  [0, 2],
  [0, 0, 0, 1, 0, 0.2, 0, 0.98],
);

const loader = new GLTFLoader();
loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
const gltf = await loader.parseAsync(makeVRMAGlb(source), '');
const loaded = gltf.userData.vrmAnimations?.[0];

assert.ok(loaded, 'Exported GLB should load as a VRM Animation');
assert.equal(loaded.duration, 2);
assert.deepEqual(Array.from(loaded.humanoidTracks.rotation.get('leftUpperArm').times), [0, 1]);
assert.equal(loaded.humanoidTracks.rotation.get('leftUpperArm').values.length, 8);
assert.deepEqual(Array.from(loaded.humanoidTracks.translation.get('hips').times), [0, 2]);
assert.deepEqual(Array.from(loaded.expressionTracks.preset.get('happy').values), [0, 1, 0]);
assert.equal(loaded.lookAtTrack.values.length, 8);
console.log('VRMA round-trip test passed');
