import * as THREE from 'three';
import {
  FIELD_HALF_LENGTH_M,
  FIELD_HALF_WIDTH_M,
  FIELD_LENGTH_M,
  FIELD_WIDTH_M,
  GAME_PIECE_SPAWNS,
  STAGE_PILLAR_SPAWNS,
} from '../core/constants';
import { wpiToThree } from '../core/axisConverter';

export interface ArenaAssets {
  group: THREE.Group;
  gamePieceMeshes: Map<string, THREE.Object3D>;
}

/**
 * Generates a high-resolution FRC arena carpet texture with realistic woven carpet grain,
 * crisp white center line, Blue/Red alliance wing lines, auto starting zones, and center emblem.
 */
function createFieldCarpetTexture(): THREE.CanvasTexture {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Base FRC charcoal-gray field carpet
  ctx.fillStyle = '#383e47';
  ctx.fillRect(0, 0, w, h);

  // Subtle woven carpet grain
  for (let i = 0; i < 18000; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const alpha = Math.random() * 0.06;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.fillRect(x, y, 3, 2);
  }

  // Subtle carpet panel seams
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= w; x += w / 8) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  // Alliance zone subtle floor tinting (Blue on left x=0, Red on right x=w)
  const blueZoneW = w * (3.2 / FIELD_LENGTH_M);
  const blueGrad = ctx.createLinearGradient(0, 0, blueZoneW, 0);
  blueGrad.addColorStop(0, 'rgba(37, 99, 235, 0.22)');
  blueGrad.addColorStop(1, 'rgba(37, 99, 235, 0.02)');
  ctx.fillStyle = blueGrad;
  ctx.fillRect(0, 0, blueZoneW, h);

  const redGrad = ctx.createLinearGradient(w, 0, w - blueZoneW, 0);
  redGrad.addColorStop(0, 'rgba(220, 38, 38, 0.22)');
  redGrad.addColorStop(1, 'rgba(220, 38, 38, 0.02)');
  ctx.fillStyle = redGrad;
  ctx.fillRect(w - blueZoneW, 0, blueZoneW, h);

  // Crisp outer perimeter tape
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  // Centerline (white)
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(w / 2, 12);
  ctx.lineTo(w / 2, h - 12);
  ctx.stroke();

  // Center circle + FRC emblem ring
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 128, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.font = '900 54px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FRC SIM', w / 2, h / 2);

  // Blue starting line (wx = 1.93 m)
  const blueStartPx = (1.93 / FIELD_LENGTH_M) * w;
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(blueStartPx, 16);
  ctx.lineTo(blueStartPx, h - 16);
  ctx.stroke();

  // Blue wing line (wx = 5.87 m)
  const blueWingPx = (5.87 / FIELD_LENGTH_M) * w;
  ctx.strokeStyle = '#60a5fa';
  ctx.lineWidth = 8;
  ctx.setLineDash([28, 16]);
  ctx.beginPath();
  ctx.moveTo(blueWingPx, 16);
  ctx.lineTo(blueWingPx, h - 16);
  ctx.stroke();

  // Red starting line (wx = 16.46 - 1.93)
  const redStartPx = w - blueStartPx;
  ctx.setLineDash([]);
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(redStartPx, 16);
  ctx.lineTo(redStartPx, h - 16);
  ctx.stroke();

  // Red wing line
  const redWingPx = w - blueWingPx;
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 8;
  ctx.setLineDash([28, 16]);
  ctx.beginPath();
  ctx.moveTo(redWingPx, 16);
  ctx.lineTo(redWingPx, h - 16);
  ctx.stroke();
  ctx.setLineDash([]);

  // Midfield game piece target markers
  const midYs = [1.25, 2.68, 4.115, 5.55, 6.98];
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 5;
  for (const wy of midYs) {
    const py = ((FIELD_WIDTH_M - wy) / FIELD_WIDTH_M) * h;
    ctx.beginPath();
    ctx.arc(w / 2, py, 24, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Painted alliance floor labels
  ctx.save();
  ctx.fillStyle = 'rgba(96, 165, 250, 0.35)';
  ctx.font = '800 58px Inter, system-ui, sans-serif';
  ctx.translate(140, h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('BLUE ALLIANCE', 0, 0);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(248, 113, 113, 0.35)';
  ctx.font = '800 58px Inter, system-ui, sans-serif';
  ctx.translate(w - 140, h / 2);
  ctx.rotate(Math.PI / 2);
  ctx.fillText('RED ALLIANCE', 0, 0);
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Generates crisp driver station bay banner sign texture (e.g., "BLUE 1", "RED 2").
 */
function createStationBannerTexture(label: string, colorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, 512, 18);
  ctx.fillRect(0, 110, 512, 18);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 56px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds the full-scale 16.46 m x 8.23 m FRC Competition Arena,
 * guardrails, 6 Driver Station bays, midfield stage trusses, lighting, and 5 kg game piece meshes.
 */
export function buildArena(scene: THREE.Scene): ArenaAssets {
  const group = new THREE.Group();
  group.name = 'FRC_Arena';

  // Arena backdrop & subtle atmospheric depth
  scene.background = new THREE.Color('#131b2b');
  scene.fog = new THREE.Fog('#131b2b', 34, 72);

  // Lighting rig: bright, crisp arena overhead lights + shadows
  const hemi = new THREE.HemisphereLight('#dceaff', '#2c3340', 0.95);
  hemi.position.set(0, 18, 0);
  group.add(hemi);

  const keyLight = new THREE.DirectionalLight('#fff6e9', 1.65);
  keyLight.position.set(6, 16, 8);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 42;
  keyLight.shadow.camera.left = -12;
  keyLight.shadow.camera.right = 12;
  keyLight.shadow.camera.top = 8;
  keyLight.shadow.camera.bottom = -8;
  keyLight.shadow.bias = -0.0005;
  group.add(keyLight);

  const fillLight = new THREE.DirectionalLight('#a8ceff', 0.65);
  fillLight.position.set(-10, 12, -7);
  group.add(fillLight);

  // Outer arena floor slab (concrete venue floor around carpet)
  const venueFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(54, 42),
    new THREE.MeshStandardMaterial({
      color: '#1e2430',
      roughness: 0.92,
      metalness: 0.05,
    }),
  );
  venueFloor.rotation.x = -Math.PI / 2;
  venueFloor.position.y = -0.015;
  venueFloor.receiveShadow = true;
  group.add(venueFloor);

  // Main FRC carpet (exact 16.46 m x 8.23 m)
  const carpetMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(FIELD_LENGTH_M, FIELD_WIDTH_M),
    new THREE.MeshStandardMaterial({
      map: createFieldCarpetTexture(),
      roughness: 0.88,
      metalness: 0.02,
    }),
  );
  carpetMesh.rotation.x = -Math.PI / 2;
  carpetMesh.position.y = 0;
  carpetMesh.receiveShadow = true;
  group.add(carpetMesh);

  // Shared materials
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#283140',
    roughness: 0.42,
    metalness: 0.72,
  });
  const aluminumMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.28,
    metalness: 0.82,
  });
  const polycarbMat = new THREE.MeshPhysicalMaterial({
    color: '#dff2ff',
    transparent: true,
    opacity: 0.14,
    roughness: 0.08,
    metalness: 0.05,
    depthWrite: false,
  });

  // Side guardrails along z = -4.115 (Left) and z = +4.115 (Right)
  for (const sideSign of [-1, 1]) {
    const zPos = sideSign * (FIELD_HALF_WIDTH_M + 0.05);

    // Lower steel kickplate (0.48 m high)
    const kickplate = new THREE.Mesh(
      new THREE.BoxGeometry(FIELD_LENGTH_M + 0.2, 0.48, 0.1),
      steelMat,
    );
    kickplate.position.set(0, 0.24, zPos);
    kickplate.castShadow = true;
    kickplate.receiveShadow = true;
    group.add(kickplate);

    // Clear polycarbonate upper wall (0.48 m -> 1.08 m)
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(FIELD_LENGTH_M, 0.6, 0.025),
      polycarbMat,
    );
    glass.position.set(0, 0.78, zPos);
    group.add(glass);

    // Top extruded aluminum rail
    const topRail = new THREE.Mesh(
      new THREE.BoxGeometry(FIELD_LENGTH_M + 0.2, 0.06, 0.08),
      aluminumMat,
    );
    topRail.position.set(0, 1.1, zPos);
    topRail.castShadow = true;
    group.add(topRail);

    // Vertical guardrail posts every 2.05m
    for (let x = -FIELD_HALF_LENGTH_M; x <= FIELD_HALF_LENGTH_M + 0.01; x += 2.0575) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.14, 0.09), aluminumMat);
      post.position.set(x, 0.57, zPos);
      post.castShadow = true;
      group.add(post);
    }
  }

  // Driver Station Alliance Walls (Blue at x = -8.23, Red at x = +8.23)
  buildAllianceWall(group, 'blue', -FIELD_HALF_LENGTH_M, steelMat, aluminumMat, polycarbMat);
  buildAllianceWall(group, 'red', FIELD_HALF_LENGTH_M, steelMat, aluminumMat, polycarbMat);

  // Midfield Stage Truss Structures (Blue & Red)
  buildStageTruss(group, 'blue');
  buildStageTruss(group, 'red');

  // Overhead Arena Truss Lights (visual atmosphere for alliance POVs)
  const trussMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.6,
    metalness: 0.6,
  });
  const lampMat = new THREE.MeshStandardMaterial({
    color: '#fffbeb',
    emissive: '#fef3c7',
    emissiveIntensity: 1.8,
  });
  for (const xPos of [-5.2, 0, 5.2]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 12.5), trussMat);
    beam.position.set(xPos, 7.6, 0);
    group.add(beam);

    for (const zLamp of [-3.6, 0, 3.6]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.1, 0.9), lampMat);
      lamp.position.set(xPos, 7.42, zLamp);
      group.add(lamp);
    }
  }

  // Create visual meshes for all 10 dynamic 5 kg FRC Game Pieces
  const gamePieceMeshes = new Map<string, THREE.Object3D>();
  const noteMat = new THREE.MeshStandardMaterial({
    color: '#ff5d14',
    emissive: '#591a00',
    emissiveIntensity: 0.22,
    roughness: 0.52,
    metalness: 0.05,
  });
  const cubeMat = new THREE.MeshStandardMaterial({
    color: '#9333ea',
    emissive: '#3b0764',
    emissiveIntensity: 0.28,
    roughness: 0.28,
    metalness: 0.15,
  });
  const cubeTrimMat = new THREE.MeshStandardMaterial({
    color: '#22d3ee',
    emissive: '#0891b2',
    emissiveIntensity: 0.45,
    roughness: 0.3,
    metalness: 0.3,
  });

  for (const spawn of GAME_PIECE_SPAWNS) {
    const pos = wpiToThree(spawn.wpiX, spawn.wpiY, 0);
    let pieceObj: THREE.Object3D;

    if (spawn.kind === 'note') {
      // Iconic FRC Orange Note (foam torus ring, 14" OD / 10" ID)
      // Offset torus down inside wrapper so it rests flush on carpet (y=0) while physics cylinder center is at y=0.055
      const note = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.032, 16, 32), noteMat);
      note.rotation.x = Math.PI / 2;
      note.position.y = -0.023;
      note.castShadow = true;
      note.receiveShadow = true;
      const wrapper = new THREE.Group();
      wrapper.add(note);
      wrapper.position.set(pos.x, 0.06, pos.z);
      pieceObj = wrapper;
    } else {
      // Vibrant Purple/Cyan 5 kg FRC Power Cube
      const wrapper = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 0.25), cubeMat);
      box.castShadow = true;
      box.receiveShadow = true;
      wrapper.add(box);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.05, 0.26), cubeTrimMat);
      wrapper.add(trim);
      wrapper.position.set(pos.x, 0.135, pos.z);
      pieceObj = wrapper;
    }

    pieceObj.name = `GamePiece_${spawn.id}`;
    group.add(pieceObj);
    gamePieceMeshes.set(spawn.id, pieceObj);
  }

  scene.add(group);
  return { group, gamePieceMeshes };
}

function buildAllianceWall(
  parent: THREE.Group,
  alliance: 'blue' | 'red',
  wallX: number,
  steelMat: THREE.Material,
  aluminumMat: THREE.Material,
  polycarbMat: THREE.Material,
): void {
  const isBlue = alliance === 'blue';
  const sign = isBlue ? -1 : 1;
  const xPos = wallX + sign * 0.06;
  const accentHex = isBlue ? '#2563eb' : '#dc2626';
  const glowHex = isBlue ? '#60a5fa' : '#f87171';

  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    roughness: 0.4,
    metalness: 0.35,
  });
  const ledMat = new THREE.MeshStandardMaterial({
    color: glowHex,
    emissive: accentHex,
    emissiveIntensity: 1.9,
    roughness: 0.2,
  });

  // Lower driver station wall (0.95 m high)
  const baseWall = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 0.95, FIELD_WIDTH_M + 0.24),
    steelMat,
  );
  baseWall.position.set(xPos, 0.475, 0);
  baseWall.castShadow = true;
  baseWall.receiveShadow = true;
  parent.add(baseWall);

  // Alliance color lower stripe facing the field
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.26, FIELD_WIDTH_M),
    accentMat,
  );
  stripe.position.set(wallX - sign * 0.01, 0.72, 0);
  parent.add(stripe);

  // Glowing alliance LED strip along top of base wall
  const ledStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.045, FIELD_WIDTH_M),
    ledMat,
  );
  ledStrip.position.set(wallX - sign * 0.01, 0.96, 0);
  parent.add(ledStrip);

  // Polycarbonate Driver Station shield (0.95 m -> 2.15 m) — very clear so POV cameras see cleanly
  const shield = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 1.2, FIELD_WIDTH_M),
    polycarbMat,
  );
  shield.position.set(xPos, 1.55, 0);
  parent.add(shield);

  // Overhead header beam (at y = 2.20 m, well above 1.65 m eye height)
  const header = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.14, FIELD_WIDTH_M + 0.24),
    aluminumMat,
  );
  header.position.set(xPos, 2.22, 0);
  parent.add(header);

  // 4 Vertical bay divider posts creating 3 unobstructed Driver Station windows
  const baySpan = FIELD_WIDTH_M / 3;
  for (let i = 0; i <= 3; i++) {
    const zPost = -FIELD_HALF_WIDTH_M + i * baySpan;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.3, 0.11), aluminumMat);
    post.position.set(xPos, 1.15, zPost);
    post.castShadow = true;
    parent.add(post);
  }

  // 3 Numbered Driver Station overhead banners + driver console shelves
  // Blue facing +X: Station 1 is Left (-Z), Station 2 is Center (0), Station 3 is Right (+Z)
  // Red facing -X: Station 1 is Left (+Z), Station 2 is Center (0), Station 3 is Right (-Z)
  const bayCentersZ = isBlue
    ? [-baySpan, 0, baySpan]
    : [baySpan, 0, -baySpan];

  bayCentersZ.forEach((zCenter, idx) => {
    const label = `${isBlue ? 'BLUE' : 'RED'} ${idx + 1}`;
    const bannerTex = createStationBannerTexture(label, accentHex);
    const bannerMat = new THREE.MeshStandardMaterial({
      map: bannerTex,
      roughness: 0.4,
      metalness: 0.1,
    });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 1.7), bannerMat);
    banner.position.set(xPos, 2.48, zCenter);
    parent.add(banner);

    // Driver station shelf behind the wall (for atmosphere)
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 1.9), steelMat);
    shelf.position.set(wallX + sign * 0.34, 0.92, zCenter);
    parent.add(shelf);
  });
}

function buildStageTruss(parent: THREE.Group, alliance: 'blue' | 'red'): void {
  const pillars = STAGE_PILLAR_SPAWNS.filter((p) => p.alliance === alliance);
  if (pillars.length < 2) return;

  const colorHex = alliance === 'blue' ? '#1d4ed8' : '#b91c1c';
  const beamMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.38,
    metalness: 0.55,
  });
  const padMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.7,
    metalness: 0.2,
  });

  const positions = pillars.map((p) => wpiToThree(p.wpiX, p.wpiY, 0));

  for (const pos of positions) {
    // Base bumper pad
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.38), padMat);
    base.position.set(pos.x, 0.21, pos.z);
    base.castShadow = true;
    base.receiveShadow = true;
    parent.add(base);

    // Tall aluminum/steel stage leg
    const column = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.25, 0.22), beamMat);
    column.position.set(pos.x, 1.125, pos.z);
    column.castShadow = true;
    column.receiveShadow = true;
    parent.add(column);
  }

  // Overhead truss arch spanning between the two pillars (high enough at y=2.18m so robots drive cleanly underneath!)
  const midX = (positions[0].x + positions[1].x) / 2;
  const midZ = (positions[0].z + positions[1].z) / 2;
  const span = Math.abs(positions[0].z - positions[1].z);

  const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, span + 0.22), beamMat);
  crossbar.position.set(midX, 2.18, midZ);
  crossbar.castShadow = true;
  parent.add(crossbar);
}
