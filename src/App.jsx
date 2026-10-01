import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { BONE_GROUPS, BONE_LABELS } from './bones.js';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function roundedDegrees(value) {
  const degrees = THREE.MathUtils.radToDeg(value);
  return Math.abs(degrees) < 0.005 ? 0 : Math.round(degrees * 10) / 10;
}

export default function App() {
  const viewportRef = useRef(null);
  const fileInputRef = useRef(null);
  const engineRef = useRef(null);
  const selectedBoneRef = useRef(null);
  const [vrm, setVrm] = useState(null);
  const [modelName, setModelName] = useState('モデル未読込');
  const [availableBones, setAvailableBones] = useState(new Set());
  const [selectedBoneName, setSelectedBoneName] = useState(null);
  const [rotation, setRotation] = useState({ x: 0, y: 0, z: 0 });
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [draggingFile, setDraggingFile] = useState(false);

  const updateRotationReadout = useCallback(() => {
    const bone = selectedBoneRef.current;
    if (!bone) return;
    setRotation({
      x: roundedDegrees(bone.rotation.x),
      y: roundedDegrees(bone.rotation.y),
      z: roundedDegrees(bone.rotation.z),
    });
  }, []);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x17191d);

    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
    camera.position.set(0, 1.35, 3.4);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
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
    const transformHelper = transform.getHelper();
    scene.add(transformHelper);
    transform.addEventListener('dragging-changed', (event) => {
      controls.enabled = !event.value;
    });
    transform.addEventListener('objectChange', updateRotationReadout);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4050, 2.2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.8);
    keyLight.position.set(2.5, 4, 3);
    keyLight.castShadow = true;
    scene.add(keyLight);

    const grid = new THREE.GridHelper(12, 24, 0x454a54, 0x292d34);
    scene.add(grid);

    const resize = () => {
      const { clientWidth, clientHeight } = container;
      camera.aspect = clientWidth / Math.max(clientHeight, 1);
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight, false);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    const clock = new THREE.Clock();
    let frameId;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const delta = clock.getDelta();
      engineRef.current?.vrm?.update(delta);
      controls.update();
      renderer.render(scene, camera);
    };

    engineRef.current = { scene, camera, renderer, controls, transform, vrm: null };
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

  const loadFile = useCallback(async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.vrm')) {
      setError('拡張子が .vrm のファイルを選択してください。');
      return;
    }

    const engine = engineRef.current;
    if (!engine) return;
    setLoading(true);
    setError('');
    engine.transform.detach();
    selectedBoneRef.current = null;
    setSelectedBoneName(null);

    const objectUrl = URL.createObjectURL(file);
    try {
      const loader = new GLTFLoader();
      loader.crossOrigin = 'anonymous';
      loader.register((parser) => new VRMLoaderPlugin(parser));
      const gltf = await loader.loadAsync(objectUrl);
      const nextVrm = gltf.userData.vrm;
      if (!nextVrm?.humanoid) throw new Error('Humanoid情報が見つかりません');

      if (engine.vrm) {
        engine.scene.remove(engine.vrm.scene);
        VRMUtils.deepDispose(engine.vrm.scene);
      }

      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      VRMUtils.combineSkeletons(gltf.scene);
      nextVrm.scene.traverse((object) => {
        object.frustumCulled = false;
        if (object.isMesh) {
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });

      engine.vrm = nextVrm;
      engine.scene.add(nextVrm.scene);
      const found = new Set();
      for (const [name] of BONE_GROUPS.flatMap((group) => group.bones)) {
        if (nextVrm.humanoid.getNormalizedBoneNode(name)) found.add(name);
      }

      setVrm(nextVrm);
      setAvailableBones(found);
      setModelName(nextVrm.meta?.name || file.name.replace(/\.vrm$/i, ''));
      frameModel(nextVrm);
    } catch (loadError) {
      console.error(loadError);
      setError(`読み込みに失敗しました: ${loadError.message || '不明なエラー'}`);
    } finally {
      URL.revokeObjectURL(objectUrl);
      setLoading(false);
    }
  }, [frameModel]);

  const selectBone = useCallback((name) => {
    const engine = engineRef.current;
    const bone = engine?.vrm?.humanoid.getNormalizedBoneNode(name);
    if (!bone) return;
    selectedBoneRef.current = bone;
    setSelectedBoneName(name);
    engine.transform.attach(bone);
    requestAnimationFrame(updateRotationReadout);
  }, [updateRotationReadout]);

  const rotateBone = useCallback((axis, amount) => {
    const bone = selectedBoneRef.current;
    if (!bone) return;
    bone.rotation[axis] += amount * DEG_TO_RAD;
    bone.rotation[axis] = THREE.MathUtils.euclideanModulo(
      bone.rotation[axis] + Math.PI,
      Math.PI * 2,
    ) - Math.PI;
    bone.updateMatrixWorld(true);
    updateRotationReadout();
  }, [updateRotationReadout]);

  const resetSelected = useCallback(() => {
    const bone = selectedBoneRef.current;
    if (!bone) return;
    bone.rotation.set(0, 0, 0);
    bone.updateMatrixWorld(true);
    updateRotationReadout();
  }, [updateRotationReadout]);

  const resetAll = useCallback(() => {
    if (!vrm) return;
    for (const name of availableBones) {
      const bone = vrm.humanoid.getNormalizedBoneNode(name);
      bone?.rotation.set(0, 0, 0);
    }
    vrm.scene.updateMatrixWorld(true);
    updateRotationReadout();
  }, [availableBones, updateRotationReadout, vrm]);

  const selectedLabel = selectedBoneName ? BONE_LABELS[selectedBoneName] : 'ボーン未選択';
  const boneCount = useMemo(() => availableBones.size, [availableBones]);

  return (
    <main
      className="app"
      onDragEnter={(event) => { event.preventDefault(); setDraggingFile(true); }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDraggingFile(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDraggingFile(false);
        loadFile(event.dataTransfer.files[0]);
      }}
    >
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">V</span>
          <div>
            <h1>VRM Pose Studio</h1>
            <p>Humanoid bone editor</p>
          </div>
        </div>
        <div className="model-status">
          <span className={`status-dot ${vrm ? 'ready' : ''}`} />
          <div>
            <strong>{modelName}</strong>
            <small>{vrm ? `${boneCount}ボーンを検出` : 'VRMを読み込んでください'}</small>
          </div>
        </div>
        <button className="load-button" onClick={() => fileInputRef.current?.click()}>
          VRMを開く
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".vrm,model/gltf-binary"
          hidden
          onChange={(event) => loadFile(event.target.files[0])}
        />
      </header>

      <section className="workspace">
        <aside className="sidebar">
          <div className="sidebar-heading">
            <span>HUMANOID BONES</span>
            {vrm && <button onClick={resetAll}>全てリセット</button>}
          </div>
          <div className="bone-list">
            {BONE_GROUPS.map((group) => {
              const visibleBones = group.bones.filter(([name]) => availableBones.has(name));
              if (vrm && visibleBones.length === 0) return null;
              return (
                <details key={group.label} open={!group.label.includes('指')}>
                  <summary>
                    {group.label}
                    {vrm && <span>{visibleBones.length}</span>}
                  </summary>
                  <div className="bone-group">
                    {(vrm ? visibleBones : group.bones).map(([name, label]) => (
                      <button
                        key={name}
                        disabled={!vrm}
                        className={selectedBoneName === name ? 'selected' : ''}
                        onClick={() => selectBone(name)}
                      >
                        <span className="bone-icon" />
                        {label}
                        <small>{name}</small>
                      </button>
                    ))}
                  </div>
                </details>
              );
            })}
          </div>
        </aside>

        <div className="stage">
          <div ref={viewportRef} className="viewport" />
          {!vrm && !loading && (
            <button className="empty-state" onClick={() => fileInputRef.current?.click()}>
              <span className="upload-icon">↥</span>
              <strong>VRMモデルをドロップ</strong>
              <span>またはクリックしてファイルを選択</span>
            </button>
          )}
          {loading && <div className="loading"><span />モデルを読み込んでいます…</div>}
          {error && <div className="error-toast" role="alert">{error}</div>}
          <div className="view-help">ドラッグ：回転　右ドラッグ：移動　ホイール：ズーム</div>
        </div>
      </section>

      <section className="control-panel">
        <div className="selection-title">
          <span>選択中</span>
          <strong>{selectedLabel}</strong>
          {selectedBoneName && <code>{selectedBoneName}</code>}
        </div>
        <div className="axis-controls">
          {['x', 'y', 'z'].map((axis) => (
            <div className={`axis-row axis-${axis}`} key={axis}>
              <span className="axis-label">{axis.toUpperCase()}</span>
              <button disabled={!selectedBoneName} onClick={() => rotateBone(axis, -step)}>−</button>
              <output>{rotation[axis].toFixed(1)}°</output>
              <button disabled={!selectedBoneName} onClick={() => rotateBone(axis, step)}>＋</button>
            </div>
          ))}
        </div>
        <div className="step-control">
          <label htmlFor="step">増減幅</label>
          <select id="step" value={step} onChange={(event) => setStep(Number(event.target.value))}>
            <option value="0.1">0.1°</option>
            <option value="1">1°</option>
            <option value="5">5°</option>
            <option value="15">15°</option>
          </select>
          <button className="reset-button" disabled={!selectedBoneName} onClick={resetSelected}>
            選択をリセット
          </button>
        </div>
      </section>

      {draggingFile && <div className="drop-overlay">ここにVRMファイルをドロップ</div>}
    </main>
  );
}
