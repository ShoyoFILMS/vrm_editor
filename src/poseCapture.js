import * as THREE from 'three';
import { createEmptyAnimation } from './vrma.js';

const MEDIAPIPE_VERSION = '1.2.3';
const WASM_ROOT = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task';
const VISIBILITY_THRESHOLD = 0.35;

export const CAPTURE_BONES = [
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
];

const LANDMARK = {
  nose: 0,
  leftEyeInner: 1,
  leftEye: 2,
  leftEyeOuter: 3,
  rightEyeInner: 4,
  rightEye: 5,
  rightEyeOuter: 6,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftPinky: 17,
  rightPinky: 18,
  leftIndex: 19,
  rightIndex: 20,
  leftThumb: 21,
  rightThumb: 22,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftFootIndex: 31,
  rightFootIndex: 32,
};

const PRIMARY_SEGMENTS = [
  ['spine', 'hipsMid', 'shouldersMid'],
  ['chest', 'hipsMid', 'shouldersMid'],
  ['upperChest', 'hipsMid', 'shouldersMid'],
  ['neck', 'shouldersMid', 'headCenter'],
  ['leftShoulder', 'shouldersMid', 'leftShoulder'],
  ['leftUpperArm', 'leftShoulder', 'leftElbow'],
  ['leftLowerArm', 'leftElbow', 'leftWrist'],
  ['leftHand', 'leftWrist', 'leftHandTip'],
  ['rightShoulder', 'shouldersMid', 'rightShoulder'],
  ['rightUpperArm', 'rightShoulder', 'rightElbow'],
  ['rightLowerArm', 'rightElbow', 'rightWrist'],
  ['rightHand', 'rightWrist', 'rightHandTip'],
  ['leftUpperLeg', 'leftHip', 'leftKnee'],
  ['leftLowerLeg', 'leftKnee', 'leftAnkle'],
  ['leftFoot', 'leftHeel', 'leftFootIndex'],
  ['rightUpperLeg', 'rightHip', 'rightKnee'],
  ['rightLowerLeg', 'rightKnee', 'rightAnkle'],
  ['rightFoot', 'rightHeel', 'rightFootIndex'],
];

const REST_CHILD = {
  hips: 'spine',
  spine: 'chest',
  chest: 'upperChest',
  upperChest: 'neck',
  neck: 'head',
  leftShoulder: 'leftUpperArm',
  leftUpperArm: 'leftLowerArm',
  leftLowerArm: 'leftHand',
  leftHand: 'leftIndexProximal',
  rightShoulder: 'rightUpperArm',
  rightUpperArm: 'rightLowerArm',
  rightLowerArm: 'rightHand',
  rightHand: 'rightIndexProximal',
  leftUpperLeg: 'leftLowerLeg',
  leftLowerLeg: 'leftFoot',
  leftFoot: 'leftToes',
  rightUpperLeg: 'rightLowerLeg',
  rightLowerLeg: 'rightFoot',
  rightFoot: 'rightToes',
};

let landmarkerPromise = null;
let landmarkerMode = null;

async function createLandmarker(runningMode) {
  const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
  const commonOptions = {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
    runningMode,
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  };
  try {
    return await PoseLandmarker.createFromOptions(vision, commonOptions);
  } catch (error) {
    console.warn('MediaPipe GPU delegate failed; falling back to CPU.', error);
    return PoseLandmarker.createFromOptions(vision, {
      ...commonOptions,
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
    });
  }
}

async function getLandmarker(runningMode) {
  if (!landmarkerPromise) {
    landmarkerMode = runningMode;
    landmarkerPromise = createLandmarker(runningMode);
    return landmarkerPromise;
  }
  const landmarker = await landmarkerPromise;
  if (landmarkerMode !== runningMode) {
    await landmarker.setOptions({ runningMode });
    landmarkerMode = runningMode;
  }
  return landmarker;
}

export async function detectPoseInImage(imageSource) {
  const landmarker = await getLandmarker('IMAGE');
  return landmarker.detect(imageSource);
}

function waitForEvent(target, eventName) {
  return new Promise((resolve, reject) => {
    const onEvent = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('動画フレームを読み込めませんでした')); };
    const cleanup = () => {
      target.removeEventListener(eventName, onEvent);
      target.removeEventListener('error', onError);
    };
    target.addEventListener(eventName, onEvent, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

async function seekVideo(video, time) {
  if (Math.abs(video.currentTime - time) < 0.0005 && video.readyState >= 2) return;
  const ready = waitForEvent(video, 'seeked');
  video.currentTime = time;
  await ready;
}

export async function analyzePoseVideo(video, {
  fps = 15,
  onFrame,
  onProgress,
  isCancelled = () => false,
} = {}) {
  const landmarker = await getLandmarker('VIDEO');
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  if (duration <= 0) throw new Error('動画の長さを取得できませんでした');
  const frameCount = Math.max(2, Math.floor(duration * fps) + 1);
  const samples = [];

  for (let index = 0; index < frameCount; index += 1) {
    if (isCancelled()) throw new DOMException('解析をキャンセルしました', 'AbortError');
    const time = Math.min(index / fps, duration);
    await seekVideo(video, time);
    const result = landmarker.detectForVideo(video, Math.round(time * 1000));
    const sample = onFrame?.(result, time) ?? { time, result };
    samples.push(sample);
    onProgress?.((index + 1) / frameCount, index + 1, frameCount);
    if (index % 3 === 2) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { samples, duration };
}

function landmarkVisible(landmark) {
  return landmark && (landmark.visibility == null || landmark.visibility >= VISIBILITY_THRESHOLD)
    && (landmark.presence == null || landmark.presence >= VISIBILITY_THRESHOLD);
}

function landmarkVector(landmarks, name) {
  const landmark = landmarks?.[LANDMARK[name]];
  if (!landmarkVisible(landmark)) return null;
  return new THREE.Vector3(landmark.x, -landmark.y, -landmark.z);
}

function midpoint(a, b) {
  return a && b ? a.clone().add(b).multiplyScalar(0.5) : null;
}

function averagePoints(...points) {
  const valid = points.filter(Boolean);
  if (!valid.length) return null;
  return valid.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / valid.length);
}

function buildTargetPoints(landmarks) {
  const points = Object.fromEntries(Object.keys(LANDMARK).map((name) => [name, landmarkVector(landmarks, name)]));
  points.hipsMid = midpoint(points.leftHip, points.rightHip);
  points.shouldersMid = midpoint(points.leftShoulder, points.rightShoulder);
  points.earsMid = midpoint(points.leftEar, points.rightEar);
  points.leftEyeCenter = averagePoints(points.leftEyeInner, points.leftEye, points.leftEyeOuter);
  points.rightEyeCenter = averagePoints(points.rightEyeInner, points.rightEye, points.rightEyeOuter);
  points.eyesMid = midpoint(points.leftEyeCenter, points.rightEyeCenter);
  points.headCenter = points.eyesMid ?? points.earsMid;
  points.leftHandTip = averagePoints(points.leftIndex, points.leftPinky, points.leftThumb);
  points.rightHandTip = averagePoints(points.rightIndex, points.rightPinky, points.rightThumb);
  return points;
}

function frameQuaternion(xAxis, yAxis) {
  if (!xAxis || !yAxis || xAxis.lengthSq() < 1e-8 || yAxis.lengthSq() < 1e-8) return null;
  const y = yAxis.clone().normalize();
  const x = xAxis.clone().addScaledVector(y, -xAxis.dot(y)).normalize();
  if (x.lengthSq() < 1e-8) return null;
  const z = x.clone().cross(y).normalize();
  const correctedX = y.clone().cross(z).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(correctedX, y, z));
}

function normalizedBone(vrm, name) {
  return vrm.humanoid.getNormalizedBoneNode(name);
}

function worldPosition(object) {
  return object?.getWorldPosition(new THREE.Vector3()) ?? null;
}

function getRestDirection(vrm, boneName) {
  const bone = normalizedBone(vrm, boneName);
  let child = normalizedBone(vrm, REST_CHILD[boneName]);
  if (!child && boneName === 'chest') child = normalizedBone(vrm, 'neck');
  if (!child || !bone) return null;
  const parentQuaternion = bone.parent?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion();
  return worldPosition(child).sub(worldPosition(bone)).applyQuaternion(parentQuaternion.invert()).normalize();
}

function getRestFrame(vrm, type) {
  const leftHip = worldPosition(normalizedBone(vrm, 'leftUpperLeg'));
  const rightHip = worldPosition(normalizedBone(vrm, 'rightUpperLeg'));
  const leftShoulder = worldPosition(normalizedBone(vrm, 'leftUpperArm'));
  const rightShoulder = worldPosition(normalizedBone(vrm, 'rightUpperArm'));
  const hipsMid = midpoint(leftHip, rightHip);
  const shouldersMid = midpoint(leftShoulder, rightShoulder);
  if (type === 'hips') return frameQuaternion(leftHip?.clone().sub(rightHip), shouldersMid?.clone().sub(hipsMid));
  if (type === 'chest') return frameQuaternion(leftShoulder?.clone().sub(rightShoulder), shouldersMid?.clone().sub(hipsMid));

  const leftEye = worldPosition(normalizedBone(vrm, 'leftEye')) ?? leftShoulder;
  const rightEye = worldPosition(normalizedBone(vrm, 'rightEye')) ?? rightShoulder;
  const neck = worldPosition(normalizedBone(vrm, 'neck'));
  const head = worldPosition(normalizedBone(vrm, 'head'));
  if (leftEye && rightEye && neck && head) {
    const x = leftEye.clone().sub(rightEye);
    const y = head.clone().sub(neck);
    return frameQuaternion(x, y);
  }
  return null;
}

function setBoneFromFrame(vrm, boneName, restFrame, targetFrame, restWorldQuaternion) {
  const bone = normalizedBone(vrm, boneName);
  if (!bone || !restFrame || !targetFrame || !restWorldQuaternion) return false;
  const desiredWorldQuaternion = targetFrame.clone()
    .multiply(restFrame.clone().invert())
    .multiply(restWorldQuaternion);
  const parentWorldQuaternion = bone.parent?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion();
  bone.quaternion.copy(parentWorldQuaternion.invert().multiply(desiredWorldQuaternion)).normalize();
  bone.updateMatrixWorld(true);
  return true;
}

function setBoneFromDirection(vrm, boneName, targetDirection, restDirection) {
  const bone = normalizedBone(vrm, boneName);
  if (!bone || !targetDirection || !restDirection || targetDirection.lengthSq() < 1e-8) return false;
  const parentWorldQuaternion = bone.parent?.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion();
  const targetInParent = targetDirection.clone().normalize().applyQuaternion(parentWorldQuaternion.invert());
  const delta = new THREE.Quaternion().setFromUnitVectors(restDirection, targetInParent);
  bone.quaternion.premultiply(delta).normalize();
  bone.updateMatrixWorld(true);
  return true;
}

function makeRestState(vrm) {
  vrm.humanoid.resetNormalizedPose();
  vrm.scene.updateMatrixWorld(true);
  const directions = new Map();
  for (const [boneName] of PRIMARY_SEGMENTS) directions.set(boneName, getRestDirection(vrm, boneName));
  const worldQuaternions = new Map();
  for (const boneName of CAPTURE_BONES) {
    const bone = normalizedBone(vrm, boneName);
    if (bone) worldQuaternions.set(boneName, bone.getWorldQuaternion(new THREE.Quaternion()));
  }
  return {
    directions,
    worldQuaternions,
    hipsFrame: getRestFrame(vrm, 'hips'),
    chestFrame: getRestFrame(vrm, 'chest'),
    headFrame: getRestFrame(vrm, 'head'),
  };
}

export function applyLandmarksToVRM(vrm, worldLandmarks) {
  if (!vrm?.humanoid || !worldLandmarks?.length) return null;
  const rest = makeRestState(vrm);
  const points = buildTargetPoints(worldLandmarks);
  if (!points.hipsMid || !points.shouldersMid) return null;

  const targetHipsFrame = frameQuaternion(
    points.leftHip?.clone().sub(points.rightHip),
    points.shouldersMid.clone().sub(points.hipsMid),
  );
  setBoneFromFrame(vrm, 'hips', rest.hipsFrame, targetHipsFrame, rest.worldQuaternions.get('hips'));

  const targetChestFrame = frameQuaternion(
    points.leftShoulder?.clone().sub(points.rightShoulder),
    points.shouldersMid.clone().sub(points.hipsMid),
  );

  for (const [boneName, startName, endName] of PRIMARY_SEGMENTS) {
    if (boneName === 'chest' && setBoneFromFrame(
      vrm, boneName, rest.chestFrame, targetChestFrame, rest.worldQuaternions.get(boneName),
    )) continue;
    const start = points[startName];
    const end = points[endName];
    if (!start || !end) continue;
    setBoneFromDirection(vrm, boneName, end.clone().sub(start), rest.directions.get(boneName));
  }

  if (points.leftEyeCenter && points.rightEyeCenter && points.eyesMid && points.nose && rest.headFrame) {
    const x = points.leftEyeCenter.clone().sub(points.rightEyeCenter);
    const faceUp = points.eyesMid.clone().sub(points.nose);
    const targetHeadFrame = frameQuaternion(x, faceUp);
    setBoneFromFrame(vrm, 'head', rest.headFrame, targetHeadFrame, rest.worldQuaternions.get('head'));
  }

  vrm.scene.updateMatrixWorld(true);
  const rotations = new Map();
  for (const boneName of CAPTURE_BONES) {
    const bone = normalizedBone(vrm, boneName);
    if (!bone) continue;
    const quaternion = bone.quaternion.clone().normalize();
    if (vrm.meta?.metaVersion === '0') { quaternion.x *= -1; quaternion.z *= -1; }
    rotations.set(boneName, quaternion);
  }
  return rotations;
}

export function createRootCalibration(normalizedLandmarks) {
  const points = buildTargetPoints(normalizedLandmarks);
  if (!points.hipsMid || !points.shouldersMid) return null;
  const torsoLength = points.hipsMid.distanceTo(points.shouldersMid);
  if (torsoLength < 1e-5) return null;
  return { hips: points.hipsMid.clone(), torsoLength };
}

export function rootTranslationFromLandmarks(normalizedLandmarks, calibration) {
  if (!calibration) return new THREE.Vector3(0, 1, 0);
  const points = buildTargetPoints(normalizedLandmarks);
  if (!points.hipsMid || !points.shouldersMid) return null;
  const torsoLength = points.hipsMid.distanceTo(points.shouldersMid);
  const scale = 0.42 / calibration.torsoLength;
  const x = (points.hipsMid.x - calibration.hips.x) * scale;
  const y = 1 + (points.hipsMid.y - calibration.hips.y) * scale;
  const z = THREE.MathUtils.clamp(Math.log(Math.max(torsoLength, 1e-5) / calibration.torsoLength) * 0.6, -1, 1);
  return new THREE.Vector3(x, y, z);
}

function cloneSample(sample) {
  return {
    time: sample.time,
    rotations: new Map(Array.from(sample.rotations, ([name, value]) => [name, value.clone()])),
    root: sample.root?.clone() ?? new THREE.Vector3(0, 1, 0),
  };
}

export function smoothPoseSamples(inputSamples, alpha = 0.55) {
  const samples = inputSamples.filter((sample) => sample?.rotations?.size).map(cloneSample);
  if (!samples.length) return [];
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    for (const [name, quaternion] of current.rotations) {
      const previousQuaternion = previous.rotations.get(name);
      if (!previousQuaternion) continue;
      if (previousQuaternion.dot(quaternion) < 0) quaternion.set(-quaternion.x, -quaternion.y, -quaternion.z, -quaternion.w);
      quaternion.copy(previousQuaternion.clone().slerp(quaternion, alpha)).normalize();
    }
    current.root.copy(previous.root).lerp(current.root, alpha);
  }
  return samples;
}

export function createAnimationFromPoseSamples(inputSamples, duration) {
  const samples = smoothPoseSamples(inputSamples);
  if (!samples.length) throw new Error('人物のポーズを動画から検出できませんでした');
  const animation = createEmptyAnimation(Math.max(duration, samples.at(-1).time, 1 / 30));

  for (const boneName of CAPTURE_BONES) {
    const keyed = samples.filter((sample) => sample.rotations.has(boneName));
    if (!keyed.length) continue;
    const values = [];
    let previous = null;
    for (const sample of keyed) {
      const quaternion = sample.rotations.get(boneName).clone();
      if (previous && previous.dot(quaternion) < 0) quaternion.set(-quaternion.x, -quaternion.y, -quaternion.z, -quaternion.w);
      values.push(...quaternion.toArray());
      previous = quaternion;
    }
    animation.humanoidTracks.rotation.set(
      boneName,
      new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, keyed.map((sample) => sample.time), values),
    );
  }

  animation.humanoidTracks.translation.set(
    'hips',
    new THREE.VectorKeyframeTrack(
      'hips.position',
      samples.map((sample) => sample.time),
      samples.flatMap((sample) => sample.root.toArray()),
    ),
  );
  return animation;
}

export function firstPose(result) {
  if (!result?.worldLandmarks?.[0]?.length) return null;
  return {
    worldLandmarks: result.worldLandmarks[0],
    landmarks: result.landmarks?.[0] ?? null,
  };
}
