import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  VRMAnimation,
  VRMAnimationLoaderPlugin,
  createVRMAnimationClip,
} from '@pixiv/three-vrm-animation';
import { BONE_GROUPS } from './bones.js';

const EPSILON = 1 / 120;
const BONE_NAMES = [...new Set(BONE_GROUPS.flatMap((group) => group.bones.map(([name]) => name)))];

const BONE_PARENT = {
  hips: null,
  spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest', head: 'neck',
  leftEye: 'head', rightEye: 'head', jaw: 'head',
  leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg', leftToes: 'leftFoot',
  rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg', rightToes: 'rightFoot',
  leftShoulder: 'upperChest', leftUpperArm: 'leftShoulder', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
  rightShoulder: 'upperChest', rightUpperArm: 'rightShoulder', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
};

const REST_OFFSETS = {
  hips: [0, 1, 0], spine: [0, 0.14, 0], chest: [0, 0.14, 0], upperChest: [0, 0.14, 0],
  neck: [0, 0.12, 0], head: [0, 0.13, 0], leftEye: [0.035, 0.045, 0.075],
  rightEye: [-0.035, 0.045, 0.075], jaw: [0, -0.07, 0.045],
  leftUpperLeg: [0.09, -0.04, 0], leftLowerLeg: [0, -0.4, 0], leftFoot: [0, -0.4, 0], leftToes: [0, -0.07, 0.13],
  rightUpperLeg: [-0.09, -0.04, 0], rightLowerLeg: [0, -0.4, 0], rightFoot: [0, -0.4, 0], rightToes: [0, -0.07, 0.13],
  leftShoulder: [0.09, 0.08, 0], leftUpperArm: [0.13, 0, 0], leftLowerArm: [0.28, 0, 0], leftHand: [0.24, 0, 0],
  rightShoulder: [-0.09, 0.08, 0], rightUpperArm: [-0.13, 0, 0], rightLowerArm: [-0.28, 0, 0], rightHand: [-0.24, 0, 0],
};

for (const side of ['left', 'right']) {
  for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
    const joints = finger === 'Thumb'
      ? ['Metacarpal', 'Proximal', 'Distal']
      : ['Proximal', 'Intermediate', 'Distal'];
    joints.forEach((joint, index) => {
      const name = `${side}${finger}${joint}`;
      BONE_PARENT[name] = index === 0
        ? `${side}Hand`
        : `${side}${finger}${joints[index - 1]}`;
      const sign = side === 'left' ? 1 : -1;
      const fingerSpread = { Thumb: -0.035, Index: -0.018, Middle: 0, Ring: 0.018, Little: 0.035 }[finger];
      REST_OFFSETS[name] = index === 0
        ? [sign * 0.035, 0, fingerSpread]
        : [sign * 0.03, 0, 0];
    });
  }
}

export function createEmptyAnimation(duration = 5) {
  const animation = new VRMAnimation();
  animation.duration = duration;
  animation.restHipsPosition.set(0, 1, 0);
  return animation;
}

export async function loadVRMA(file) {
  const url = URL.createObjectURL(file);
  try {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const animations = gltf.userData.vrmAnimations;
    if (!animations?.length) throw new Error('VRM Animationデータが見つかりません');
    return normalizeAnimationTracks(animations[0]);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function normalizedTrack(track, TrackClass, valueSize) {
  const interpolation = track.getInterpolation();
  if (track.values.length === track.times.length * valueSize && interpolation !== THREE.InterpolateSmooth) {
    return track;
  }
  const interpolant = track.createInterpolant(new Float32Array(valueSize));
  const values = [];
  track.times.forEach((time) => values.push(...interpolant.evaluate(time)));
  const result = new TrackClass(track.name, track.times, values);
  if (interpolation === THREE.InterpolateDiscrete) result.setInterpolation(THREE.InterpolateDiscrete);
  return result;
}

function normalizeAnimationTracks(animation) {
  animation.humanoidTracks.rotation.forEach((track, name) => {
    animation.humanoidTracks.rotation.set(name, normalizedTrack(track, THREE.QuaternionKeyframeTrack, 4));
  });
  animation.humanoidTracks.translation.forEach((track, name) => {
    animation.humanoidTracks.translation.set(name, normalizedTrack(track, THREE.VectorKeyframeTrack, 3));
  });
  animation.expressionTracks.preset.forEach((track, name) => {
    animation.expressionTracks.preset.set(name, normalizedTrack(track, THREE.NumberKeyframeTrack, 1));
  });
  animation.expressionTracks.custom.forEach((track, name) => {
    animation.expressionTracks.custom.set(name, normalizedTrack(track, THREE.NumberKeyframeTrack, 1));
  });
  if (animation.lookAtTrack) {
    animation.lookAtTrack = normalizedTrack(animation.lookAtTrack, THREE.QuaternionKeyframeTrack, 4);
  }
  return animation;
}

export function attachAnimationToVRM(engine, animation, time = 0) {
  engine.mixer?.stopAllAction();
  engine.mixer = null;
  engine.action = null;
  engine.clip = null;
  if (!engine.vrm || !animation) return;

  engine.vrm.humanoid.resetNormalizedPose();
  engine.vrm.expressionManager?.resetValues();

  const clip = createVRMAnimationClip(animation, engine.vrm);
  const mixer = new THREE.AnimationMixer(engine.vrm.scene);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 0);
  action.clampWhenFinished = true;
  action.play();
  engine.clip = clip;
  engine.mixer = mixer;
  engine.action = action;
  engine.time = THREE.MathUtils.clamp(time, 0, animation.duration || 0);
  mixer.setTime(engine.time);
}

export function getRotationKeyTimes(animation, boneName) {
  const track = animation?.humanoidTracks.rotation.get(boneName);
  return track ? Array.from(track.times) : [];
}

export function countAnimationTracks(animation) {
  if (!animation) return 0;
  return animation.humanoidTracks.rotation.size
    + animation.humanoidTracks.translation.size
    + animation.expressionTracks.preset.size
    + animation.expressionTracks.custom.size
    + (animation.lookAtTrack ? 1 : 0);
}

export function countAnimationKeys(animation) {
  if (!animation) return 0;
  let count = 0;
  const add = (track) => { count += track.times.length; };
  animation.humanoidTracks.rotation.forEach(add);
  animation.humanoidTracks.translation.forEach(add);
  animation.expressionTracks.preset.forEach(add);
  animation.expressionTracks.custom.forEach(add);
  if (animation.lookAtTrack) add(animation.lookAtTrack);
  return count;
}

export function upsertRotationKey(animation, boneName, time, quaternion) {
  const oldTrack = animation.humanoidTracks.rotation.get(boneName);
  const keys = [];
  if (oldTrack) {
    oldTrack.times.forEach((keyTime, index) => {
      keys.push({
        time: Number(keyTime),
        value: Array.from(oldTrack.values.slice(index * 4, index * 4 + 4)),
      });
    });
  }

  const existing = keys.find((key) => Math.abs(key.time - time) < EPSILON);
  const value = quaternion.toArray();
  if (existing) {
    existing.time = time;
    existing.value = value;
  } else {
    keys.push({ time, value });
  }
  keys.sort((a, b) => a.time - b.time);

  const track = new THREE.QuaternionKeyframeTrack(
    `${boneName}.quaternion`,
    keys.map((key) => key.time),
    keys.flatMap((key) => key.value),
  );
  animation.humanoidTracks.rotation.set(boneName, track);
  animation.duration = Math.max(animation.duration, time);
  return animation;
}

export function removeRotationKey(animation, boneName, time) {
  const track = animation?.humanoidTracks.rotation.get(boneName);
  if (!track) return false;
  const kept = [];
  track.times.forEach((keyTime, index) => {
    if (Math.abs(keyTime - time) >= EPSILON) {
      kept.push({
        time: Number(keyTime),
        value: Array.from(track.values.slice(index * 4, index * 4 + 4)),
      });
    }
  });
  if (kept.length === track.times.length) return false;
  if (kept.length === 0) {
    animation.humanoidTracks.rotation.delete(boneName);
  } else {
    animation.humanoidTracks.rotation.set(
      boneName,
      new THREE.QuaternionKeyframeTrack(
        `${boneName}.quaternion`,
        kept.map((key) => key.time),
        kept.flatMap((key) => key.value),
      ),
    );
  }
  return true;
}

function align4(value) {
  return (value + 3) & ~3;
}

function interpolationForTrack(track) {
  return track.getInterpolation() === THREE.InterpolateDiscrete ? 'STEP' : 'LINEAR';
}

export function makeVRMAGlb(animation) {
  const json = {
    asset: { version: '2.0', generator: 'VRM Pose Studio' },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    animations: [{ name: 'VRM Animation', samplers: [], channels: [] }],
    buffers: [{ byteLength: 0 }],
    bufferViews: [],
    accessors: [],
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: {
      VRMC_vrm_animation: {
        specVersion: '1.0',
        humanoid: { humanBones: {} },
      },
    },
  };
  const binaryParts = [];
  let binaryLength = 0;

  const appendAccessor = (values, type, itemSize, includeRange = false) => {
    const array = values instanceof Float32Array ? values : new Float32Array(values);
    const alignedOffset = align4(binaryLength);
    if (alignedOffset > binaryLength) binaryParts.push(new Uint8Array(alignedOffset - binaryLength));
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    binaryParts.push(bytes);
    const bufferView = json.bufferViews.length;
    json.bufferViews.push({ buffer: 0, byteOffset: alignedOffset, byteLength: bytes.byteLength });
    const accessor = {
      bufferView,
      componentType: 5126,
      count: array.length / itemSize,
      type,
    };
    if (includeRange && array.length) {
      accessor.min = [Math.min(...array)];
      accessor.max = [Math.max(...array)];
    }
    json.accessors.push(accessor);
    binaryLength = alignedOffset + bytes.byteLength;
    return json.accessors.length - 1;
  };

  const boneNodeIndex = new Map();
  BONE_NAMES.forEach((name) => {
    const index = json.nodes.length;
    const node = { name, translation: REST_OFFSETS[name] ?? [0, 0, 0] };
    json.nodes.push(node);
    boneNodeIndex.set(name, index);
    json.extensions.VRMC_vrm_animation.humanoid.humanBones[name] = { node: index };
  });
  BONE_NAMES.forEach((name) => {
    const index = boneNodeIndex.get(name);
    const parent = BONE_PARENT[name];
    if (parent && boneNodeIndex.has(parent)) {
      const parentNode = json.nodes[boneNodeIndex.get(parent)];
      parentNode.children ??= [];
      parentNode.children.push(index);
    } else {
      json.scenes[0].nodes.push(index);
    }
  });

  const addTrack = (node, path, track, outputType, itemSize, outputValues = track.values) => {
    if (!track.times.length) return;
    const input = appendAccessor(track.times, 'SCALAR', 1, true);
    const output = appendAccessor(outputValues, outputType, itemSize);
    const sampler = json.animations[0].samplers.length;
    json.animations[0].samplers.push({ input, output, interpolation: interpolationForTrack(track) });
    json.animations[0].channels.push({ sampler, target: { node, path } });
  };

  animation.humanoidTracks.rotation.forEach((track, name) => {
    const node = boneNodeIndex.get(name);
    if (node != null) addTrack(node, 'rotation', track, 'VEC4', 4);
  });
  animation.humanoidTracks.translation.forEach((track, name) => {
    const node = boneNodeIndex.get(name);
    if (node == null) return;
    const scale = Math.abs(animation.restHipsPosition.y) > 0.0001
      ? 1 / animation.restHipsPosition.y
      : 1;
    addTrack(node, 'translation', track, 'VEC3', 3, Array.from(track.values, (value) => value * scale));
  });

  const expressionExtension = { preset: {}, custom: {} };
  const addExpression = (name, track, target) => {
    const node = json.nodes.length;
    json.nodes.push({ name: `Expression_${name}` });
    json.scenes[0].nodes.push(node);
    target[name] = { node };
    const values = [];
    track.values.forEach((value) => values.push(value, 0, 0));
    addTrack(node, 'translation', track, 'VEC3', 3, values);
  };
  animation.expressionTracks.preset.forEach((track, name) => addExpression(name, track, expressionExtension.preset));
  animation.expressionTracks.custom.forEach((track, name) => addExpression(name, track, expressionExtension.custom));
  if (Object.keys(expressionExtension.preset).length || Object.keys(expressionExtension.custom).length) {
    json.extensions.VRMC_vrm_animation.expressions = expressionExtension;
  }

  if (animation.lookAtTrack) {
    const node = json.nodes.length;
    json.nodes.push({ name: 'LookAt' });
    json.scenes[0].nodes.push(node);
    json.extensions.VRMC_vrm_animation.lookAt = { node, offsetFromHeadBone: [0, 0.06, 0] };
    addTrack(node, 'rotation', animation.lookAtTrack, 'VEC4', 4);
  }

  // glTF has no explicit clip length, so a harmless unmapped track preserves the chosen duration.
  const durationNode = json.nodes.length;
  json.nodes.push({ name: 'Duration' });
  json.scenes[0].nodes.push(durationNode);
  const durationTrack = new THREE.VectorKeyframeTrack(
    'Duration.position',
    [0, Math.max(animation.duration, 1 / 30)],
    [0, 0, 0, 0, 0, 0],
  );
  addTrack(durationNode, 'translation', durationTrack, 'VEC3', 3);

  const binary = new Uint8Array(align4(binaryLength));
  let cursor = 0;
  binaryParts.forEach((part) => {
    cursor = align4(cursor);
    binary.set(part, cursor);
    cursor += part.byteLength;
  });
  json.buffers[0].byteLength = binary.byteLength;

  const encoder = new TextEncoder();
  const jsonBytesRaw = encoder.encode(JSON.stringify(json));
  const jsonBytes = new Uint8Array(align4(jsonBytesRaw.length));
  jsonBytes.fill(0x20);
  jsonBytes.set(jsonBytesRaw);
  const totalLength = 12 + 8 + jsonBytes.length + 8 + binary.length;
  const glb = new ArrayBuffer(totalLength);
  const view = new DataView(glb);
  const output = new Uint8Array(glb);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  output.set(jsonBytes, 20);
  const binHeader = 20 + jsonBytes.length;
  view.setUint32(binHeader, binary.length, true);
  view.setUint32(binHeader + 4, 0x004e4942, true);
  output.set(binary, binHeader + 8);
  return glb;
}

export function downloadVRMA(animation, filename = 'animation.vrma') {
  const blob = new Blob([makeVRMAGlb(animation)], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.toLowerCase().endsWith('.vrma') ? filename : `${filename}.vrma`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
