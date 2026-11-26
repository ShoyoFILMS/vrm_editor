import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { BONE_GROUPS, BONE_LABELS } from './bones.js';
import {
  attachAnimationToVRM, countAnimationKeys, countAnimationTracks,
  createEmptyAnimation, downloadVRMA, getRotationKeyTimes,
  loadVRMA, removeRotationKey, upsertRotationKey,
} from './vrma.js';
import {
  analyzePoseVideo, applyLandmarksToVRM, createAnimationFromPoseSamples,
  createRootCalibration, detectPoseInImage, firstPose, rootTranslationFromLandmarks,
} from './poseCapture.js';

const DEG_TO_RAD = Math.PI / 180;

function roundedDegrees(value) {
  const degrees = THREE.MathUtils.radToDeg(value);
  return Math.abs(degrees) < 0.005 ? 0 : Math.round(degrees * 10) / 10;
}

function formatTime(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  return `${String(minutes).padStart(2, '0')}:${(safe % 60).toFixed(2).padStart(5, '0')}`;
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('画像を読み込めませんでした'));
    image.src = url;
  });
}

function loadVideoElement(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.onloadeddata = () => resolve(video);
    video.onerror = () => reject(new Error('動画を読み込めませんでした。MP4またはWebMをお試しください。'));
    video.src = url;
    video.load();
  });
}

export default function App() {
  const viewportRef = useRef(null);
  const vrmInputRef = useRef(null);
  const vrmaInputRef = useRef(null);
  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const engineRef = useRef(null);
  const selectedBoneRef = useRef(null);
  const captureCancelledRef = useRef(false);
  const sourceUrlRef = useRef(null);

  const [vrm, setVrm] = useState(null);
  const [modelName, setModelName] = useState('モデル未読込');
  const [availableBones, setAvailableBones] = useState(new Set());
  const [selectedBoneName, setSelectedBoneName] = useState(null);
  const [rotation, setRotation] = useState({ x: 0, y: 0, z: 0 });
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [draggingFile, setDraggingFile] = useState(false);
  const [captureJob, setCaptureJob] = useState(null);
  const [captureFps, setCaptureFps] = useState(15);
  const [captureSource, setCaptureSource] = useState(null);

  const [mode, setMode] = useState('pose');
  const [animation, setAnimation] = useState(null);
  const [animationName, setAnimationName] = useState('新規アニメーション');
  const [animationRevision, setAnimationRevision] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(5);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  const updateRotationReadout = useCallback(() => {
    const bone = selectedBoneRef.current;
    if (!bone) return;
    setRotation({ x: roundedDegrees(bone.rotation.x), y: roundedDegrees(bone.rotation.y), z: roundedDegrees(bone.rotation.z) });
  }, []);

  const pause = useCallback(() => {
    const engine = engineRef.current;
    if (engine) engine.playing = false;
    setIsPlaying(false);
  }, []);

  const setSourceFile = useCallback((file, type) => {
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
    const url = URL.createObjectURL(file);
    sourceUrlRef.current = url;
    setCaptureSource({ type, name: file.name, url });
    return url;
  }, []);

  useEffect(() => () => {
    captureCancelledRef.current = true;
    if (sourceUrlRef.current) URL.revokeObjectURL(sourceUrlRef.current);
  }, []);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x17191d);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
    camera.position.set(0, 1.35, 3.4);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 1, 0);
    controls.minDistance = 0.5;
    controls.maxDistance = 12;
    controls.update();

    const transform = new TransformControls(camera, renderer.domElement);
    transform.setMode('rotate');
    transform.setSpace('local');
    transform.setSize(0.72);
    scene.add(transform.getHelper());
    transform.addEventListener('dragging-changed', (event) => { controls.enabled = !event.value; });
    transform.addEventListener('mouseDown', () => engineRef.current?.onEditStart?.());
    transform.addEventListener('objectChange', updateRotationReadout);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4050, 2.2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
    keyLight.position.set(2.5, 4, 3);
    keyLight.castShadow = true;
    scene.add(keyLight);
    scene.add(new THREE.GridHelper(12, 24, 0x454a54, 0x292d34));

    const resize = () => {
      const { clientWidth, clientHeight } = container;
      camera.aspect = clientWidth / Math.max(clientHeight, 1);
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight, false);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    const engine = {
      scene, camera, renderer, controls, transform,
      vrm: null, mixer: null, action: null, clip: null,
      animation: null, playing: false, loop: true, speed: 1, time: 0,
      onTime: null, onEnded: null, onPose: updateRotationReadout, onEditStart: null, lastTimeReport: 0,
    };
    engineRef.current = engine;
    const clock = new THREE.Clock();
    let frameId;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.1);
      if (engine.playing && engine.mixer && engine.animation) {
        const clipDuration = Math.max(engine.animation.duration, 1 / 30);
        let nextTime = engine.time + delta * engine.speed;
        if (nextTime >= clipDuration) {
          if (engine.loop) nextTime %= clipDuration;
          else { nextTime = clipDuration; engine.playing = false; engine.onEnded?.(); }
        }
        engine.time = nextTime;
        engine.mixer.setTime(nextTime);
        engine.onPose?.();
        if (performance.now() - engine.lastTimeReport > 32) {
          engine.lastTimeReport = performance.now();
          engine.onTime?.(nextTime);
        }
      }
      engine.vrm?.update(delta);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();
    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      transform.detach();
      transform.dispose();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      engineRef.current = null;
    };
  }, [updateRotationReadout]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.onTime = setCurrentTime;
    engine.onEnded = () => setIsPlaying(false);
    engine.onEditStart = pause;
    engine.loop = loop;
    engine.speed = playbackSpeed;
  }, [loop, pause, playbackSpeed]);

  const frameModel = useCallback((loadedVrm) => {
    const engine = engineRef.current;
    if (!engine) return;
    const box = new THREE.Box3().setFromObject(loadedVrm.scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const height = Math.max(size.y, 0.5);
    engine.controls.target.copy(center);
    engine.camera.position.set(center.x, center.y + height * 0.03, center.z + height * 1.7);
    engine.camera.near = Math.max(height / 1000, 0.001);
    engine.camera.far = Math.max(height * 50, 100);
    engine.camera.updateProjectionMatrix();
    engine.controls.update();
  }, []);

  const loadVrmFile = useCallback(async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.vrm')) { setError('拡張子が .vrm のファイルを選択してください。'); return; }
    const engine = engineRef.current;
    if (!engine) return;
    setLoading(true); setError(''); pause();
    engine.transform.detach(); selectedBoneRef.current = null; setSelectedBoneName(null);
    const objectUrl = URL.createObjectURL(file);
    try {
      const loader = new GLTFLoader();
      loader.register((parser) => new VRMLoaderPlugin(parser));
      const gltf = await loader.loadAsync(objectUrl);
      const nextVrm = gltf.userData.vrm;
      if (!nextVrm?.humanoid) throw new Error('Humanoid情報が見つかりません');
      if (engine.vrm) {
        engine.mixer?.stopAllAction();
        engine.scene.remove(engine.vrm.scene);
        VRMUtils.deepDispose(engine.vrm.scene);
      }
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.combineSkeletons(gltf.scene);
      nextVrm.scene.traverse((object) => {
        object.frustumCulled = false;
        if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; }
      });
      engine.vrm = nextVrm;
      engine.scene.add(nextVrm.scene);
      const found = new Set();
      for (const [name] of BONE_GROUPS.flatMap((group) => group.bones)) {
        if (nextVrm.humanoid.getNormalizedBoneNode(name)) found.add(name);
      }
      setVrm(nextVrm); setAvailableBones(found);
      setModelName(nextVrm.meta?.name || file.name.replace(/\.vrm$/i, ''));
      frameModel(nextVrm);
      if (mode === 'animation' && animation) {
        engine.animation = animation;
        attachAnimationToVRM(engine, animation, currentTime);
      }
    } catch (loadError) {
      console.error(loadError);
      setError(`VRMの読み込みに失敗しました: ${loadError.message || '不明なエラー'}`);
    } finally {
      URL.revokeObjectURL(objectUrl); setLoading(false);
      if (vrmInputRef.current) vrmInputRef.current.value = '';
    }
  }, [animation, currentTime, frameModel, mode, pause]);

  const installAnimation = useCallback((nextAnimation, name, startTime = 0) => {
    const engine = engineRef.current;
    pause(); setAnimation(nextAnimation); setAnimationName(name);
    setDuration(Math.max(nextAnimation.duration, 1 / 30)); setCurrentTime(startTime);
    setAnimationRevision((value) => value + 1);
    if (engine) {
      engine.animation = nextAnimation; engine.time = startTime;
      if (mode === 'animation') attachAnimationToVRM(engine, nextAnimation, startTime);
    }
  }, [mode, pause]);

  const loadVrmaFile = useCallback(async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.vrma')) { setError('拡張子が .vrma のファイルを選択してください。'); return; }
    setLoading(true); setError('');
    try {
      const loaded = await loadVRMA(file);
      setMode('animation');
      setAnimation(loaded); setAnimationName(file.name.replace(/\.vrma$/i, ''));
      setDuration(Math.max(loaded.duration, 1 / 30)); setCurrentTime(0);
      setAnimationRevision((value) => value + 1);
      const engine = engineRef.current;
      if (engine) { engine.animation = loaded; engine.time = 0; attachAnimationToVRM(engine, loaded, 0); }
    } catch (loadError) {
      console.error(loadError);
      setError(`VRMAの読み込みに失敗しました: ${loadError.message || '不明なエラー'}`);
    } finally {
      setLoading(false);
      if (vrmaInputRef.current) vrmaInputRef.current.value = '';
    }
  }, []);

  const selectBone = useCallback((name) => {
    const engine = engineRef.current;
    const bone = engine?.vrm?.humanoid.getNormalizedBoneNode(name);
    if (!bone) return;
    selectedBoneRef.current = bone; setSelectedBoneName(name);
    engine.transform.attach(bone); requestAnimationFrame(updateRotationReadout);
  }, [updateRotationReadout]);

  const rotateBone = useCallback((axis, amount) => {
    const bone = selectedBoneRef.current;
    if (!bone) return;
    pause(); bone.rotation[axis] += amount * DEG_TO_RAD;
    bone.rotation[axis] = THREE.MathUtils.euclideanModulo(bone.rotation[axis] + Math.PI, Math.PI * 2) - Math.PI;
    bone.updateMatrixWorld(true); updateRotationReadout();
  }, [pause, updateRotationReadout]);

  const resetSelected = useCallback(() => {
    const bone = selectedBoneRef.current;
    if (!bone) return;
    pause(); bone.rotation.set(0, 0, 0); bone.updateMatrixWorld(true); updateRotationReadout();
  }, [pause, updateRotationReadout]);

  const resetAll = useCallback(() => {
    if (!vrm) return;
    pause(); vrm.humanoid.resetNormalizedPose(); vrm.scene.updateMatrixWorld(true); updateRotationReadout();
  }, [pause, updateRotationReadout, vrm]);

  const seek = useCallback((value) => {
    const nextTime = THREE.MathUtils.clamp(Number(value), 0, duration);
    const engine = engineRef.current;
    if (engine) { engine.time = nextTime; engine.mixer?.setTime(nextTime); }
    setCurrentTime(nextTime); requestAnimationFrame(updateRotationReadout);
  }, [duration, updateRotationReadout]);

  const togglePlayback = useCallback(() => {
    const engine = engineRef.current;
    if (!engine?.mixer || !animation || !vrm) return;
    if (engine.playing) { pause(); return; }
    if (engine.time >= duration - 0.001) seek(0);
    engine.playing = true; setIsPlaying(true);
  }, [animation, duration, pause, seek, vrm]);

  const changeMode = useCallback((nextMode) => {
    if (nextMode === mode) return;
    const engine = engineRef.current;
    pause(); setMode(nextMode);
    if (!engine?.vrm) return;
    if (nextMode === 'animation' && animation) {
      engine.animation = animation; attachAnimationToVRM(engine, animation, currentTime);
    } else {
      engine.mixer?.stopAllAction(); engine.mixer = null;
      engine.vrm.humanoid.resetNormalizedPose(); requestAnimationFrame(updateRotationReadout);
    }
  }, [animation, currentTime, mode, pause, updateRotationReadout]);

  const importPosePhoto = useCallback(async (file) => {
    if (!file) return;
    if (!vrm) { setError('先にVRMモデルを読み込んでください。'); return; }
    if (!file.type.startsWith('image/')) { setError('画像ファイルを選択してください。'); return; }
    captureCancelledRef.current = false;
    setError('');
    setCaptureJob({ kind: 'photo', message: '写真を読み込んでいます…', progress: null });
    const url = setSourceFile(file, 'image');
    try {
      changeMode('pose');
      const image = await loadImageElement(url);
      setCaptureJob({ kind: 'photo', message: '人物のポーズを検出しています…', progress: null });
      const detected = firstPose(await detectPoseInImage(image));
      if (!detected) throw new Error('写真から人物の全身を検出できませんでした');
      const rotations = applyLandmarksToVRM(vrm, detected.worldLandmarks);
      if (!rotations?.size) throw new Error('検出した姿勢をVRMへ変換できませんでした');
      vrm.scene.updateMatrixWorld(true);
      updateRotationReadout();
      setCaptureJob({ kind: 'photo', message: `${rotations.size}ボーンへポーズを適用しました`, progress: 1, done: true });
      window.setTimeout(() => setCaptureJob((job) => job?.done ? null : job), 1800);
    } catch (captureError) {
      console.error(captureError);
      setCaptureJob(null);
      setError(`写真からのポーズ生成に失敗しました: ${captureError.message || '不明なエラー'}`);
    } finally {
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  }, [changeMode, setSourceFile, updateRotationReadout, vrm]);

  const importMotionVideo = useCallback(async (file) => {
    if (!file) return;
    if (!vrm) { setError('先にVRMモデルを読み込んでください。'); return; }
    if (!file.type.startsWith('video/')) { setError('動画ファイルを選択してください。'); return; }
    captureCancelledRef.current = false;
    setError(''); pause();
    setCaptureJob({ kind: 'video', message: '動画を準備しています…', progress: 0 });
    const url = setSourceFile(file, 'video');
    let video = null;
    try {
      video = await loadVideoElement(url);
      let calibration = null;
      let lastValidSample = null;
      const analyzed = await analyzePoseVideo(video, {
        fps: captureFps,
        isCancelled: () => captureCancelledRef.current,
        onFrame: (result, time) => {
          const pose = firstPose(result);
          if (!pose) {
            return lastValidSample ? { ...lastValidSample, time } : null;
          }
          const rotations = applyLandmarksToVRM(vrm, pose.worldLandmarks);
          if (!rotations?.size) return lastValidSample ? { ...lastValidSample, time } : null;
          calibration ??= createRootCalibration(pose.landmarks);
          const root = rootTranslationFromLandmarks(pose.landmarks, calibration)
            ?? lastValidSample?.root?.clone()
            ?? new THREE.Vector3(0, 1, 0);
          lastValidSample = { time, rotations, root };
          return lastValidSample;
        },
        onProgress: (progress, frame, total) => {
          setCaptureJob({
            kind: 'video',
            message: `動画を解析しています… ${frame} / ${total} フレーム`,
            progress,
          });
        },
      });
      if (captureCancelledRef.current) return;
      setCaptureJob({ kind: 'video', message: 'モーションを平滑化してVRMAを作成しています…', progress: 1 });
      const generated = createAnimationFromPoseSamples(analyzed.samples, analyzed.duration);
      const name = file.name.replace(/\.[^.]+$/, '') || '動画モーション';
      setMode('animation');
      installAnimation(generated, name, 0);
      const engine = engineRef.current;
      if (engine) {
        engine.animation = generated;
        engine.time = 0;
        attachAnimationToVRM(engine, generated, 0);
      }
      setCaptureJob({
        kind: 'video',
        message: `${generated.humanoidTracks.rotation.size}ボーンのVRMAを作成しました`,
        progress: 1,
        done: true,
      });
      window.setTimeout(() => setCaptureJob((job) => job?.done ? null : job), 2200);
    } catch (captureError) {
      console.error(captureError);
      setCaptureJob(null);
      if (captureError.name !== 'AbortError') {
        setError(`動画からのVRMA生成に失敗しました: ${captureError.message || '不明なエラー'}`);
      }
    } finally {
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      if (videoInputRef.current) videoInputRef.current.value = '';
      if (captureCancelledRef.current) setCaptureJob(null);
    }
  }, [captureFps, installAnimation, pause, setSourceFile, vrm]);

  const cancelCapture = useCallback(() => {
    captureCancelledRef.current = true;
    setCaptureJob((job) => job ? { ...job, message: '解析をキャンセルしています…' } : null);
  }, []);

  const addKey = useCallback(() => {
    const bone = selectedBoneRef.current;
    if (!bone || !selectedBoneName) return;
    let target = animation;
    if (!target) { target = createEmptyAnimation(duration); setAnimation(target); setAnimationName('新規アニメーション'); }
    const canonicalQuaternion = bone.quaternion.clone();
    if (vrm?.meta?.metaVersion === '0') { canonicalQuaternion.x *= -1; canonicalQuaternion.z *= -1; }
    upsertRotationKey(target, selectedBoneName, currentTime, canonicalQuaternion.normalize());
    target.duration = duration;
    const engine = engineRef.current;
    if (engine) { engine.animation = target; attachAnimationToVRM(engine, target, currentTime); }
    setAnimationRevision((value) => value + 1); setAnimation(target);
    requestAnimationFrame(updateRotationReadout);
  }, [animation, currentTime, duration, selectedBoneName, updateRotationReadout, vrm]);

  const deleteKey = useCallback(() => {
    if (!animation || !selectedBoneName || !removeRotationKey(animation, selectedBoneName, currentTime)) return;
    const engine = engineRef.current;
    if (engine) attachAnimationToVRM(engine, animation, currentTime);
    setAnimationRevision((value) => value + 1);
  }, [animation, currentTime, selectedBoneName]);

  const changeDuration = useCallback((value) => {
    const keyMax = animation
      ? Math.max(0, ...Array.from(animation.humanoidTracks.rotation.values()).flatMap((track) => Array.from(track.times))) : 0;
    const nextDuration = Math.max(Number(value) || 0.1, keyMax, 0.1);
    setDuration(nextDuration);
    if (animation) {
      animation.duration = nextDuration;
      const engine = engineRef.current;
      if (engine) attachAnimationToVRM(engine, animation, Math.min(currentTime, nextDuration));
      setAnimationRevision((revision) => revision + 1);
    }
  }, [animation, currentTime]);

  const selectedLabel = selectedBoneName ? BONE_LABELS[selectedBoneName] : 'ボーン未選択';
  const keyTimes = useMemo(() => getRotationKeyTimes(animation, selectedBoneName), [animation, selectedBoneName, animationRevision]);
  const trackCount = useMemo(() => countAnimationTracks(animation), [animation, animationRevision]);
  const keyCount = useMemo(() => countAnimationKeys(animation), [animation, animationRevision]);
  const hasKeyAtCurrentTime = keyTimes.some((time) => Math.abs(time - currentTime) < 1 / 120);

  const handleDrop = (event) => {
    event.preventDefault(); setDraggingFile(false);
    if (captureJob) return;
    const file = event.dataTransfer.files[0];
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    if (file.type.startsWith('image/')) importPosePhoto(file);
    else if (file.type.startsWith('video/')) importMotionVideo(file);
    else if (lowerName.endsWith('.vrma')) loadVrmaFile(file);
    else loadVrmFile(file);
  };

  return (
    <main className={`app ${mode === 'animation' ? 'animation-mode' : ''}`}
      onDragEnter={(event) => { event.preventDefault(); setDraggingFile(true); }} onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDraggingFile(false); }} onDrop={handleDrop}>
      <header className="topbar">
        <div className="brand"><span className="brand-mark">V</span><div><h1>VRM Pose Studio</h1><p>Humanoid animation editor</p></div></div>
        <nav className="mode-switch" aria-label="編集モード">
          <button disabled={Boolean(captureJob)} className={mode === 'pose' ? 'active' : ''} onClick={() => changeMode('pose')}>ポーズ</button>
          <button disabled={Boolean(captureJob)} className={mode === 'animation' ? 'active' : ''} onClick={() => changeMode('animation')}>アニメーション</button>
        </nav>
        <div className="header-actions">
          <div className="capture-actions">
            <button className="secondary-button capture-button" disabled={!vrm || Boolean(captureJob)} onClick={() => photoInputRef.current?.click()}>写真→ポーズ</button>
            <button className="secondary-button capture-button" disabled={!vrm || Boolean(captureJob)} onClick={() => videoInputRef.current?.click()}>動画→VRMA(試験中)</button>
            <select aria-label="動画解析フレームレート" title="動画解析フレームレート" value={captureFps} disabled={Boolean(captureJob)} onChange={(event) => setCaptureFps(Number(event.target.value))}>
              <option value="10">10fps</option><option value="15">15fps</option><option value="30">30fps</option>
            </select>
          </div>
          {mode === 'animation' && <button className="secondary-button" disabled={Boolean(captureJob)} onClick={() => vrmaInputRef.current?.click()}>VRMAを開く</button>}
          <button className="load-button" disabled={Boolean(captureJob)} onClick={() => vrmInputRef.current?.click()}>VRMを開く</button>
        </div>
        <input ref={vrmInputRef} type="file" accept=".vrm,model/gltf-binary" hidden onChange={(event) => loadVrmFile(event.target.files[0])} />
        <input ref={vrmaInputRef} type="file" accept=".vrma,model/gltf-binary" hidden onChange={(event) => loadVrmaFile(event.target.files[0])} />
        <input ref={photoInputRef} type="file" accept="image/*" hidden onChange={(event) => importPosePhoto(event.target.files[0])} />
        <input ref={videoInputRef} type="file" accept="video/mp4,video/webm,video/quicktime,video/*" hidden onChange={(event) => importMotionVideo(event.target.files[0])} />
      </header>

      <section className="workspace">
        <aside className="sidebar">
          <div className="model-card"><span className={`status-dot ${vrm ? 'ready' : ''}`} /><div><strong>{modelName}</strong><small>{vrm ? `${availableBones.size}ボーンを検出` : 'VRMを読み込んでください'}</small></div></div>
          <div className="sidebar-heading"><span>HUMANOID BONES</span>{vrm && <button onClick={resetAll}>全てリセット</button>}</div>
          <div className="bone-list">
            {BONE_GROUPS.map((group) => {
              const visibleBones = group.bones.filter(([name]) => availableBones.has(name));
              if (vrm && visibleBones.length === 0) return null;
              return <details key={group.label} open={!group.label.includes('指')}>
                <summary>{group.label}{vrm && <span>{visibleBones.length}</span>}</summary>
                <div className="bone-group">{(vrm ? visibleBones : group.bones).map(([name, label]) =>
                  <button key={name} disabled={!vrm} className={selectedBoneName === name ? 'selected' : ''} onClick={() => selectBone(name)}>
                    <span className={`bone-icon ${animation?.humanoidTracks.rotation.has(name) ? 'has-track' : ''}`} />{label}<small>{name}</small>
                  </button>)}</div>
              </details>;
            })}
          </div>
        </aside>

        <div className="stage">
          <div ref={viewportRef} className="viewport" />
          {!vrm && !loading && <button className="empty-state" onClick={() => vrmInputRef.current?.click()}><span className="upload-icon">↥</span><strong>VRMモデルをドロップ</strong><span>またはクリックしてファイルを選択</span></button>}
          {loading && <div className="loading"><span />ファイルを読み込んでいます…</div>}
          {captureJob && <div className={`capture-progress ${captureJob.done ? 'done' : ''}`}>
            <div className="capture-progress-heading"><strong>{captureJob.kind === 'video' ? '動画モーション生成' : '写真ポーズ生成'}</strong>{captureJob.kind === 'video' && !captureJob.done && <button onClick={cancelCapture}>キャンセル</button>}</div>
            <span>{captureJob.message}</span>
            {captureJob.progress != null && <div className="capture-progress-track"><i style={{ width: `${captureJob.progress * 100}%` }} /></div>}
          </div>}
          {captureSource && <div className="capture-source">
            {captureSource.type === 'image'
              ? <img src={captureSource.url} alt="ポーズ参照画像" />
              : <video src={captureSource.url} muted playsInline />}
            <span title={captureSource.name}>{captureSource.name}</span>
          </div>}
          {error && <div className="error-toast" role="alert">{error}</div>}
          {mode === 'animation' && animation && <div className="animation-badge"><strong>{animationName}</strong><span>{trackCount}トラック・{keyCount}キー</span></div>}
          <div className="view-help">ドラッグ：回転　右ドラッグ：移動　ホイール：ズーム</div>
        </div>
      </section>

      {mode === 'pose' ? <section className="control-panel">
        <BoneTitle selectedLabel={selectedLabel} selectedBoneName={selectedBoneName} />
        <AxisControls rotation={rotation} step={step} disabled={!selectedBoneName} onRotate={rotateBone} />
        <div className="step-control"><label htmlFor="step">増減幅</label><StepSelect step={step} setStep={setStep} /><button className="reset-button" disabled={!selectedBoneName} onClick={resetSelected}>選択をリセット</button></div>
      </section> : <section className="animation-panel">
        <div className="transport">
          <button className="transport-button" disabled={!animation || !vrm} onClick={togglePlayback}>{isPlaying ? 'Ⅱ' : '▶'}</button>
          <button className="transport-button" disabled={!animation} onClick={() => { pause(); seek(0); }}>■</button>
          <output>{formatTime(currentTime)} <span>/ {formatTime(duration)}</span></output>
          <label>速度 <select value={playbackSpeed} onChange={(event) => setPlaybackSpeed(Number(event.target.value))}><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1">1×</option><option value="2">2×</option></select></label>
          <label className="loop-toggle"><input type="checkbox" checked={loop} onChange={(event) => setLoop(event.target.checked)} />ループ</label>
          <label>長さ <input className="duration-input" type="number" min="0.1" step="0.1" value={duration} onChange={(event) => changeDuration(event.target.value)} /> 秒</label>
          <div className="transport-spacer" />
          {!animation && <button className="secondary-button" onClick={() => installAnimation(createEmptyAnimation(duration), '新規アニメーション')}>新規作成</button>}
          <button className="secondary-button" onClick={() => vrmaInputRef.current?.click()}>読込</button>
          <button className="export-button" disabled={!animation} onClick={() => downloadVRMA(animation, `${animationName}.vrma`)}>VRMA書出</button>
        </div>
        <div className="timeline">
          <div className="timeline-label"><strong>{selectedLabel}</strong><small>{keyTimes.length} keys</small></div>
          <div className="timeline-track"><div className="timeline-grid" />
            {keyTimes.map((time) => <button key={time} className="key-marker" style={{ left: `${(time / duration) * 100}%` }} title={`${time.toFixed(3)}秒`} onClick={() => { pause(); seek(time); }} />)}
            <div className="playhead" style={{ left: `${(currentTime / duration) * 100}%` }}><span /></div>
            <input aria-label="タイムライン" type="range" min="0" max={duration} step="0.001" value={currentTime} onChange={(event) => { pause(); seek(event.target.value); }} />
          </div>
        </div>
        <div className="animation-controls">
          <BoneTitle selectedLabel={selectedLabel} selectedBoneName={selectedBoneName} />
          <AxisControls rotation={rotation} step={step} disabled={!selectedBoneName} onRotate={rotateBone} />
          <div className="key-actions"><div className="key-action-row"><StepSelect step={step} setStep={setStep} /><button className="reset-button" disabled={!selectedBoneName} onClick={resetSelected}>姿勢をリセット</button></div>
            <div className="key-action-row"><button className="delete-key" disabled={!hasKeyAtCurrentTime} onClick={deleteKey}>キー削除</button><button className="add-key" disabled={!vrm || !selectedBoneName} onClick={addKey}>{hasKeyAtCurrentTime ? 'キーを更新' : 'キーを追加'}</button></div></div>
        </div>
      </section>}
      {draggingFile && <div className="drop-overlay">VRM・VRMA・写真・動画をドロップ</div>}
    </main>
  );
}

function BoneTitle({ selectedLabel, selectedBoneName }) {
  return <div className="selection-title"><span>選択中</span><strong>{selectedLabel}</strong>{selectedBoneName && <code>{selectedBoneName}</code>}</div>;
}

function AxisControls({ rotation, step, disabled, onRotate }) {
  return <div className="axis-controls">{['x', 'y', 'z'].map((axis) => <div className={`axis-row axis-${axis}`} key={axis}>
    <span className="axis-label">{axis.toUpperCase()}</span><button disabled={disabled} onClick={() => onRotate(axis, -step)}>−</button><output>{rotation[axis].toFixed(1)}°</output><button disabled={disabled} onClick={() => onRotate(axis, step)}>＋</button>
  </div>)}</div>;
}

function StepSelect({ step, setStep }) {
  return <select aria-label="角度の増減幅" value={step} onChange={(event) => setStep(Number(event.target.value))}><option value="0.1">0.1°</option><option value="1">1°</option><option value="5">5°</option><option value="15">15°</option></select>;
}
