# AI Agent Spec: Generate a Simulator-Ready FRC Robot `.glb` / `.gltf` Model

> **How to use this file:** Hand this entire document to any AI coding, CAD, or 3D-modeling agent (Antigravity, Blender agent, Python/CadQuery agent, Claude, Codex, etc.) along with your robot description (or existing `.step`/`.stl`/`.obj`/`.fbx` CAD files or photos). It contains the **exact engine contract** for the **FRC MAXSwerve 3D Simulator** (`web_sim` Three.js + Rapier3D and `unity_sim` Unity glTFast) plus a **mandatory zero-dependency verification script** so the generated `.glb` loads cleanly on the very first drag-and-drop.

---

## 0. Robot Brief (Fill This In Before Sending to the Agent)

```text
Team Number:        9721 (replace with your team number)
Bumper Color:       Blue (#1d4ed8) or Red (#dc2626) with white team numbers
Frame Footprint:    28" x 28" (0.71 m x 0.71 m) frame, ~34" x 34" (0.86 m x 0.86 m) with bumpers
Retracted Height:   ~0.65 m (must be <= 1.07 m / 42" FRC starting height)
Drivetrain:         4x REV MAXSwerve modules at corners (±0.35 m, ±0.35 m)
Mechanisms:         [Describe your intake, shooter, elevator, arm, climber, camera/Limelight, RSL light, etc.]
Source Files:       [Optional: path to .step / .stl / .obj / .fbx / reference images, or "Generate procedurally from description"]
Output File Path:   ./robot-custom.glb
```

---

## 1. Role & Goal for the Receiving Agent

You are generating or converting a **single, self-contained binary glTF 2.0 (`.glb`)** 3D model of an FRC robot that loads with **zero manual adjustments** into the **FRC MAXSwerve 3D Simulator** (Three.js `GLTFLoader` in `web_sim/` and Unity `glTFast` in `unity_sim/`).

Do **not** stop until you have:
1. Generated the `.glb` file matching every hard technical constraint in Section 2.
2. Verified the generated `.glb` using the validator script in Section 5 with **zero errors**.
3. Reported the exact verification output (file size, triangle count, material count, bounding box, and dimensions in meters).

---

## 2. Hard Engine Contract (Non-Negotiable Requirements)

The simulator's loader (`web_sim/src/scene/cadLoader.ts`) expects the following exact conventions:

### Format & Compatibility
- **File Format:** Binary glTF 2.0 (`.glb`) strongly preferred (single self-contained file). If exporting `.gltf`, ALL buffers and textures MUST be embedded as `data:` URIs — **zero external `.bin` or image file links**.
- **Extensions:** Standard core **glTF 2.0 ONLY**.
  - **DO NOT** use Draco mesh compression (`KHR_draco_mesh_compression`).
  - **DO NOT** use Meshopt (`EXT_meshopt_compression`) or KTX2/Basis textures (`KHR_texture_basisu`).
  - Reason: Both browser `GLTFLoader` and Unity `glTFast` load uncompressed glTF 2.0 natively with zero external WASM decoders.
- **File Size Limit:** Target **`< 10 MB`** (hard loader rejection limit is `50 MB`).
- **Polygon Budget:** Target **`2,000 – 25,000` triangles** (hard practical ceiling `< 50,000` triangles for 60 FPS on school Chromebooks).

### Coordinate System, Units & Orientation
- **Up Axis:** **`+Y` Up** (standard glTF 2.0 right-handed coordinate system).
- **Forward Nose:** **`+X` Forward** (front bumper / intake faces `+X`).
- **Left / Right:** **`-Z` = Left**, **`+Z` = Right**.
- **Units:** **`1.0` scene unit = `1.0` meter** (`Scale Preset = Meters (1.0)`).
- **Origin & Grounding:**
  - Centered horizontally around **`X = 0.0, Z = 0.0`** (`(minX + maxX) / 2 ≈ 0`, `(minZ + maxZ) / 2 ≈ 0`).
  - Bottom-most vertex resting cleanly at **`Y = 0.000`** (`abs(minY) < 0.001`).
  - *Note on how `web_sim` mounts custom CAD:* `cadLoader.ts` automatically centers the model's local `Box3` in `X`/`Z` and seats `minY` at **`+0.04 m`** above the carpet (`loadedModel.position.set(-center.x, -box.min.y + 0.04, -center.z)`), while keeping the **4 live-animated REV MAXSwerve wheel modules** visible underneath at `(±0.35 m, ±0.35 m)` (wheel radius `0.0508 m`, wheel top at `~0.10 m`).
  - Therefore, build your chassis frame and bumpers starting at `Y = 0.0` (representing the bottom of the frame rail / bumper clearance plane) and **either leave open wheel-well clearances around `(±0.35 m, ±0.35 m)` or omit static corner wheels** so the simulator's live steering/spinning swerve modules remain cleanly visible without Z-fighting!

### Physical Dimensions (1:1 FRC Scale)
- **Outer Bumper Footprint:** Match the Rapier3D physics collider **`0.86 m × 0.86 m`** (`±0.43 m` in `X` and `Z`) for a standard `28" × 28"` frame with `3.5"` bumpers — or match the exact robot brief within **`0.65 m – 1.05 m`**.
- **Bumper Height:** Standard FRC bumper pool-noodle height is `~0.13 m` (`5"`), sitting `~0.02–0.15 m` above the bottom of the chassis.
- **Starting Height (`Y`):** Retracted match-start configuration, typically **`0.45 m – 1.07 m`**.
- **Forward Visual Cue:** Make the front (`+X`) unmistakable from overhead and driver-station cameras (e.g., front intake rollers, green/cyan front status strip, directional intake ramp, or front-facing Limelight camera).

### Geometry & Materials
- **Normals & Winding:** Every triangle must use **outward counter-clockwise (CCW) winding** with valid unit-length `NORMAL` attributes so lighting and shadows render cleanly (no inside-out black faces).
- **Materials:** Standard `pbrMetallicRoughness` materials with realistic values:
  - Brushed 6061 aluminum frame/tubes: `baseColorFactor: [0.75, 0.78, 0.82, 1.0]`, `metallic: 0.85`, `roughness: 0.30`
  - Anodized black brackets/gussets: `baseColorFactor: [0.12, 0.14, 0.17, 1.0]`, `metallic: 0.70`, `roughness: 0.35`
  - Cordura bumpers (Blue): `baseColorFactor: [0.10, 0.30, 0.82, 1.0]`, `metallic: 0.0`, `roughness: 0.85`
  - Cordura bumpers (Red): `baseColorFactor: [0.80, 0.14, 0.14, 1.0]`, `metallic: 0.0`, `roughness: 0.85`
  - Polycarbonate panels: `baseColorFactor: [0.80, 0.90, 0.98, 0.45]`, `alphaMode: "BLEND"`, `metallic: 0.05`, `roughness: 0.15`
  - Rubber rollers / compliance wheels: `baseColorFactor: [0.95, 0.45, 0.08, 1.0]` (or green/black), `metallic: 0.0`, `roughness: 0.75`
  - RSL (Robot Signal Light) amber beacon: `baseColorFactor: [1.0, 0.55, 0.0, 1.0]`, `emissiveFactor: [0.9, 0.45, 0.0]`
  - Battery / RoboRIO / PDH accents: Distinct color blocks inside the frame bellypan so the robot looks authentic from the Overhead (`0`) and Robot FPV (`R`) cameras.
- **Bounding Box Accessor Metadata:** Every `POSITION` accessor **MUST** include accurate `min` and `max` 3-element arrays (required by the glTF 2.0 spec and used by Three.js/Unity frustum culling & bounding-box placement).

---

## 3. Recommended Generation Workflows for the Agent

Pick whichever toolchain is available in your environment:

### Workflow A — Procedural Python (Zero External Dependencies!)
If generating from a text description or measurements, you can write a pure-Python glTF 2.0 binary (`.glb`) builder using only the Python standard library (`json`, `struct`, `math`) — see `scripts/generate_sample_glb.py` in this repository for a complete working reference (boxes, cylinders, bevels, PBR materials, and binary GLB writer).
Alternatively, if `trimesh` + `numpy` are installed:
```python
import trimesh

scene = trimesh.Scene()
# Add transformed meshes (meters, +Y up, +X forward, bottom at Y=0)
# Set PBR materials via trimesh.visual.material.PBRMaterial(...)
scene.export("robot-custom.glb")  # writes standard binary glTF 2.0
```

### Workflow B — Converting Real CAD (`.step` / `.stl` / `.obj` / `.fbx`) via Blender CLI
If the user provides CAD exports, use headless Blender to decimate, align, apply materials, and export `.glb`:
```python
# Run via: blender --background --python convert_to_glb.py
import bpy, mathutils

bpy.ops.wm.read_factory_settings(use_empty=True)
# 1. Import STL / OBJ / FBX (apply scale 0.001 for mm or 0.0254 for inches)
# 2. Join/decimate if total triangles > 40,000
# 3. Rotate so robot front faces +X and up is +Z in Blender (glTF exporter converts +Z -> +Y)
# 4. Shift objects so X/Y are centered at 0 and min Z == 0.0
# 5. Export uncompressed GLB:
bpy.ops.export_scene.gltf(
    filepath="robot-custom.glb",
    export_format="GLB",
    export_yup=True,
    export_draco_mesh_compression_enable=False,
    export_apply=True,
)
```

### Workflow C — Node.js + Three.js (`GLTFExporter`)
Build the robot using `THREE.BoxGeometry`, `THREE.CylinderGeometry`, `THREE.ExtrudeGeometry`, and `THREE.MeshStandardMaterial`, then export with `GLTFExporter` (`{ binary: true }`).

---

## 4. Reference Layout of a Standard 28"×28" FRC MAXSwerve Robot

Use these exact metric coordinates as a starting blueprint (all values in meters, `+X` forward, `+Y` up, `+Z` right):

| Component | Center `(X, Y, Z)` m | Size `(dX, dY, dZ)` m | Notes |
|-----------|----------------------|-----------------------|-------|
| **Bellypan** | `(0.00, 0.015, 0.00)` | `(0.68, 0.008, 0.68)` | Aluminum base plate with 4 corner cutouts for swerve modules |
| **Perimeter Frame Rails** | `±0.335` X / `±0.335` Z, `Y = 0.04` | `0.05 × 0.05` tubes | 2"×1" or 2"×2" aluminum box tubing |
| **Swerve Corner Clearances** | `(±0.35, 0.00, ±0.35)` | `~0.14 × 0.14` clear | Keep bottom open so simulator's 4 live wheels shine through |
| **Bumpers (4 sides)** | Outer perimeter `±0.43` | `0.085` thick × `0.13` tall, `Y = 0.02–0.15` | Team color + contrasting white team numbers on all 4 sides |
| **Electronics (Battery + RIO + PDH)** | Inside bellypan, `Y = 0.02–0.18` | Compact blocks | Keep centered low for authentic CG look |
| **Front Intake** | `X = +0.34..+0.44`, `Y = 0.08..0.24` | Full/partial width | Clear `+X` forward visual landmark |
| **Superstructure (Shooter / Elevator / Arm)** | `X = -0.20..+0.15`, `Y = 0.10..0.65` | Fits inside frame perimeter | Keep retracted height `<= 1.07 m` |
| **RSL Beacon** | `(-0.30, 0.62, +0.28)` | `0.04` dia × `0.06` tall | Emissive amber cylinder |

---

## 5. Mandatory Verification Script (Run Before Finishing!)

If you are inside the `FRC-SIM` repository, you can run:
```bash
python3 scripts/generate_sample_glb.py --check path/to/robot-custom.glb
```

If you are running in a **separate workspace**, save and run this **zero-dependency Python 3 validator** on your output `.glb`:

```python
#!/usr/bin/env python3
"""Standalone glTF 2.0 (.glb) validator for FRC MAXSwerve 3D Simulator."""
import json, struct, sys
from pathlib import Path

path = Path(sys.argv[1])
data = path.read_bytes()
assert len(data) >= 20, "File too small to be a valid GLB"
assert len(data) <= 50 * 1024 * 1024, f"Exceeds 50 MB hard cap ({len(data)} bytes)"

magic, version, total_len = struct.unpack_from("<III", data, 0)
assert magic == 0x46546C67, f"Bad GLB magic: {hex(magic)}"
assert version == 2, f"Expected glTF version 2, got {version}"
assert total_len == len(data), f"Header length {total_len} != file length {len(data)}"

json_len, json_type = struct.unpack_from("<II", data, 12)
assert json_type == 0x4E4F534A, "First chunk is not JSON"
gltf = json.loads(data[20 : 20 + json_len].decode("utf-8"))

# Reject unsupported compression extensions and external dependencies
used_ext = set(gltf.get("extensionsUsed", [])) | set(gltf.get("extensionsRequired", []))
forbidden = {"KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu"}
assert not (used_ext & forbidden), f"Unsupported extensions present: {used_ext & forbidden}"
for buf in gltf.get("buffers", []):
    uri = buf.get("uri", "")
    assert not uri or uri.startswith("data:"), f"External buffer URI not allowed: {uri}"
for img in gltf.get("images", []):
    uri = img.get("uri", "")
    assert not uri or uri.startswith("data:"), f"External image URI not allowed: {uri}"

meshes = gltf.get("meshes", [])
accessors = gltf.get("accessors", [])
assert meshes, "No meshes found in GLB"

mins, maxs = [float("inf")] * 3, [float("-inf")] * 3
verts, tris, prims = 0, 0, 0
for mesh in meshes:
    for prim in mesh.get("primitives", []):
        prims += 1
        pos_idx = prim.get("attributes", {}).get("POSITION")
        assert pos_idx is not None, "Primitive missing POSITION attribute"
        pos = accessors[pos_idx]
        assert "min" in pos and "max" in pos, "POSITION accessor missing min/max bounds"
        verts += pos["count"]
        if "indices" in prim:
            tris += accessors[prim["indices"]]["count"] // 3
        else:
            tris += pos["count"] // 3
        for i in range(3):
            mins[i] = min(mins[i], pos["min"][i])
            maxs[i] = max(maxs[i], pos["max"][i])

size = [maxs[i] - mins[i] for i in range(3)]
cx, cz = (mins[0] + maxs[0]) / 2.0, (mins[2] + maxs[2]) / 2.0

print(f"GLB OK: {path}")
print(f"  Size:       {len(data):,} bytes ({len(data)/1024/1024:.2f} MB)")
print(f"  Meshes:     {len(meshes)} | Primitives: {prims} | Materials: {len(gltf.get('materials', []))}")
print(f"  Geometry:   {verts:,} verts | {tris:,} triangles")
print(f"  Bounds min: ({mins[0]:.3f}, {mins[1]:.3f}, {mins[2]:.3f}) m")
print(f"  Bounds max: ({maxs[0]:.3f}, {maxs[1]:.3f}, {maxs[2]:.3f}) m")
print(f"  Dimensions: X={size[0]:.3f} m (len), Y={size[1]:.3f} m (height), Z={size[2]:.3f} m (width)")
print(f"  Center XZ:  ({cx:.3f}, {cz:.3f}) m")

assert tris > 0 and tris <= 50000, f"Triangle count {tris} outside (0, 50000]"
assert 0.35 <= size[0] <= 1.50 and 0.35 <= size[2] <= 1.50, f"Footprint {size[0]:.2f}x{size[2]:.2f} m not in FRC meter scale"
assert 0.15 <= size[1] <= 1.60, f"Height {size[1]:.2f} m not in FRC meter scale"
assert abs(mins[1]) < 0.02, f"Expected bottom near Y=0, got minY={mins[1]:.4f}"
assert abs(cx) < 0.10 and abs(cz) < 0.10, f"Model not centered near X=0, Z=0 (got {cx:.3f}, {cz:.3f})"
print("ALL FRC-SIM CHECKS PASSED.")
```

---

## 6. Agent Completion Checklist

Before handing the `.glb` back to the user, verify and report all items:

- [ ] Output is a single self-contained **`.glb`** (glTF 2.0 binary, no Draco, no external files).
- [ ] Validator script above printed **`ALL FRC-SIM CHECKS PASSED.`**
- [ ] Robot front faces **`+X`**, up is **`+Y`**, bottom sits at **`Y = 0`**, scale is **meters (`1.0`)**.
- [ ] Size is **`< 10 MB`** and triangles are **`< 50,000`**.
- [ ] Tell the user: *"Drag and drop `<file>.glb` onto the 3D Simulator viewport (or open **Config (`B`) → Load .glb / .gltf**), leaving Unit Scale on **Meters (1.0)** and Orientation on **Standard Y-up**."*
