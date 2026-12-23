# FRC MAXSwerve Simulator

A cross-platform first-person FRC simulator built around a single authoritative **WPILib Java MAXSwerve simulation** streaming live 50 Hz telemetry over **NetworkTables 4 (NT4 v4.1 WebSocket)** to two 3D visualizers:

1. **`wpi_robot/` (Java / WPILib)** — Authoritative REV MAXSwerve kinematics, module optimization, field/robot-relative driving, pose odometry, and real WPILib NT4/NT3 server (`5810` / `1735`) with zero NI Driver Station required.
2. **`web_sim/` (Browser — Three.js + Rapier3D)** — Instant-launch 3D arena with all 6 alliance-station POVs, robot-mounted camera, live `.glb`/`.gltf` CAD import from Fusion 360 or Onshape, and a toggle between **Visual-Only** and **Physics-Interaction** (5 kg game pieces + field walls).
3. **`unity_sim/` (Unity 2022.3 LTS — Pure C# NT4)** — Cross-platform Unity project (macOS Apple Silicon, Windows, Linux) using a pure-C# `ClientWebSocket` NT4 v4.1 client (no Windows-only `ntcore.dll`) with automated `.NET` unit & loopback integration tests.

---

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│                wpi_robot/ (Java / WPILib)                │
│  REV MAXSwerve Kinematics · SwerveModuleSim · 50 Hz Loop │
│  Real WPILib NT4 v4.1 Server (ws://127.0.0.1:5810)       │
└───────────────┬──────────────────────────┬───────────────┘
                │  /sim/robot/* (50 Hz)    │  /sim/input/* & /sim/control/*
                │  /sim/modules/0..3/*     │  (bi-directional NT4 WebSocket)
        ┌───────▼───────────────┐  ┌───────▼────────────────┐
        │   web_sim/ (Browser)  │  │  unity_sim/ (Unity C#) │
        │  Three.js + Rapier3D  │  │  Pure-C# NT4 Client    │
        │  6 Alliance POVs + R  │  │  6 Alliance POVs + R   │
        │  Drag-and-Drop .glb   │  │  glTFast / CAD Import  │
        │  Visual vs Physics    │  │  Visual vs Physics     │
        └───────────────────────┘  └────────────────────────┘
```

---

## Quick Start (One Command)

### Prerequisites
- **JDK 17+** (macOS: `brew install openjdk@17`)
- **Node.js 20+ & npm** (macOS: `brew install node`)
- **.NET SDK 8+** (optional, for `unity_sim` tests: `brew install dotnet`)
- **Unity 2022.3 LTS** (optional, only if opening `unity_sim/` in the Unity Editor)

### Launch Both WPILib Sim + 3D Browser Visualizer

```bash
./scripts/start.sh
```

Then open **`http://127.0.0.1:5173`** in your browser. Press `Ctrl+C` in the terminal to stop both processes cleanly.

Optional environment overrides (zero hardcoded LAN IPs):
```bash
NT4_PORT=5810 NT3_PORT=1735 WEB_PORT=5173 ./scripts/start.sh
```

### Run All Automated Tests

```bash
./scripts/test-all.sh
```

Runs `wpi_robot` Gradle build & JUnit 5 tests, `web_sim` TypeScript + Vitest + Vite production build, `unity_sim` `dotnet test`, and `.glb` sample CAD integrity verification.

---

## Controls & Features

| Key / Input | Action |
|-------------|--------|
| `W` / `A` / `S` / `D` or Arrow Keys | Drive forward/back & strafe left/right (also supports Web Gamepad & WPILib Xbox controller) |
| `Q` / `E` | Rotate counter-clockwise (CCW) / clockwise (CW) |
| `1`, `2`, `3` | **Red Alliance Station POVs** (Left, Center, Right) |
| `4`, `5`, `6` | **Blue Alliance Station POVs** (Left, Center, Right) |
| `R` | **Robot-Mounted First-Person POV** |
| `0` | **Overhead / Free Orbit Camera** (mouse drag to orbit, scroll to zoom) |
| `P` (or HUD button) | Toggle **Visual-Only** vs **Physics-Interaction** mode (walls + 5 kg game pieces) |
| `F` (or HUD button) | Toggle **Field-Relative** vs **Robot-Relative** driving |
| `Backspace` (or HUD button) | Reset robot pose `(2.0, 4.115, 0°)` and scatterable field game pieces |
| Drag & drop `.glb` / `.gltf` | Import custom Fusion 360 or Onshape robot CAD (try [`docs/assets/sample-maxswerve-cad.glb`](./docs/assets/sample-maxswerve-cad.glb)) |

---

## Screenshots & Demo Clips

*Verified captures from the live running WPILib 50 Hz NT4 + Three.js + Rapier3D simulator:*

### Live Demo Clips

- **Live Driving, Swerve Steering & Alliance POV Switching:**
  - Animated Preview: ![Live Driving and POV Demo](./docs/media/demo-driving-pov.gif)
  - Full H.264 MP4 Video: [`docs/media/demo-driving-pov.mp4`](./docs/media/demo-driving-pov.mp4)
- **Visual-Only vs. Physics-Interaction Mode (5 kg Game Pieces & Field Walls):**
  - Animated Preview: ![Visual vs Physics Mode Demo](./docs/media/demo-physics-vs-visual.gif)
  - Full H.264 MP4 Video: [`docs/media/demo-physics-vs-visual.mp4`](./docs/media/demo-physics-vs-visual.mp4)

### Verified Screenshots

| View | Screenshot |
|------|------------|
| **Overhead Field & MAXSwerve Robot** | ![Overhead Field and Robot](./docs/media/01-overhead-field-robot.png) |
| **Red Alliance Station POV (`2`)** | ![Red Alliance Station POV](./docs/media/02-alliance-red-pov.png) |
| **Blue Alliance Station POV (`5`)** | ![Blue Alliance Station POV](./docs/media/03-alliance-blue-pov.png) |
| **Robot-Mounted First-Person POV (`R`)** | ![Robot Mounted First-Person POV](./docs/media/04-robot-mounted-pov.png) |
| **Imported Custom `.glb` CAD Robot** | ![Imported GLB CAD Model](./docs/media/05-cad-glb-imported.png) |
| **Physics Mode Collision (5 kg Game Pieces)** | ![Physics Collision Mode](./docs/media/06-physics-collision.png) |

---

## NetworkTables 4 Contract

- **Protocol:** Official WPILib NT4 v4.1 WebSocket (`subprotocol: v4.1.networktables.first.wpi.edu`)
- **Default Endpoint:** `ws://127.0.0.1:5810/nt/<client-name>` (NT3 fallback TCP port `1735`)
- **Update Rate:** `50 Hz` (every 20 ms)

### Telemetry Topics (`wpi_robot` → Visualizers)

| Topic | Type | Units / Range | Description |
|-------|------|---------------|-------------|
| `/sim/robot/x` | `double` | meters `[0, 16.46]` | Field X position (Blue wall `0` → Red wall `16.46`) |
| `/sim/robot/y` | `double` | meters `[0, 8.23]` | Field Y position (Right wall `0` → Left wall `8.23`) |
| `/sim/robot/heading` | `double` | degrees (CCW+) | Robot heading (`0°` facing `+X` toward Red wall) |
| `/sim/robot/vx` | `double` | m/s | Field/chassis X velocity |
| `/sim/robot/vy` | `double` | m/s | Field/chassis Y velocity |
| `/sim/robot/omega` | `double` | deg/s | Angular velocity (CCW+) |
| `/sim/robot/fieldRelative` | `boolean` | `true` / `false` | Active drive coordinate frame |
| `/sim/robot/mode` | `string` | `"visual"` \| `"physics"` | Active simulation interaction mode |
| `/sim/robot/heartbeat` | `double` | seconds | Monotonic simulation clock |
| `/sim/modules/0..3/angle` | `double` | degrees (CCW+) | Module steer angle (`0=FL, 1=FR, 2=BL, 3=BR`) |
| `/sim/modules/0..3/speed` | `double` | m/s | Module wheel linear speed |

### Control Topics (Visualizers → `wpi_robot`)

| Topic | Type | Description |
|-------|------|-------------|
| `/sim/input/vx` | `double` | Desired X velocity (m/s) |
| `/sim/input/vy` | `double` | Desired Y velocity (m/s) |
| `/sim/input/omega` | `double` | Desired angular velocity (rad/s) |
| `/sim/input/fieldRelative` | `boolean` | Enable/disable field-relative control |
| `/sim/control/reset` | `double` | Monotonic counter; incrementing resets pose & velocities |
| `/sim/control/resetX`, `resetY`, `resetHeading` | `double` | Target pose for reset (default `2.0, 4.115, 0.0`) |
| `/sim/control/mode` | `string` | Requested sim mode (`"visual"` or `"physics"`) |

---

## Docker Compose Deployment

Run both the headless WPILib NT4 server and nginx-hosted `web_sim` in containers:

```bash
docker compose up --build
```

- Web Visualizer: `http://127.0.0.1:8080` (override with `WEB_PORT`)
- NT4 WebSocket: `ws://127.0.0.1:5810/nt/frc-web-sim` (override with `NT4_PORT` and `VITE_NT4_URL`)

---

## Unity 2022.3 LTS Visualizer (`unity_sim/`)

1. Start `wpi_robot` first (`./scripts/start.sh` or `cd wpi_robot && ./gradlew runSim`).
2. Open `unity_sim/` in **Unity Hub (Unity 2022.3 LTS or later)**.
3. Open `Assets/Scenes/MainField.unity` and press **Play**.
4. Verify pure-C# NT4 protocol & axis conversion tests without Unity Editor:
   ```bash
   cd unity_sim && dotnet test
   ```

---

## Documentation

- **[`BUILD_SPEC.md`](./BUILD_SPEC.md)** — Original architecture & executable build specification.
- **[`docs/AXIS_CONVERSION.md`](./docs/AXIS_CONVERSION.md)** — Locked WPILib → Three.js & Unity coordinate transforms, camera positions, and sign checklist.
- **[`docs/CAD_EXPORT_CHECKLIST.md`](./docs/CAD_EXPORT_CHECKLIST.md)** — Fusion 360 & Onshape export workflow, scale presets, and wheel calibration.
- **[`docs/assets/sample-maxswerve-cad.glb`](./docs/assets/sample-maxswerve-cad.glb)** — Ready-to-import binary glTF 2.0 sample robot CAD (reproducible via `python3 scripts/generate_sample_glb.py`).
