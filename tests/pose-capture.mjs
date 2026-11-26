import assert from 'node:assert/strict';
import * as THREE from 'three';
import { applyLandmarksToVRM, CAPTURE_BONES, createAnimationFromPoseSamples } from '../src/poseCapture.js';

const samples = [
  {
    time: 0,
    rotations: new Map([
      ['hips', new THREE.Quaternion()],
      ['leftUpperArm', new THREE.Quaternion()],
    ]),
    root: new THREE.Vector3(0, 1, 0),
  },
  {
    time: 1,
    rotations: new Map([
      ['hips', new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.2, 0))],
      ['leftUpperArm', new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, 0, 0.2))],
    ]),
    root: new THREE.Vector3(0.2, 0.9, 0.1),
  },
];

const animation = createAnimationFromPoseSamples(samples, 1);
assert.equal(animation.duration, 1);
assert.equal(animation.humanoidTracks.rotation.size, 2);
assert.deepEqual(Array.from(animation.humanoidTracks.rotation.get('hips').times), [0, 1]);
assert.equal(animation.humanoidTracks.rotation.get('leftUpperArm').values.length, 8);
assert.deepEqual(Array.from(animation.humanoidTracks.translation.get('hips').times), [0, 1]);
assert.equal(animation.humanoidTracks.translation.get('hips').values.length, 6);
assert.ok(Array.from(animation.humanoidTracks.translation.get('hips').values).every(Number.isFinite));

const nodes = new Map();
const scene = new THREE.Group();
function bone(name, parent, position) {
  const node = new THREE.Bone();
  node.name = name;
  node.position.fromArray(position);
  (parent ? nodes.get(parent) : scene).add(node);
  nodes.set(name, node);
}
bone('hips', null, [0, 1, 0]);
bone('spine', 'hips', [0, .14, 0]); bone('chest', 'spine', [0, .14, 0]);
bone('upperChest', 'chest', [0, .14, 0]); bone('neck', 'upperChest', [0, .12, 0]); bone('head', 'neck', [0, .13, 0]);
bone('leftEye', 'head', [.035, .045, .075]); bone('rightEye', 'head', [-.035, .045, .075]);
for (const side of ['left', 'right']) {
  const sign = side === 'left' ? 1 : -1;
  bone(`${side}Shoulder`, 'upperChest', [sign * .09, .08, 0]);
  bone(`${side}UpperArm`, `${side}Shoulder`, [sign * .13, 0, 0]);
  bone(`${side}LowerArm`, `${side}UpperArm`, [sign * .28, 0, 0]);
  bone(`${side}Hand`, `${side}LowerArm`, [sign * .24, 0, 0]);
  bone(`${side}IndexProximal`, `${side}Hand`, [sign * .035, 0, -.018]);
  bone(`${side}UpperLeg`, 'hips', [sign * .09, -.04, 0]);
  bone(`${side}LowerLeg`, `${side}UpperLeg`, [0, -.4, 0]);
  bone(`${side}Foot`, `${side}LowerLeg`, [0, -.4, 0]);
  bone(`${side}Toes`, `${side}Foot`, [0, -.07, .13]);
}
const fakeVrm = {
  scene,
  meta: { metaVersion: '1' },
  humanoid: {
    getNormalizedBoneNode: (name) => nodes.get(name) ?? null,
    resetNormalizedPose: () => nodes.forEach((node) => node.quaternion.identity()),
  },
};
scene.updateMatrixWorld(true);
const landmarks = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1, presence: 1 }));
const point = (index, x, y, z = 0) => { landmarks[index] = { x, y, z, visibility: 1, presence: 1 }; };
point(0, 0, -.62, 0);
point(1, .03, -.68, 0); point(2, .04, -.68, 0); point(3, .05, -.68, 0);
point(4, -.03, -.68, 0); point(5, -.04, -.68, 0); point(6, -.05, -.68, 0);
point(7, .08, -.67, 0); point(8, -.08, -.67, 0);
point(11, .25, -.5); point(12, -.25, -.5); point(13, .5, -.5); point(14, -.5, -.5);
point(15, .75, -.5); point(16, -.75, -.5); point(17, .82, -.51); point(18, -.82, -.51);
point(19, .84, -.5); point(20, -.84, -.5); point(21, .8, -.47); point(22, -.8, -.47);
point(23, .1, 0); point(24, -.1, 0); point(25, .1, .45); point(26, -.1, .45);
point(27, .1, .9); point(28, -.1, .9); point(29, .1, .92, .04); point(30, -.1, .92, .04);
point(31, .1, .92, -.13); point(32, -.1, .92, -.13);
const captured = applyLandmarksToVRM(fakeVrm, landmarks);
assert.equal(captured.size, CAPTURE_BONES.length);
for (const quaternion of captured.values()) assert.ok(quaternion.toArray().every(Number.isFinite));
assert.ok(captured.get('head').angleTo(new THREE.Quaternion()) < 1e-5, 'A front-facing head should stay level');
const obscuredFace = landmarks.map((landmark, index) => (
  index >= 1 && index <= 6 ? { ...landmark, visibility: 0, presence: 0 } : { ...landmark }
));
const fallbackCapture = applyLandmarksToVRM(fakeVrm, obscuredFace);
assert.ok(fallbackCapture.get('head').angleTo(new THREE.Quaternion()) < 1e-5, 'An uncertain face should inherit the neck pose');
console.log('Pose capture animation test passed');
