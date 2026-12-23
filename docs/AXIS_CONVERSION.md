# Coordinate System & Axis Conversion Reference

This document locks the exact coordinate transforms between **WPILib** (the authoritative robot pose source of truth), **Three.js** (`web_sim/`), and **Unity** (`unity_sim/`). Both visualizers consume the exact same NetworkTables 4 (`/sim/*`) telemetry from `wpi_robot/`.

---

## 1. Field Geometry & Origin (WPILib Standard)

All robot poses published over NetworkTables follow the standard FRC WPILib Blue-Origin field coordinate system:

| Property | Value | Notes |
|----------|-------|-------|
| Field Length (`L`) | `16.46 m` | `wx ∈ [0.0, 16.46]` |
| Field Width (`W`) | `8.23 m` | `wy ∈ [0.0, 8.23]` |
| Field Center | `(8.23, 4.115) m` | Mid-field origin for Three.js |
| Blue Alliance Wall | `wx = 0.0 m` | Driver stations Blue 1–3 behind `wx < 0` |
| Red Alliance Wall | `wx = 16.46 m` | Driver stations Red 1–3 behind `wx > 16.46` |
| Right Side Wall (from Blue POV) | `wy = 0.0 m` | |
| Left Side Wall (from Blue POV) | `wy = 8.23 m` | |
| Default Robot Start Pose | `x = 2.0 m, y = 4.115 m, heading = 0.0°` | Blue center facing `+X` (toward Red wall) |

### Coordinate System Conventions

| System | Handedness | Up Axis | Forward Axis (`heading = 0°`) | Left Axis | Positive Yaw (`+`) |
|--------|------------|---------|-------------------------------|-----------|--------------------|
| **WPILib** (`wpi_robot`) | Right-handed | `+Z` | `+X` (toward Red wall) | `+Y` | Counter-clockwise (CCW) from above |
| **Three.js** (`web_sim`) | Right-handed | `+Y` | `+X` (toward Red wall) | `-Z` | Counter-clockwise (CCW) around `+Y` |
| **Unity** (`unity_sim`) | Left-handed | `+Y` | `+Z` (toward Red wall) | `-X` | Clockwise (CW) around `+Y` |

---

## 2. WPILib → Three.js (`web_sim/`)

`web_sim` centers the FRC field at Three.js world origin `(0, 0, 0)` so orbit controls, shadow frustums, and lighting stay symmetric around the arena.

### Position & Heading Transform

| Quantity | WPILib Input | Three.js Formula | Notes |
|----------|--------------|------------------|-------|
| World X | `wx` (m) | `tx = wx - 8.23` | Blue wall at `-8.23`, Red wall at `+8.23` |
| World Y (Up) | `wz` (m, default `0`) | `ty = wz` | Carpet surface at `ty = 0` |
| World Z | `wy` (m) | `tz = -(wy - 4.115)` | Right wall (`wy=0`) at `+4.115`, Left wall (`wy=8.23`) at `-4.115` |
| Robot Yaw | `wpiHeadingRad` (CCW+) | `threeYawRad = +wpiHeadingRad` | Rotation around `+Y` (`deg * π / 180`) |

Inverse transform (Three.js → WPILib, used when reporting physics positions):
```ts
wx = tx + 8.23
wy = 4.115 - tz
wz = ty
wpiHeadingDeg = threeYawRad * 180 / Math.PI
```

### Swerve Module Transforms (`web_sim`)

| Quantity | Formula |
|----------|---------|
| Module Local Position | `(mx, 0, -my)` |
| Module 0 (Front-Left) | `(+0.35, 0, -0.35)` m |
| Module 1 (Front-Right) | `(+0.35, 0, +0.35)` m |
| Module 2 (Back-Left) | `(-0.35, 0, -0.35)` m |
| Module 3 (Back-Right) | `(-0.35, 0, +0.35)` m |
| Steer Yoke Rotation | `yoke.rotation.y = +angleRad` (CCW+ around `+Y`) |
| Wheel Roll Accumulation | `wheelAngle -= (speed / wheelRadius) * dt` around local `+Z` axle |

> **Why `-=` around local `+Z`?** With the module pointing forward along `+X` and `+Y` up, a forward velocity (`speed > 0`) rolls the top of the tire forward (`+X`), which is a **clockwise** rotation when looking down the `+Z` axis (negative right-hand rotation around `+Z`).

---

## 3. WPILib → Unity (`unity_sim/`)

`unity_sim` maps WPILib's right-handed Z-up frame into Unity's left-handed Y-up frame (`AxisConverterCore.cs` / `AxisConverter.cs`).

### Position & Heading Transform

| Quantity | WPILib Input | Unity Formula | Notes |
|----------|--------------|---------------|-------|
| World X (Right) | `wy` (m, left) | `Unity.X = -wy` | Strafe left (`+wy`) moves `-X` |
| World Y (Up) | `wz` (m, default `0`) | `Unity.Y = wz` | Floor at `Y = 0` |
| World Z (Forward) | `wx` (m, forward) | `Unity.Z = wx` | Drive forward (`+wx`) moves `+Z` |
| Robot Yaw | `wpiHeadingDeg` (CCW+) | `Unity.YawDeg = -wpiHeadingDeg` | Unity `+Y` rotation is CW+, so negate WPILib CCW+ |

Inverse transform (Unity → WPILib):
```csharp
wx = unityPos.z;
wy = -unityPos.x;
wz = unityPos.y;
wpiHeadingDeg = -unityYawDeg;
```

### Swerve Module Transforms (`unity_sim`)

| Quantity | Formula |
|----------|---------|
| Module Local Position | `(-my, 0, mx)` |
| Module 0 (Front-Left) | `(-0.35, 0, +0.35)` m |
| Module 1 (Front-Right) | `(+0.35, 0, +0.35)` m |
| Module 2 (Back-Left) | `(-0.35, 0, -0.35)` m |
| Module 3 (Back-Right) | `(+0.35, 0, -0.35)` m |
| Steer Yoke Rotation | `localRotation = Quaternion.Euler(0f, -angleDeg, 0f)` |
| Wheel Roll Accumulation | `wheelAngleRad += (speed / wheelRadius) * dt` around local `+X` axle (converted to degrees) |

> **Why `+=` around local `+X`?** In Unity's left-handed coordinate system, with forward along `+Z` and `+X` pointing right, a forward-rolling tire rotates **clockwise** when looking down `+X`, which is a **positive** left-handed rotation around `+X`.

---

## 4. Camera Coordinates (All 6 Alliance Stations + Robot & Overhead)

Alliance station cameras sit approximately `1.05 m` behind each alliance wall at driver eye height (`wz = 1.65 m`), looking toward field center `(wx = 8.23, wy = 4.115, wz = 0.60)`.

| Key | Camera Name | WPILib `(wx, wy, wz)` m | Three.js `(tx, ty, tz)` m | Unity `(ux, uy, uz)` m | Look Direction |
|-----|-------------|-------------------------|---------------------------|------------------------|----------------|
| `1` | Red Station 1 (Red Left) | `(17.50, 1.85, 1.65)` | `(+9.27, 1.65, +2.265)` | `(-1.85, 1.65, 17.50)` | Toward Blue (`-X_wpi`) |
| `2` | Red Station 2 (Red Center) | `(17.50, 4.115, 1.65)` | `(+9.27, 1.65, 0.000)` | `(-4.115, 1.65, 17.50)` | Toward Blue (`-X_wpi`) |
| `3` | Red Station 3 (Red Right) | `(17.50, 6.38, 1.65)` | `(+9.27, 1.65, -2.265)` | `(-6.38, 1.65, 17.50)` | Toward Blue (`-X_wpi`) |
| `4` | Blue Station 1 (Blue Left) | `(-1.05, 6.38, 1.65)` | `(-9.28, 1.65, -2.265)` | `(-6.38, 1.65, -1.05)` | Toward Red (`+X_wpi`) |
| `5` | Blue Station 2 (Blue Center) | `(-1.05, 4.115, 1.65)` | `(-9.28, 1.65, 0.000)` | `(-4.115, 1.65, -1.05)` | Toward Red (`+X_wpi`) |
| `6` | Blue Station 3 (Blue Right) | `(-1.05, 1.85, 1.65)` | `(-9.28, 1.65, +2.265)` | `(-1.85, 1.65, -1.05)` | Toward Red (`+X_wpi`) |
| `R` | Robot-Mounted First-Person | Robot local `(+0.30, 0.0, 0.45)` | Robot local `(+0.30, 0.45, 0.0)` | Robot local `(0.0, 0.45, +0.30)` | Robot forward (`heading`) |
| `0` | Overhead / Free Orbit | `(8.23, -3.885, 11.50)` | `(0.00, 11.50, +8.00)` | `(+3.885, 11.50, 8.23)` | Field center `(0, 0, 0)` |

*Note: "Left" and "Right" are defined from each driver's own perspective behind their glass wall: Blue drivers look toward `+X_wpi`, so Blue Left (`4`) is `wy = 6.38` and Blue Right (`6`) is `wy = 1.85`; Red drivers look toward `-X_wpi`, so Red Left (`1`) is `wy = 1.85` and Red Right (`3`) is `wy = 6.38` (matching `web_sim/src/core/constants.ts`).*

---

## 5. Sign Verification Checklist

Run these 6 tests whenever modifying kinematics, CAD orientation, or a visualizer camera:

- [ ] **Pure Forward (`+vx`, `vy=0`, `omega=0`):**
  - WPILib `x` increases; `y` and `heading` remain constant.
  - `web_sim`: Robot moves toward Red Alliance wall (`+X_three`); all 4 wheels point `0°` and roll forward (`wheelAngle` decreases).
  - `unity_sim`: Robot moves toward `+Z_unity`; all 4 wheels point `0°` and roll forward (`wheelAngle` increases).
- [ ] **Pure Strafe Left (`vx=0`, `+vy`, `omega=0`):**
  - WPILib `y` increases; `x` and `heading` remain constant.
  - `web_sim`: Robot moves left from Blue POV (`-Z_three`); all 4 modules steer to `+90°` (or optimized `-90°` with negative speed).
  - `unity_sim`: Robot moves `-X_unity`; all 4 modules steer `-90°` in Unity Y.
- [ ] **Pure Counter-Clockwise Spin (`vx=0`, `vy=0`, `+omega`):**
  - WPILib `heading` increases (`0° → +90° → +180°`).
  - `web_sim`: Robot spins **CCW** when viewed from Overhead camera (`0`).
  - `unity_sim`: Robot spins **CCW** when viewed from above (`Unity.YawDeg` decreases).
- [ ] **Blue Station 2 POV (`5`) sanity check:**
  - Press `W` (forward): robot drives **away** from the Blue glass toward the Red wall.
  - Press `A` (strafe left): robot slides to the **left** of the screen.
  - Press `Q` (spin CCW): robot rotates **counter-clockwise** from above.
- [ ] **Red Station 2 POV (`2`) sanity check:**
  - Looking back toward Blue, pressing `W` (field-relative `+X`) drives the robot **toward** the Red driver station glass.
- [ ] **CAD Forward Orientation check:**
  - Load `docs/assets/sample-maxswerve-cad.glb` — the orange intake roller and cyan front chevron must face `+X` (toward Red wall at `heading = 0°`).
