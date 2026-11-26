import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation';

globalThis.ProgressEvent ??= class ProgressEvent extends Event {
  constructor(type, init = {}) {
    super(type);
    this.lengthComputable = Boolean(init.lengthComputable);
    this.loaded = init.loaded ?? 0;
    this.total = init.total ?? 0;
  }
};

const bytes = await readFile(new URL('../samples/right-hand-peace.vrma', import.meta.url));
const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const loader = new GLTFLoader();
loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
const gltf = await loader.parseAsync(arrayBuffer, '');
const animation = gltf.userData.vrmAnimations?.[0];

assert.ok(animation, 'Sample should load as VRM Animation');
assert.equal(animation.duration, 3);
assert.ok(animation.humanoidTracks.rotation.has('rightUpperArm'));
assert.ok(animation.humanoidTracks.rotation.has('rightIndexProximal'));
assert.ok(animation.humanoidTracks.rotation.has('rightMiddleProximal'));
assert.ok(animation.humanoidTracks.rotation.has('rightRingProximal'));
assert.ok(animation.humanoidTracks.rotation.has('rightLittleProximal'));
assert.equal(animation.humanoidTracks.rotation.get('rightUpperArm').times.length, 5);
console.log('Peace sample validation passed');
