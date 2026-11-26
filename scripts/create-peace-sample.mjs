import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import * as THREE from 'three';
import { createEmptyAnimation, makeVRMAGlb, upsertRotationKey } from '../src/vrma.js';

const outputPath = resolve('samples/right-hand-peace.vrma');
const animation = createEmptyAnimation(3);

function quaternionFromDegrees(x = 0, y = 0, z = 0, order = 'XYZ') {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(x),
    THREE.MathUtils.degToRad(y),
    THREE.MathUtils.degToRad(z),
    order,
  ));
}

function addKeys(boneName, keys) {
  for (const [time, x, y, z] of keys) {
    upsertRotationKey(animation, boneName, time, quaternionFromDegrees(x, y, z));
  }
}

// A small weight shift keeps the gesture from feeling like a mechanical arm-only motion.
addKeys('hips', [[0, 0, 0, 0], [0.3, 0, -3, 0], [1, 0, 4, 0], [3, 0, 4, 0]]);
addKeys('spine', [[0, 0, 0, 0], [0.3, 0, -4, 0], [1, -3, 7, 0], [3, -3, 7, 0]]);
addKeys('chest', [[0, 0, 0, 0], [0.3, 0, -5, 0], [1, -2, 9, 0], [3, -2, 9, 0]]);
addKeys('neck', [[0, 0, 0, 0], [1, 0, -5, 0], [3, 0, -5, 0]]);
addKeys('head', [[0, 0, 0, 0], [1.2, -2, -7, -2], [3, -2, -7, -2]]);

// Left arm stays in a relaxed lowered pose instead of the source T-pose.
addKeys('leftShoulder', [[0, 0, 0, -4], [3, 0, 0, -4]]);
addKeys('leftUpperArm', [[0, 0, 0, -78], [3, 0, 0, -78]]);
addKeys('leftLowerArm', [[0, 0, 0, -8], [3, 0, 0, -8]]);
addKeys('leftHand', [[0, 0, 0, -4], [3, 0, 0, -4]]);

// The right arm anticipates backward, then reaches toward the model's forward (+Z) direction.
addKeys('rightShoulder', [[0, 0, 0, 4], [0.3, 0, -5, 8], [1, -3, 11, 1], [3, -3, 11, 1]]);
addKeys('rightUpperArm', [[0, 0, 0, 78], [0.3, 0, -10, 94], [1, -6, 88, 2], [1.25, -6, 92, 0], [3, -6, 92, 0]]);
addKeys('rightLowerArm', [[0, 0, 0, 8], [0.3, 0, 8, 15], [1, 0, -7, 2], [1.25, 0, -4, 0], [3, 0, -4, 0]]);
addKeys('rightHand', [[0, 0, 0, 0], [0.7, 20, 0, 0], [1.15, 55, 0, -5], [3, 55, 0, -5]]);

// Thumb rests across the palm.
addKeys('rightThumbMetacarpal', [[0, 0, 0, 10], [1.15, 5, -20, 35], [3, 5, -20, 35]]);
addKeys('rightThumbProximal', [[0, 0, 0, 8], [1.15, 0, 0, 38], [3, 0, 0, 38]]);
addKeys('rightThumbDistal', [[0, 0, 0, 5], [1.15, 0, 0, 22], [3, 0, 0, 22]]);

// Index and middle fingers remain extended to form the V.
for (const finger of ['Index', 'Middle']) {
  addKeys(`right${finger}Proximal`, [[0, 0, 0, 8], [1.15, 0, 0, finger === 'Index' ? -7 : 7], [3, 0, 0, finger === 'Index' ? -7 : 7]]);
  addKeys(`right${finger}Intermediate`, [[0, 0, 0, 6], [1.15, 0, 0, 3], [3, 0, 0, 3]]);
  addKeys(`right${finger}Distal`, [[0, 0, 0, 4], [1.15, 0, 0, 2], [3, 0, 0, 2]]);
}

// Ring and little fingers fold into the palm.
for (const finger of ['Ring', 'Little']) {
  addKeys(`right${finger}Proximal`, [[0, 0, 0, 8], [0.8, 0, 0, 30], [1.15, 0, 0, 78], [3, 0, 0, 78]]);
  addKeys(`right${finger}Intermediate`, [[0, 0, 0, 6], [0.8, 0, 0, 45], [1.15, 0, 0, 88], [3, 0, 0, 88]]);
  addKeys(`right${finger}Distal`, [[0, 0, 0, 4], [0.8, 0, 0, 30], [1.15, 0, 0, 58], [3, 0, 0, 58]]);
}

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, new Uint8Array(makeVRMAGlb(animation)));
console.log(`Created ${outputPath}`);
