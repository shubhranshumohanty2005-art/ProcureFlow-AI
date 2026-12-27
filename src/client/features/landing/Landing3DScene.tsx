import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { createDocumentTextures } from './documentTextures';

function clamp(v: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Smooth bell curve peaking at 1.0 around `center`, tapering to 0 outside `radius`. */
function stageWeight(p: number, center: number, inner = 0.38, outer = 0.92): number {
  const d = Math.abs(p - center);
  if (d <= inner) return 1;
  if (d >= outer) return 0;
  return 1 - smoothstep(inner, outer, d);
}

function createDustTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(248, 210, 160, 0.85)');
    grad.addColorStop(0.45, 'rgba(232, 174, 108, 0.25)');
    grad.addColorStop(1, 'rgba(232, 174, 108, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShieldShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, 1.48);
  s.quadraticCurveTo(0.62, 1.38, 1.12, 1.08);
  s.lineTo(1.06, -0.05);
  s.quadraticCurveTo(0.95, -0.96, 0, -1.52);
  s.quadraticCurveTo(-0.95, -0.96, -1.06, -0.05);
  s.lineTo(-1.12, 1.08);
  s.quadraticCurveTo(-0.62, 1.38, 0, 1.48);
  return s;
}

function setGroupOpacity(group: THREE.Object3D, opacity: number) {
  group.visible = opacity > 0.008;
  if (!group.visible) return;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if ('opacity' in m) {
          const baseOpacity =
            typeof m.userData.baseOpacity === 'number' ? m.userData.baseOpacity : 1;
          m.transparent = opacity < 0.995 || baseOpacity < 0.995;
          m.opacity = baseOpacity * opacity;
        }
      }
    }
  });
}

// Camera waypoints per chapter (x, y, z) for desktop right/left framing
const CAMERA_POSITIONS: readonly [number, number, number][] = [
  [-0.55, 0.35, 6.2], // 0 Request
  [0.75, 0.95, 5.7], // 1 Approve (slightly elevated to watch the stamp descend)
  [-0.45, 0.35, 6.85], // 2 Quote (pulled back for the triad fan)
  [0.55, 0.25, 5.85], // 3 Order
  [-0.85, 1.15, 6.3], // 4 Receive (three-quarter view over open parcel flaps)
  [0.95, 0.55, 6.6], // 5 Match (angled to read all three parallel plates)
  [-0.5, 0.35, 5.95], // 6 Protect (heroic shield framing)
  [0.3, 0.45, 5.75], // 7 Pay (calm poised voucher)
];

const ARTIFACT_DESKTOP_X: readonly number[] = [1.35, -1.3, 1.15, -1.3, 1.35, -1.2, 1.3, -1.15];

export interface Landing3DSceneProps {
  progressRef: React.MutableRefObject<number>;
  activeRef: React.MutableRefObject<boolean>;
  onContextLost?: () => void;
}

export default function Landing3DScene({
  progressRef,
  activeRef,
  onContextLost,
}: Landing3DSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      onContextLost?.();
      return undefined;
    }

    const isNarrow = () => container.clientWidth < 768;
    const getDpr = () => Math.min(window.devicePixelRatio || 1, isNarrow() ? 1.5 : 2);
    renderer.setPixelRatio(getDpr());
    renderer.setSize(container.clientWidth || 1, container.clientHeight || 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x09090b, 1);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      onContextLost?.();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x09090b, 0.048);

    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 1) / (container.clientHeight || 1),
      0.1,
      60,
    );
    camera.position.set(0, 0.4, 6.4);

    // ── Studio Lighting ──
    const hemi = new THREE.HemisphereLight(0x4b4f62, 0x1a1410, 0.78);
    scene.add(hemi);

    const warmKey = new THREE.SpotLight(0xf6be82, 34, 30, Math.PI / 4.8, 0.65, 1.25);
    warmKey.position.set(5.5, 6.5, 6.5);
    scene.add(warmKey);

    const frontFill = new THREE.DirectionalLight(0xfff1df, 0.95);
    frontFill.position.set(0.5, 1.8, 7.5);
    scene.add(frontFill);

    const coolRim = new THREE.DirectionalLight(0x7087ad, 1.35);
    coolRim.position.set(-5.5, 3.2, -5.0);
    scene.add(coolRim);

    const warmAccent = new THREE.PointLight(0xe8a463, 2.8, 10, 1.6);
    warmAccent.position.set(2.2, 0.8, 3.0);
    scene.add(warmAccent);

    // ── Shared Disposable Resource Registry ──
    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(res: T): T => {
      disposables.push(res);
      return res;
    };

    const textures = createDocumentTextures();
    const dustTex = track(createDustTexture());

    // ── Shared Materials ──
    const brassMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xd8a366,
        metalness: 0.88,
        roughness: 0.28,
      }),
    );
    const darkMetalMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x19181d,
        metalness: 0.72,
        roughness: 0.34,
      }),
    );
    const walnutMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x3b261b,
        metalness: 0.08,
        roughness: 0.56,
      }),
    );
    const paperEdgeMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xdcd2c2,
        roughness: 0.92,
        metalness: 0.0,
      }),
    );

    // ── Grounded Studio Floor & Brass Calibration Rings ──
    const stageFloor = new THREE.Group();
    stageFloor.position.y = -2.18;
    scene.add(stageFloor);

    const floorDisk = new THREE.Mesh(
      track(new THREE.CircleGeometry(14, 64)),
      track(
        new THREE.MeshStandardMaterial({
          color: 0x0e0d11,
          roughness: 0.94,
          metalness: 0.12,
        }),
      ),
    );
    floorDisk.rotation.x = -Math.PI / 2;
    stageFloor.add(floorDisk);

    [2.1, 3.15, 4.4].forEach((r, i) => {
      const ring = new THREE.Mesh(
        track(new THREE.RingGeometry(r, r + 0.018, 96)),
        track(
          new THREE.MeshBasicMaterial({
            color: 0xd8a366,
            transparent: true,
            opacity: i === 0 ? 0.22 : i === 1 ? 0.11 : 0.06,
            side: THREE.DoubleSide,
          }),
        ),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.01;
      stageFloor.add(ring);
    });

    // Subtle floating warm dust motes
    const dustCount = 90;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * 14;
      dustPos[i * 3 + 1] = (Math.random() - 0.42) * 7.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 9 - 1;
    }
    const dustGeo = track(new THREE.BufferGeometry());
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = track(
      new THREE.PointsMaterial({
        map: dustTex,
        size: 0.14,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    scene.add(dustPoints);

    // ── Primary Traveling Artifact Root ──
    const traveler = new THREE.Group();
    scene.add(traveler);

    // =========================================================================
    // STAGES 0–3: THE DOCUMENT (Request → Approve → Quote → Order)
    // =========================================================================
    const sheetGroup = new THREE.Group();
    traveler.add(sheetGroup);

    const sheetW = 2.05;
    const sheetH = 2.72;
    const sheetThick = 0.045;
    const sheetBaseGeo = track(new THREE.BoxGeometry(sheetW, sheetH, sheetThick));
    const sheetBase = new THREE.Mesh(sheetBaseGeo, paperEdgeMat);
    sheetGroup.add(sheetBase);

    // Stacked front face layers for silky crossfades across stages 0–3
    const faceGeo = track(new THREE.PlaneGeometry(sheetW - 0.02, sheetH - 0.02));
    const faceRequestMat = track(
      new THREE.MeshStandardMaterial({
        map: textures.request,
        roughness: 0.85,
        metalness: 0.02,
        transparent: true,
        opacity: 1,
      }),
    );
    const faceApproveMat = track(
      new THREE.MeshStandardMaterial({
        map: textures.approve,
        roughness: 0.85,
        metalness: 0.02,
        transparent: true,
        opacity: 0,
      }),
    );
    const faceQuoteMat = track(
      new THREE.MeshStandardMaterial({
        map: textures.quoteMain,
        roughness: 0.85,
        metalness: 0.02,
        transparent: true,
        opacity: 0,
      }),
    );
    const faceOrderMat = track(
      new THREE.MeshStandardMaterial({
        map: textures.order,
        roughness: 0.78,
        metalness: 0.05,
        transparent: true,
        opacity: 0,
      }),
    );

    const addFace = (mat: THREE.MeshStandardMaterial, z: number) => {
      const m = new THREE.Mesh(faceGeo, mat);
      m.position.z = z;
      sheetGroup.add(m);
      return m;
    };
    const faceRequest = addFace(faceRequestMat, sheetThick / 2 + 0.002);
    const faceApprove = addFace(faceApproveMat, sheetThick / 2 + 0.004);
    const faceQuote = addFace(faceQuoteMat, sheetThick / 2 + 0.006);
    const faceOrder = addFace(faceOrderMat, sheetThick / 2 + 0.008);

    // Subtle matte cream back face
    const backFace = new THREE.Mesh(
      faceGeo,
      track(new THREE.MeshStandardMaterial({ color: 0xddd3c4, roughness: 0.92 })),
    );
    backFace.rotation.y = Math.PI;
    backFace.position.z = -(sheetThick / 2 + 0.002);
    sheetGroup.add(backFace);

    // Stage 1: Embossed Approval Seal + Descending Turned Stamp Prop
    const sealMat = track(
      new THREE.MeshBasicMaterial({
        map: textures.stampSeal,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const sealMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(0.95, 0.95)), sealMat);
    sealMesh.position.set(0.36, -0.52, sheetThick / 2 + 0.015);
    sheetGroup.add(sealMesh);

    const sealPulseMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xd98456,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const sealPulse = new THREE.Mesh(track(new THREE.RingGeometry(0.42, 0.48, 48)), sealPulseMat);
    sealPulse.position.set(0.36, -0.52, sheetThick / 2 + 0.014);
    sheetGroup.add(sealPulse);

    const stampTool = new THREE.Group();
    const handleProfile = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.34, 0.0),
      new THREE.Vector2(0.34, 0.12),
      new THREE.Vector2(0.18, 0.24),
      new THREE.Vector2(0.12, 0.45),
      new THREE.Vector2(0.16, 0.68),
      new THREE.Vector2(0.24, 0.96),
      new THREE.Vector2(0.21, 1.16),
      new THREE.Vector2(0.0, 1.24),
    ];
    const stampHandle = new THREE.Mesh(
      track(new THREE.LatheGeometry(handleProfile, 32)),
      walnutMat,
    );
    stampHandle.position.y = 0.14;
    stampTool.add(stampHandle);

    const stampBase = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.44, 0.48, 0.12, 36)),
      brassMat,
    );
    stampBase.position.y = 0.06;
    stampTool.add(stampBase);

    const stampPad = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.46, 0.46, 0.05, 36)),
      track(new THREE.MeshStandardMaterial({ color: 0x8f3320, roughness: 0.72 })),
    );
    stampPad.position.y = -0.025;
    stampTool.add(stampPad);
    stampTool.rotation.x = Math.PI / 2;
    stampTool.position.set(0.36, -0.52, 0.9);
    stampTool.visible = false;
    sheetGroup.add(stampTool);

    // Stage 2: Left & Right Quote Folios + Selection Brass Frame
    const sideSheetGeo = track(new THREE.BoxGeometry(1.72, 2.32, 0.032));
    const sideFaceGeo = track(new THREE.PlaneGeometry(1.7, 2.3));

    const quoteLeftGroup = new THREE.Group();
    quoteLeftGroup.add(new THREE.Mesh(sideSheetGeo, paperEdgeMat));
    const quoteLeftFace = new THREE.Mesh(
      sideFaceGeo,
      track(new THREE.MeshStandardMaterial({ map: textures.quoteLeft, roughness: 0.88 })),
    );
    quoteLeftFace.position.z = 0.018;
    quoteLeftGroup.add(quoteLeftFace);
    quoteLeftGroup.visible = false;
    sheetGroup.add(quoteLeftGroup);

    const quoteRightGroup = new THREE.Group();
    quoteRightGroup.add(new THREE.Mesh(sideSheetGeo, paperEdgeMat));
    const quoteRightFace = new THREE.Mesh(
      sideFaceGeo,
      track(new THREE.MeshStandardMaterial({ map: textures.quoteRight, roughness: 0.88 })),
    );
    quoteRightFace.position.z = 0.018;
    quoteRightGroup.add(quoteRightFace);
    quoteRightGroup.visible = false;
    sheetGroup.add(quoteRightGroup);

    const quoteFrameMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xe3ae70,
        metalness: 0.9,
        roughness: 0.24,
        transparent: true,
        opacity: 0,
      }),
    );
    const quoteFrame = new THREE.Group();
    const frameThick = 0.045;
    const fTop = new THREE.Mesh(track(new THREE.BoxGeometry(sheetW + 0.14, frameThick, 0.06)), quoteFrameMat);
    fTop.position.y = sheetH / 2 + 0.05;
    const fBot = fTop.clone();
    fBot.position.y = -(sheetH / 2 + 0.05);
    const fLeft = new THREE.Mesh(track(new THREE.BoxGeometry(frameThick, sheetH + 0.14, 0.06)), quoteFrameMat);
    fLeft.position.x = -(sheetW / 2 + 0.05);
    const fRight = fLeft.clone();
    fRight.position.x = sheetW / 2 + 0.05;
    quoteFrame.add(fTop, fBot, fLeft, fRight);
    quoteFrame.position.z = 0.02;
    sheetGroup.add(quoteFrame);

    // Stage 3: Purchase Order Gold Spine & Top Clasp
    const orderTrimGroup = new THREE.Group();
    const goldSpine = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.065, sheetH + 0.02, sheetThick + 0.03)),
      brassMat,
    );
    goldSpine.position.x = -sheetW / 2 - 0.01;
    const goldClasp = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.68, 0.11, sheetThick + 0.05)),
      brassMat,
    );
    goldClasp.position.set(0, sheetH / 2 + 0.02, 0.01);
    orderTrimGroup.add(goldSpine, goldClasp);
    orderTrimGroup.visible = false;
    sheetGroup.add(orderTrimGroup);

    // =========================================================================
    // STAGE 4: WAREHOUSE PARCEL (Receive / GRN)
    // =========================================================================
    const parcelGroup = new THREE.Group();
    traveler.add(parcelGroup);

    const kraftMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xa67c52,
        roughness: 0.86,
        metalness: 0.02,
      }),
    );
    const kraftInnerMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x6f5034,
        roughness: 0.92,
      }),
    );
    const tapeMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xcab087,
        roughness: 0.62,
        metalness: 0.04,
      }),
    );

    const pW = 2.0;
    const pH = 1.48;
    const pD = 1.65;
    const wall = 0.06;

    // Bottom + 4 walls (hollow top so flaps reveal dark interior)
    const pBottom = new THREE.Mesh(track(new THREE.BoxGeometry(pW, wall, pD)), kraftMat);
    pBottom.position.y = -pH / 2 + wall / 2;
    parcelGroup.add(pBottom);

    const pFront = new THREE.Mesh(track(new THREE.BoxGeometry(pW, pH, wall)), kraftMat);
    pFront.position.z = pD / 2 - wall / 2;
    parcelGroup.add(pFront);

    const pBack = pFront.clone();
    pBack.position.z = -pD / 2 + wall / 2;
    parcelGroup.add(pBack);

    const pLeft = new THREE.Mesh(track(new THREE.BoxGeometry(wall, pH, pD)), kraftMat);
    pLeft.position.x = -pW / 2 + wall / 2;
    parcelGroup.add(pLeft);

    const pRight = pLeft.clone();
    pRight.position.x = pW / 2 - wall / 2;
    parcelGroup.add(pRight);

    // Inner dark liner floor
    const pLiner = new THREE.Mesh(
      track(new THREE.BoxGeometry(pW - wall * 2.1, pH * 0.82, pD - wall * 2.1)),
      kraftInnerMat,
    );
    pLiner.position.y = -0.1;
    parcelGroup.add(pLiner);

    // Shipping label on front face
    const parcelLabelMesh = new THREE.Mesh(
      track(new THREE.PlaneGeometry(1.18, 0.78)),
      track(new THREE.MeshStandardMaterial({ map: textures.parcelLabel, roughness: 0.82 })),
    );
    parcelLabelMesh.position.set(-0.18, 0.04, pD / 2 + 0.008);
    parcelGroup.add(parcelLabelMesh);

    // Vertical tape strip on front face
    const frontTape = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.44, 0.02)), tapeMat);
    frontTape.position.set(0.58, pH / 2 - 0.22, pD / 2 + 0.006);
    parcelGroup.add(frontTape);

    // Hinged top flaps (left/right side flaps + front/back main flaps)
    const flapFrontPivot = new THREE.Group();
    flapFrontPivot.position.set(0, pH / 2, pD / 2 - wall / 2);
    const flapFrontMesh = new THREE.Mesh(track(new THREE.BoxGeometry(pW - 0.02, 0.04, pD / 2)), kraftMat);
    flapFrontMesh.position.z = -pD / 4;
    flapFrontPivot.add(flapFrontMesh);
    parcelGroup.add(flapFrontPivot);

    const flapBackPivot = new THREE.Group();
    flapBackPivot.position.set(0, pH / 2, -pD / 2 + wall / 2);
    const flapBackMesh = new THREE.Mesh(track(new THREE.BoxGeometry(pW - 0.02, 0.04, pD / 2)), kraftMat);
    flapBackMesh.position.z = pD / 4;
    flapBackPivot.add(flapBackMesh);
    parcelGroup.add(flapBackPivot);

    const flapLeftPivot = new THREE.Group();
    flapLeftPivot.position.set(-pW / 2 + wall / 2, pH / 2 - 0.015, 0);
    const flapLeftMesh = new THREE.Mesh(track(new THREE.BoxGeometry(pW / 2 - 0.04, 0.036, pD - 0.08)), kraftMat);
    flapLeftMesh.position.x = pW / 4 - 0.02;
    flapLeftPivot.add(flapLeftMesh);
    parcelGroup.add(flapLeftPivot);

    const flapRightPivot = new THREE.Group();
    flapRightPivot.position.set(pW / 2 - wall / 2, pH / 2 - 0.015, 0);
    const flapRightMesh = new THREE.Mesh(track(new THREE.BoxGeometry(pW / 2 - 0.04, 0.036, pD - 0.08)), kraftMat);
    flapRightMesh.position.x = -pW / 4 + 0.02;
    flapRightPivot.add(flapRightMesh);
    parcelGroup.add(flapRightPivot);

    // Subtle brass corner edge accents
    const cornerGeo = track(new THREE.BoxGeometry(0.18, 0.035, 0.18));
    [-1, 1].forEach((sx) => {
      [-1, 1].forEach((sz) => {
        const c = new THREE.Mesh(cornerGeo, brassMat);
        c.position.set(sx * (pW / 2 - 0.06), -pH / 2 + 0.02, sz * (pD / 2 - 0.06));
        parcelGroup.add(c);
      });
    });

    parcelGroup.visible = false;

    // =========================================================================
    // STAGE 5: THREE-WAY INVOICE MATCH (PO · GRN · Invoice plates + Scan Beam)
    // =========================================================================
    const matchGroup = new THREE.Group();
    traveler.add(matchGroup);

    const plateGeo = track(new THREE.BoxGeometry(1.92, 2.4, 0.035));
    const plateFaceGeo = track(new THREE.PlaneGeometry(1.88, 2.36));

    const makePlate = (tex: THREE.CanvasTexture, rimColor: number) => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        plateGeo,
        track(
          new THREE.MeshStandardMaterial({
            color: rimColor,
            metalness: 0.65,
            roughness: 0.32,
            transparent: true,
            opacity: 1,
          }),
        ),
      );
      g.add(body);
      const faceMat = track(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.38,
          metalness: 0.18,
          transparent: true,
          opacity: 0.96,
        }),
      );
      faceMat.userData.baseOpacity = 0.96;
      const face = new THREE.Mesh(plateFaceGeo, faceMat);
      face.position.z = 0.02;
      g.add(face);
      return g;
    };

    const platePO = makePlate(textures.matchPO, 0x8f6b44);
    const plateGRN = makePlate(textures.matchGRN, 0x3b6954);
    const plateINV = makePlate(textures.matchINV, 0x9b6b38);
    matchGroup.add(platePO, plateGRN, plateINV);

    // Warm scanning laser plane sweeping vertically across all three plates
    const scanBarMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xf4b878,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const scanBar = new THREE.Mesh(track(new THREE.PlaneGeometry(2.55, 0.045)), scanBarMat);
    scanBar.position.z = 0.72;
    matchGroup.add(scanBar);

    const scanHaloMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xe89e58,
        transparent: true,
        opacity: 0.18,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const scanHalo = new THREE.Mesh(track(new THREE.PlaneGeometry(2.55, 0.28)), scanHaloMat);
    scanHalo.position.z = 0.71;
    matchGroup.add(scanHalo);
    matchGroup.visible = false;

    // =========================================================================
    // STAGE 6: ANOMALY & FRAUD SHIELD (Protect)
    // =========================================================================
    const shieldGroup = new THREE.Group();
    traveler.add(shieldGroup);

    const shieldShape = createShieldShape();
    const shieldBodyGeo = track(
      new THREE.ExtrudeGeometry(shieldShape, {
        depth: 0.16,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.055,
        bevelSegments: 4,
      }),
    );
    shieldBodyGeo.center();
    const shieldBody = new THREE.Mesh(shieldBodyGeo, darkMetalMat);
    shieldGroup.add(shieldBody);

    // Brushed-brass perimeter rim
    const shieldRimGeo = track(
      new THREE.ExtrudeGeometry(shieldShape, {
        depth: 0.09,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.085,
        bevelSegments: 3,
      }),
    );
    shieldRimGeo.center();
    const shieldRim = new THREE.Mesh(shieldRimGeo, brassMat);
    shieldRim.position.z = -0.025;
    shieldRim.scale.set(1.03, 1.03, 1);
    shieldGroup.add(shieldRim);

    const shieldCrest = new THREE.Mesh(
      track(new THREE.PlaneGeometry(1.75, 2.15)),
      track(
        new THREE.MeshBasicMaterial({
          map: textures.shieldCrest,
          transparent: true,
          opacity: 1,
          depthWrite: false,
        }),
      ),
    );
    shieldCrest.position.z = 0.165;
    shieldGroup.add(shieldCrest);

    // Orbiting protective ring
    const shieldRing = new THREE.Mesh(
      track(new THREE.TorusGeometry(1.72, 0.014, 12, 96)),
      brassMat,
    );
    shieldRing.rotation.x = 1.25;
    shieldRing.rotation.y = 0.35;
    shieldGroup.add(shieldRing);

    // Deflected small anomaly pips around the perimeter
    const pipGeo = track(new THREE.OctahedronGeometry(0.065, 0));
    const pipMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xd9704a,
        emissive: 0x7c2d12,
        emissiveIntensity: 0.65,
        roughness: 0.35,
      }),
    );
    const pips: THREE.Mesh[] = [];
    for (let i = 0; i < 6; i++) {
      const pip = new THREE.Mesh(pipGeo, pipMat);
      pips.push(pip);
      shieldGroup.add(pip);
    }
    shieldGroup.visible = false;

    // =========================================================================
    // STAGE 7: PAYMENT SETTLEMENT VOUCHER (Pay)
    // =========================================================================
    const payGroup = new THREE.Group();
    traveler.add(payGroup);

    const plaqueW = 2.95;
    const plaqueH = 1.84;
    const plaqueD = 0.12;
    const plaqueBody = new THREE.Mesh(
      track(new THREE.BoxGeometry(plaqueW, plaqueH, plaqueD)),
      darkMetalMat,
    );
    payGroup.add(plaqueBody);

    // Brushed gold outer rim bars
    const pTopBar = new THREE.Mesh(
      track(new THREE.BoxGeometry(plaqueW + 0.07, 0.045, plaqueD + 0.03)),
      brassMat,
    );
    pTopBar.position.y = plaqueH / 2;
    const pBotBar = pTopBar.clone();
    pBotBar.position.y = -plaqueH / 2;
    const pLeftBar = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.045, plaqueH + 0.07, plaqueD + 0.03)),
      brassMat,
    );
    pLeftBar.position.x = -plaqueW / 2;
    const pRightBar = pLeftBar.clone();
    pRightBar.position.x = plaqueW / 2;
    payGroup.add(pTopBar, pBotBar, pLeftBar, pRightBar);

    const plaqueFace = new THREE.Mesh(
      track(new THREE.PlaneGeometry(plaqueW - 0.04, plaqueH - 0.04)),
      track(
        new THREE.MeshStandardMaterial({
          map: textures.payment,
          roughness: 0.34,
          metalness: 0.25,
        }),
      ),
    );
    plaqueFace.position.z = plaqueD / 2 + 0.006;
    payGroup.add(plaqueFace);

    const payHalo = new THREE.Mesh(
      track(new THREE.RingGeometry(1.82, 1.855, 96)),
      track(
        new THREE.MeshBasicMaterial({
          color: 0xe5b275,
          transparent: true,
          opacity: 0.26,
          side: THREE.DoubleSide,
        }),
      ),
    );
    payHalo.position.z = -0.18;
    payGroup.add(payHalo);
    payGroup.visible = false;

    // ── Pointer Parallax ──
    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      pointerTarget.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      pointerTarget.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    // ── Resize Observer ──
    const handleResize = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(getDpr());
      renderer.setSize(w, h);
    };
    const resizeObs = new ResizeObserver(handleResize);
    resizeObs.observe(container);

    // ── Render Loop (pauses cleanly when tab hidden or story scrolled out) ──
    let smoothedP = clamp(progressRef.current, 0, 7);
    let lastTime = performance.now();
    let elapsed = 0;
    let rafId = 0;
    let disposed = false;

    const camPosVec = new THREE.Vector3();
    const lookTargetVec = new THREE.Vector3();
    const smoothedLook = new THREE.Vector3();

    const frame = (now: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(frame);
      if (document.hidden || !activeRef.current) {
        lastTime = now;
        return;
      }

      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      elapsed += dt;

      const targetP = clamp(progressRef.current, 0, 7);
      const damp = 1 - Math.exp(-5.4 * dt);
      smoothedP += (targetP - smoothedP) * damp;
      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * (1 - Math.exp(-4 * dt));
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * (1 - Math.exp(-4 * dt));

      const p = smoothedP;
      const narrow = isNarrow();

      // Interpolate camera waypoint
      const idx0 = Math.floor(p);
      const idx1 = Math.min(7, idx0 + 1);
      const frac = smoothstep(0, 1, p - idx0);
      const c0 = CAMERA_POSITIONS[idx0] ?? CAMERA_POSITIONS[0]!;
      const c1 = CAMERA_POSITIONS[idx1] ?? CAMERA_POSITIONS[0]!;
      const ax0 = narrow ? 0 : (ARTIFACT_DESKTOP_X[idx0] ?? 0);
      const ax1 = narrow ? 0 : (ARTIFACT_DESKTOP_X[idx1] ?? 0);
      const artifactX = ax0 + (ax1 - ax0) * frac;

      const mobileZoom = narrow ? 2.55 : 0;
      const mobileLift = narrow ? 0.28 : 0;
      camPosVec.set(
        narrow ? pointerCurrent.x * 0.28 : c0[0] + (c1[0] - c0[0]) * frac + pointerCurrent.x * 0.32,
        c0[1] + (c1[1] - c0[1]) * frac + mobileLift - pointerCurrent.y * 0.22,
        c0[2] + (c1[2] - c0[2]) * frac + mobileZoom,
      );
      camera.position.lerp(camPosVec, 1 - Math.exp(-4.5 * dt));

      lookTargetVec.set(narrow ? 0 : artifactX * 0.28, narrow ? -0.62 : 0.02, 0);
      smoothedLook.lerp(lookTargetVec, 1 - Math.exp(-4.5 * dt));
      camera.lookAt(smoothedLook);

      // Gentle float & travel posture for the single traveling artifact
      const floatY = Math.sin(elapsed * 1.15) * 0.08;
      traveler.position.set(artifactX, (narrow ? 0.42 : 0.08) + floatY, 0);
      traveler.rotation.y =
        Math.sin(elapsed * 0.55) * 0.06 +
        pointerCurrent.x * 0.14 +
        (p < 3.4 ? -0.16 * artifactX : 0);
      traveler.rotation.x = Math.cos(elapsed * 0.45) * 0.025 + pointerCurrent.y * 0.07;

      // Orbit warm accent light softly
      warmAccent.position.set(
        artifactX + Math.cos(elapsed * 0.5) * 2.1,
        1.1 + Math.sin(elapsed * 0.7) * 0.45,
        2.8,
      );

      // Drift ambient dust quietly
      dustPoints.rotation.y = elapsed * 0.015;
      dustPoints.position.y = Math.sin(elapsed * 0.25) * 0.18;

      // ── Stages 0–3: Document Sheet ──
      const sheetVis = 1 - smoothstep(3.25, 3.85, p);
      setGroupOpacity(sheetGroup, sheetVis);
      if (sheetGroup.visible) {
        const shrink = smoothstep(3.15, 3.85, p);
        sheetGroup.scale.setScalar(1 - shrink * 0.34);

        // Front face crossfade weights
        const wApprove = smoothstep(0.45, 0.95, p);
        const wQuote = smoothstep(1.45, 1.95, p);
        const wOrder = smoothstep(2.45, 2.95, p);

        faceRequest.visible = 1 - wApprove > 0.01;
        faceRequestMat.opacity = (1 - wApprove) * sheetVis;
        faceApprove.visible = wApprove > 0.01 && 1 - wQuote > 0.01;
        faceApproveMat.opacity = wApprove * (1 - wQuote) * sheetVis;
        faceQuote.visible = wQuote > 0.01 && 1 - wOrder > 0.01;
        faceQuoteMat.opacity = wQuote * (1 - wOrder) * sheetVis;
        faceOrder.visible = wOrder > 0.01;
        faceOrderMat.opacity = wOrder * sheetVis;

        // Stage 1: Descending Approval Stamp + Embossed Seal
        const stampActive = stageWeight(p, 1.0, 0.42, 0.85);
        stampTool.visible = stampActive > 0.02;
        if (stampTool.visible) {
          // Stamp kisses document near p = 1.0 and lifts smoothly above/below
          const distFromImpact = Math.abs(p - 1.0);
          const pressCurve = clamp(distFromImpact / 0.42);
          stampTool.position.z = 0.08 + pressCurve * pressCurve * 1.15;
          stampTool.rotation.z = Math.sin(p * Math.PI) * 0.08;
        }
        const sealShow = smoothstep(0.84, 1.05, p) * (1 - smoothstep(1.42, 1.75, p));
        sealMat.opacity = sealShow * 0.92 * sheetVis;
        const pulseT = (elapsed * 0.8) % 1;
        sealPulse.scale.setScalar(1 + pulseT * 0.52);
        sealPulseMat.opacity = sealShow * (1 - pulseT) * 0.45 * sheetVis;

        // Stage 2: Quote Comparison Fan
        const quoteFan = stageWeight(p, 2.0, 0.35, 0.82);
        quoteLeftGroup.visible = quoteFan > 0.02;
        quoteRightGroup.visible = quoteFan > 0.02;
        if (quoteFan > 0.02) {
          const spread = (narrow ? 1.02 : 1.38) * quoteFan;
          quoteLeftGroup.position.set(-spread, -0.08 * quoteFan, -0.42 * quoteFan - 0.06);
          quoteLeftGroup.rotation.y = 0.36 * quoteFan;
          quoteRightGroup.position.set(spread, -0.08 * quoteFan, -0.42 * quoteFan - 0.06);
          quoteRightGroup.rotation.y = -0.36 * quoteFan;
          quoteLeftGroup.scale.setScalar(0.82 + quoteFan * 0.08);
          quoteRightGroup.scale.setScalar(0.82 + quoteFan * 0.08);
          setGroupOpacity(quoteLeftGroup, quoteFan * sheetVis);
          setGroupOpacity(quoteRightGroup, quoteFan * sheetVis);
        }
        quoteFrameMat.opacity = quoteFan * 0.92 * sheetVis;
        quoteFrame.visible = quoteFrameMat.opacity > 0.01;

        // Stage 3: Purchase Order Gold Spine & Clasp
        const orderVis = smoothstep(2.55, 2.95, p) * sheetVis;
        setGroupOpacity(orderTrimGroup, orderVis);
      }

      // ── Stage 4: Warehouse Parcel (Receive / GRN) ──
      const parcelVis = stageWeight(p, 4.0, 0.38, 0.85);
      setGroupOpacity(parcelGroup, parcelVis);
      if (parcelGroup.visible) {
        parcelGroup.scale.setScalar(0.76 + parcelVis * 0.24);
        parcelGroup.rotation.y = -0.46 + (p - 4.0) * 0.45 + Math.sin(elapsed * 0.5) * 0.05;
        parcelGroup.rotation.x = 0.22;
        // Articulated flaps open smoothly as the parcel arrives for inspection
        const flapOpen = 0.35 + Math.sin(elapsed * 1.1) * 0.08 + (1 - Math.abs(p - 4.0) * 0.8) * 0.72;
        const angle = clamp(flapOpen, 0.15, 1.35);
        flapFrontPivot.rotation.x = -angle * 0.92;
        flapBackPivot.rotation.x = angle * 0.92;
        flapLeftPivot.rotation.z = angle * 0.55;
        flapRightPivot.rotation.z = -angle * 0.55;
      }

      // ── Stage 5: Three-Way Invoice Match Plates ──
      const matchVis = stageWeight(p, 5.0, 0.4, 0.86);
      setGroupOpacity(matchGroup, matchVis);
      if (matchGroup.visible) {
        const alignT = smoothstep(4.55, 5.15, p);
        const fanGap = 0.58 * (1 - alignT) + 0.32;
        const xSpread = (narrow ? 0.55 : 0.72) * (1 - alignT * 0.68);
        platePO.position.set(-xSpread, 0.08 * (1 - alignT), -fanGap);
        plateGRN.position.set(0, 0, 0);
        plateINV.position.set(xSpread, -0.08 * (1 - alignT), fanGap);
        matchGroup.rotation.y = -0.34 * (1 - alignT * 0.25) + Math.sin(elapsed * 0.55) * 0.04;

        // Vertical amber scan line sweeps cleanly across all three aligned plates
        const scanY = Math.sin(elapsed * 1.7) * 1.08;
        scanBar.position.y = scanY;
        scanHalo.position.y = scanY;
        scanBarMat.opacity = 0.82 * matchVis;
        scanHaloMat.opacity = 0.18 * matchVis;
      }

      // ── Stage 6: Anomaly & Fraud Shield (Protect) ──
      const shieldVis = stageWeight(p, 6.0, 0.38, 0.84);
      setGroupOpacity(shieldGroup, shieldVis);
      if (shieldGroup.visible) {
        shieldGroup.scale.setScalar(0.84 + shieldVis * 0.16);
        shieldGroup.rotation.y = Math.sin(elapsed * 0.6) * 0.12;
        shieldRing.rotation.z = elapsed * 0.4;
        pips.forEach((pip, i) => {
          const theta = elapsed * 0.65 + (i * Math.PI * 2) / pips.length;
          const deflect = 1.65 + Math.sin(elapsed * 1.8 + i) * 0.28;
          pip.position.set(Math.cos(theta) * deflect, Math.sin(theta) * deflect * 0.9, Math.sin(theta * 2) * 0.45);
          pip.rotation.x = elapsed * 1.2 + i;
          pip.rotation.y = elapsed * 0.9;
        });
      }

      // ── Stage 7: Payment Settlement Voucher (Pay) ──
      const payVis = smoothstep(6.28, 6.85, p);
      setGroupOpacity(payGroup, payVis);
      if (payGroup.visible) {
        payGroup.scale.setScalar(0.88 + payVis * 0.12);
        payGroup.position.y = (1 - payVis) * -0.45;
        payGroup.rotation.y = -0.18 + Math.sin(elapsed * 0.55) * 0.08;
        payHalo.rotation.z = -elapsed * 0.2;
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      textures.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [activeRef, onContextLost, progressRef]);

  return <div ref={containerRef} className="h-full w-full" aria-hidden="true" />;
}
