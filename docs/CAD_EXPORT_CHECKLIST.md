# CAD Export & Import Checklist (Fusion 360 & Onshape)

This guide explains how to export your team's FRC MAXSwerve robot assembly from **Fusion 360** or **Onshape** and import it into both **`web_sim/`** (browser Three.js + Rapier3D) and **`unity_sim/`** (Unity 2022.3 LTS) at exact 1:1 physical scale.

A ready-to-test sample CAD file is included in this repository at:
- `docs/assets/sample-maxswerve-cad.glb` (0.76 m × 0.76 m × 0.65 m, Y-up, meters, forward = `+X`, bottom at `Y = 0`)

---

## 1. Pre-Export Preparation (Do This in CAD First)

- [ ] **Neutral pose:** Retract all elevators, arms, climbers, and intakes into their starting configuration so the bounding box matches match-start dimensions.
- [ ] **Set assembly origin:** Place the origin at the **center of the drivetrain footprint** on the **floor contact plane (`Y = 0` or `Z = 0`)**. If your CAD origin is offset, record the `(dx, dy, dz)` offset.
- [ ] **Orient robot forward:** Align robot forward along `+X` (for `web_sim` Three.js standard) or note the 90° yaw offset needed on import.
- [ ] **Simplify / suppress hardware:** Hide or suppress small fasteners (bolts, nuts, rivets, bearings, wires, zip ties) and internal gearbox teeth. Target **< 50,000 triangles** and **< 10 MB** `.glb` for smooth 60 FPS rendering in browser and Unity.
- [ ] **Measure exact swerve module locations:** Measure the floor contact patch `(x, y)` of each REV MAXSwerve module relative to the robot center in meters, and update `wpi_robot/src/main/java/frc/robot/Constants.java`:
  - `kFrontLeft` (`+x, +y`)
  - `kFrontRight` (`+x, -y`)
  - `kBackLeft` (`-x, +y`)
  - `kBackRight` (`-x, -y`)
  - `kWheelRadiusMeters` (`0.0381` m for standard 3-inch REV MAXSwerve wheel, or `0.0508` m for 4-inch wheel)
- [ ] **Record export units:** Confirm whether your export uses **meters (`1.0`)**, **millimeters (`0.001`)**, or **inches (`0.0254`)**.

---

## 2. Exporting from Onshape (Recommended — Native glTF/GLB)

Onshape exports binary `.glb` directly while preserving material colors and sub-assembly hierarchy:

1. Open your top-level robot **Assembly** tab.
2. Hide fasteners/internal parts using a dedicated **Display State** (e.g., `Sim Export`).
3. Right-click the Assembly tab (or top-level assembly in the Instances list) → **Export...**
4. Configure export settings:
   - **Format:** `GLTF` (exports `.glb` binary — preferred) or `STL` (Binary).
   - **Units:** `Meter` (preferred, scale = `1.0`) or `Millimeter` (scale = `0.001`).
   - **Resolution:** `Medium` (good balance of smoothness and file size).
   - **Export unique parts as individual files:** Unchecked (single combined `.glb`).
5. Save the file to:
   - `docs/assets/<your-robot>.glb` (for `web_sim` drag-and-drop), and/or
   - `unity_sim/Assets/Models/CAD/RobotVisual.glb` (for `unity_sim`).

---

## 3. Exporting from Fusion 360

Fusion 360 exports `.obj`, `.fbx`, `.stl`, and `.step` natively (and `.glb` via the Autodesk App Store glTF Exporter add-in or Blender):

### Option A: Export `.glb` via Blender (Best Visuals & Materials)
1. In Fusion 360: **File → Export → `.obj`** or **`.fbx`** (or **`.step`**).
2. Open the exported file in Blender (`File → Import`).
3. Verify scale (`1 Blender unit = 1 meter`), center the robot at `(0, 0, 0)` with wheel contact patches at `Z = 0`, and orient robot forward toward `+X`.
4. **File → Export → glTF 2.0 (`.glb/.gltf`)**:
   - Format: `glTF Binary (.glb)`
   - Transform: `+Y Up` checked
   - Compression (optional): Draco unchecked for maximum compatibility with Unity `glTFast` and Three.js without external decoders.

### Option B: Direct Binary STL (Fastest for Unity)
1. In Fusion 360: **File → Export → STL (Binary)** (or right-click root component → **Save As Mesh**).
2. Settings:
   - **Format:** `STL (Binary)`
   - **Unit Type:** `Millimeter` (remember to set Unity Scale Factor = `0.001`)
   - **Refinement:** `Medium`
3. Save to `unity_sim/Assets/Models/CAD/RobotVisual.stl`.

---

## 4. Importing into `web_sim/` (Browser Three.js + Rapier3D)

`web_sim` loads `.glb` and `.gltf` models directly in the browser with zero rebuild required:

1. Start the simulator (`./scripts/start.sh`) and open the browser URL (`http://127.0.0.1:5173`).
2. Load your CAD file using either method:
   - **Drag-and-drop** any `.glb` or `.gltf` file directly onto the 3D viewport, **or**
   - Click **Import CAD (.glb)** in the HUD panel and select your file (try `docs/assets/sample-maxswerve-cad.glb` first!).
3. Adjust alignment helpers in the CAD panel if needed:
   - **Scale Presets:**
     - `Meters (1.0)` — Onshape meters / Blender / `sample-maxswerve-cad.glb`
     - `Millimeters (0.001)` — Fusion 360 / CAD mm exports
     - `Inches (0.0254)` — Imperial CAD exports
   - **Orientation Presets:**
     - `Standard Y-up` — Standard glTF 2.0 (`+Y` up, `+X` forward)
     - `CAD Z-up → Y-up` — Rotates `-90°` around X for Z-up CAD exports
     - `+90° Yaw` — Aligns robots exported facing `+Z` or `-Z` to `+X` forward
4. Verify:
   - Your custom CAD replaces the default chassis visual while the **4 animated swerve modules** remain visible and continue steering/spinning with WPILib NT4 telemetry.
   - The **Physics Proxy** (Rapier3D collider) continues blocking walls and pushing 5 kg game pieces identically.
   - Click **Reset to Default Robot** anytime to revert back to the built-in REV MAXSwerve visual.

---

## 5. Importing into `unity_sim/` (Unity 2022.3 LTS)

| Step | Action | Details |
|------|--------|---------|
| 1 | Copy CAD asset | Place `RobotVisual.glb` (or `.stl`/`.fbx`) inside `unity_sim/Assets/Models/CAD/`. |
| 2 | Configure Scale Factor | Select the imported asset in Unity Inspector → **Model** tab → set **Scale Factor**: `1.0` (meters), `0.001` (millimeters), or `0.0254` (inches). Click **Apply**. |
| 3 | Separate Visual vs Physics | Keep `Robot_Visual` (your high-detail CAD mesh, **NO colliders**) separate from `Robot_Proxy` (simple `BoxCollider` matching bumper dimensions `~0.76 m × 0.65 m × 0.76 m` + `Rigidbody`). |
| 4 | Assign Prefab & Bridge | Attach `Robot_Visual` under `Robot_Root` and assign `robotVisual` and `robotProxy` references on `RobotPoseBridge.cs`. |
| 5 | Place 4 Swerve Modules | Position `Module0`–`Module3` under `Robot_Proxy` using Unity local coords `(-my, 0, mx)` (see `docs/AXIS_CONVERSION.md`) and bind them to `SwerveVisualizer.cs`. |
| 6 | Runtime Loading (Optional) | To swap `.glb` files at runtime without re-importing in Editor, use `RuntimeGlbLoader.cs` (powered by `com.unity.cloud.gltfast`) with the same scale & Z-up rotation presets. |

---

## 6. Post-Import Scale & Sanity Verification

Before trusting simulation physics or driver sightlines, verify physical scale against known real-world dimensions:

- [ ] **Wheel diameter check:**
  - Standard REV MAXSwerve wheel = **3 inches (`0.0762 m` diameter / `0.0381 m` radius)**.
  - Reference 6-inch FRC wheel (per `BUILD_SPEC.md`) = **6 inches (`0.1524 m` diameter / `0.0762 m` radius)**.
  - Confirm your robot footprint (`~0.76–0.90 m` with bumpers) looks proportionally accurate next to the `16.46 m × 8.23 m` field and `~0.35 m` game pieces.
- [ ] **Ground clearance check:** Tires / contact pads sit flush on `Y = 0` (not floating in midair or sunk beneath the carpet).
- [ ] **Forward nose check:** Command `+vx` (`W` key) and verify the intake / front bumper leads the motion toward the Red wall (`+X` in WPILib).
- [ ] **Physics proxy check:** Toggle **Physics Mode (`P`)** and drive into a wall and a 5 kg game piece to confirm bumper contact matches the visual outer perimeter.
