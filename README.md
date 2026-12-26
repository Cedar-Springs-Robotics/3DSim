# FRC MAXSwerve Simulator

A cross-platform first-person FRC simulator built around a single authoritative **WPILib Java MAXSwerve simulation** streaming live 50 Hz telemetry over **NetworkTables 4 (NT4 v4.1 WebSocket)** to two 3D visualizers:

1. **`wpi_robot/` (Java / WPILib)** — Authoritative REV MAXSwerve kinematics, **4 drive modes** (Field/Robot Swerve, Arcade, Tank) + **3 speed profiles**, **4 built-in 50 Hz autonomous routines**, live FRC match & Speaker/Amp scoring engine, and real WPILib NT4/NT3 server (`5810` / `1735`) with zero NI Driver Station required.
2. **`web_sim/` (Browser — Three.js + Rapier3D)** — Instant-launch 3D arena supporting **Private Solo Sessions** (isolated per user), **3v3 Multiplayer Rooms** (up to 3 Blue vs 3 Red bots with shared field pieces, bumping/defense & live scoreboard), and **WPILib NT4 Live** mode, plus all 6 alliance-station POVs, robot-mounted camera, 3D Blue/Red Speakers & Amps with parabolic Note shot arcs, **Custom Autonomous Path Builder**, **6 driver training drills with Ghost PB Replay**, **2D Field Mini-Map**, **Mobile Touch Controls**, **Gamepad Calibration**, live `.glb`/`.gltf` CAD import, and **Visual-Only** vs **Physics-Interaction** modes.
3. **`sim_server/` (Node.js + TypeScript)** — Multi-user gateway serving `web_sim/` with scrypt-hashed user/password authentication, a built-in **`/admin`** user & room management console, server-authoritative **3v3 Multiplayer Rooms** over `/ws/multiplayer`, optional `/nt/*` WebSocket proxying, and GitHub Pages free-workload deployment ([`docs/HOSTING_GITHUB.md`](./docs/HOSTING_GITHUB.md)).
4. **`unity_sim/` (Unity 2022.3 LTS — Pure C# NT4)** — Cross-platform Unity project (macOS Apple Silicon, Windows, Linux) using a pure-C# `ClientWebSocket` NT4 v4.1 client (no Windows-only `ntcore.dll`) with matching Multi-Drive, Auton, Scoring & Training cores plus automated `.NET` unit & loopback integration tests.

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

Optional environment overrides (zero hardcoded LAN IPs — see [`.env.example`](./.env.example) for all supported variables):
```bash
cp .env.example .env
NT4_PORT=5810 NT3_PORT=1735 WEB_PORT=5173 ./scripts/start.sh
```

### Run All Automated Tests

```bash
./scripts/test-all.sh
```

Runs toolchain preflight checks (`java` 17+, `node`, `npm`, `dotnet`, `python3`), `wpi_robot` Gradle build & JUnit 5 tests, `web_sim` TypeScript + Vitest + Vite production build, `unity_sim` `dotnet test`, and `.glb` sample CAD integrity verification for both `docs/assets/sample-maxswerve-cad.glb` and `unity_sim/Assets/Models/CAD/RobotVisual.glb`. The same full suite runs automatically in Forgejo Actions via [`.forgejo/workflows/ci.yml`](./.forgejo/workflows/ci.yml).

---

## Controls & Features

| Key / Input | Action |
|-------------|--------|
| `W` / `A` / `S` / `D` or Arrow Keys | **Swerve:** translate/strafe · **Arcade:** `W`/`S` throttle + `A`/`D` or `←`/`→` turn · **Tank:** `W`/`S` Left Track + `↑`/`↓` (or `I`/`K`) Right Track (also supports Web Gamepad & WPILib `XboxController(0)`) |
| `Q` / `E` | Rotate counter-clockwise (CCW) / clockwise (CW) in Swerve modes |
| Hold `Shift` | **Precision Mode** (`35%` speed scale: `1.68 m/s` linear, `1.925 rad/s` rotation on Standard profile) for tight bumper docking & scoring alignment |
| `G` (or HUD selector) | Cycle **Drive Mode** (`Swerve Field` → `Swerve Robot` → `Arcade` → `Tank`) |
| `M` (or HUD button) | Open / close **Match & Auton** panel (Drive Mode, Speed Profile, 4 Built-in Autons + Custom Path Builder, Live Scoreboard) |
| `Z` / `X` / `C` / `Space` | **Game Pieces:** `Z` Intake nearest Note · `X` Shoot Speaker · `C` Score Amp · `Space` Smart Action (Intake / Amp / Speaker) |
| `T` (or HUD button) | Open / close **Training Drills** menu (`web_sim`, with PB Ghost Replay toggle) or cycle drills (`unity_sim`) |
| `N` (or HUD button) | Toggle **2D Field Mini-Map** overlay (live robot pose, heading arrow, game pieces, scoring zones & active waypoints) |
| `Enter` | **Restart** the active training drill immediately |
| `Esc` | **Exit** active training drill and return to Free Practice |
| `1`, `2`, `3` | **Red Alliance Station POVs** (Left, Center, Right) |
| `4`, `5`, `6` | **Blue Alliance Station POVs** (Left, Center, Right) |
| `R` | **Robot-Mounted First-Person POV** |
| `0` | **Overhead / Free Orbit Camera** (mouse drag to orbit, scroll to zoom) |
| `P` (or HUD button) | Toggle **Visual-Only** vs **Physics-Interaction** mode (walls + 5 kg game pieces) |
| `F` (or HUD button) | Toggle **Field-Relative** vs **Robot-Relative** driving |
| `Backspace` (or HUD button) | Reset robot pose `(2.0, 4.115, 0°)` and scatterable field game pieces |
| Drag & drop `.glb` / `.gltf` | Import custom Fusion 360 or Onshape robot CAD (try [`docs/assets/sample-maxswerve-cad.glb`](./docs/assets/sample-maxswerve-cad.glb)) |

---

## Drive Modes & Configurations

Switch drivetrain configurations on the fly (`G` or **Match & Auton (`M`)** panel) on the same authoritative **50 Hz REV MAXSwerve 4-module base**:

| Drive Mode | NT4 ID | How It Drives | Keyboard / Gamepad |
|------------|--------|---------------|--------------------|
| **Full Swerve (Field-Rel)** | `swerve-field` | Holonomic field-oriented translation + yaw | `WASD` + `Q`/`E` · L-Stick + R-Stick X |
| **Full Swerve (Robot-Rel)** | `swerve-robot` | Holonomic robot-centric translation + yaw | `WASD` + `Q`/`E` · L-Stick + R-Stick X |
| **Arcade Drive on Swerve** | `arcade` | All 4 modules lock at **`0°`**; differential left/right wheel speeds (`throttle`, `turn`, squared shaping) | `W`/`S` + `A`/`D` (or `←`/`→`) · L-Stick Y + R-Stick X |
| **Tank Drive on Swerve** | `tank` | All 4 modules lock at **`0°`**; independent Left (`FL+BL`) & Right (`FR+BR`) tracks | `W`/`S` + `↑`/`↓` (or `I`/`K`) · L-Stick Y + R-Stick Y |

- **3 Speed Profiles:** **Rookie** (`2.5 m/s`, `3.0 rad/s`), **Standard** (`4.8 m/s`, `5.5 rad/s`), and **Turbo** (`5.5 m/s`, `6.8 rad/s`).

---

## Autonomous Routines & Match Scoring

Run full **`15 s` Autonomous → `120 s` Teleop → Finished** FRC matches (or standalone 15 s Auton / Teleop practice) from the **Match & Auton (`M`)** panel—driven at 50 Hz by WPILib Java (`wpi_robot`) with live 3D Blue/Red Speakers, Amps, carried Note visuals, and parabolic shot arcs!

| Auton Routine | NT4 ID | Summary | Expected Score |
|---------------|--------|---------|----------------|
| **Leave Starting Zone** | `mobility` | Drives across Blue Auto Line (`wx ≥ 3.3 m`) | **`2 pts`** (`+2 Leave`) |
| **1-Piece Score & Leave** | `one-piece-score` | Shoots preload into Blue Speaker (`+5`), crosses Auto Line (`+2`) | **`7 pts`** |
| **2-Piece Center Auto** | `two-piece-center` | Scores preload (`+5`), intakes Center Wing Note, scores 2nd Speaker (`+5`), leaves (`+2`) | **`12 pts`** |
| **Amp-Side 2-Piece Auto** | `amp-side-auto` | Scores preload in Blue Amp (`+2`), intakes North Note, shoots Speaker (`+5`), leaves (`+2`) | **`9 pts`** |

- **Match Scoring Rules:** **Leave Bonus** `+2` (`AUTON`, `wx ≥ 3.3 m`) · **Speaker** `+5` (`AUTON`) / `+2` (`TELEOP`) within `4.2 m` (`X`) · **Amp** `+2` (`AUTON`) / `+1` (`TELEOP`) within `2.0 m` (`C`) · **Intake** nearest Note within `1.2 m` (`Z`, or **`Space`** Smart Action).
- See **[`docs/AUTON_AND_SCORING.md`](./docs/AUTON_AND_SCORING.md)** for full drive-mode mappings, step-by-step autonomous trajectories, how students can add custom Java Auto routines in `wpi_robot`, and the complete extended NT4 contract.

### Multi-Drive, Auton & Match Scoring Demo & Verified Screenshots

- **Live Multi-Drive (Tank ↔ Swerve), 2-Piece Center Auton & Speaker/Amp Scoring Showcase:**
  - Animated Preview: ![Multi-Drive, Auton and Match Scoring Demo](./docs/media/demo-auton-and-scoring.gif)
  - Full H.264 MP4 Video: [`docs/media/demo-auton-and-scoring.mp4`](./docs/media/demo-auton-and-scoring.mp4)

| Feature | Screenshot |
|---------|------------|
| **Tank / Arcade Drive on MAXSwerve (`0°`-Locked Differential Wheels)** | ![Drive Modes Tank and Arcade](./docs/media/11-drive-modes-tank-arcade.png) |
| **2-Piece Center Auto (Live WPILib 15s Auton & Scoring)** | ![2-Piece Center Auton Scoring](./docs/media/12-auton-two-piece-scoring.png) |
| **3D Blue Speaker, Amp Pocket & Live Match Scoreboard** | ![Speaker Amp Match Scoreboard](./docs/media/13-speaker-amp-match-score.png) |

---

## Driving Training Scenarios

Practice swerve driving solo or with your full drive team using **6 built-in progressive training drills** (available in both `web_sim/` and `unity_sim/`) with live stopwatches, automated penalty tracking, **Gold / Silver / Bronze** medals, and saved Personal Bests.

Press **`T`** (or click **Training Drills (T)**) to open the menu, **`Enter`** to restart the active drill, **`Esc`** to return to Free Practice, and hold **`Shift`** for Precision Mode (`35%` speed).

| # | Drill | Difficulty | Skill Focus | Gold Target |
|---|-------|------------|-------------|-------------|
| 1 | **Figure-8 Swerve Slalom** (`figure8`) | Beginner | Swerve cornering, racing lines & flow (`+2.0 s` pylon hit) | `≤ 18 s` |
| 2 | **Precision Bumper Docking** (`box-dock`) | Beginner | Alignment, heading control & `Shift` Precision Mode (`0.75 s` hold) | `≤ 20 s` |
| 3 | **Field-Relative Orbit & Pirouette** (`field-rel-spin`) | Intermediate | Field-relative mastery while accumulating `≥ 360°` yaw spin | `≤ 16 s` |
| 4 | **Game-Piece Delivery Cycle** (`cycle-rush`) | Intermediate | Match cycling & Rapier3D physics (push `3` × `5 kg` Notes into Blue Scoring Zone) | `≤ 25 s` |
| 5 | **Defense Evasion Gauntlet** (`defense-gauntlet`) | Advanced | Dodging 2 patrolling Red-bumper defenders & cones (`+3.0 s` foul) | `≤ 22 s` |
| 6 | **Far-Side Driver Station Challenge** (`blind-pov`) | Advanced | Far-end Red Station 1 (`1`) POV, `R` camera swaps & final dock | `≤ 24 s` |

See the complete **[`docs/TRAINING_GUIDE.md`](./docs/TRAINING_GUIDE.md)** for full target times, penalty rules, keyboard vs. Xbox/PS controller coaching cues, a 30-minute team practice progression, and Unity setup.

### Training Drills Demo & Verified Screenshots

- **Live Training Drills Showcase (Figure-8, Precision Dock, Defense Gauntlet & Cycle Rush):**
  - Animated Preview: ![Driving Training Drills Demo](./docs/media/demo-training-drills.gif)
  - Full H.264 MP4 Video: [`docs/media/demo-training-drills.mp4`](./docs/media/demo-training-drills.mp4)

| Training Drill | Screenshot |
|----------------|------------|
| **Figure-8 Swerve Slalom** | ![Figure-8 Swerve Slalom Drill](./docs/media/07-training-figure8-slalom.png) |
| **Precision Bumper Docking** | ![Precision Bumper Docking Drill](./docs/media/08-training-precision-dock.png) |
| **Defense Evasion Gauntlet** | ![Defense Evasion Gauntlet Drill](./docs/media/09-training-defense-gauntlet.png) |
| **Game-Piece Delivery Cycle** | ![Game-Piece Delivery Cycle Drill](./docs/media/10-training-cycle-rush.png) |

---

## Driver Assist, Telemetry & Custom Auton Tools

Built into `web_sim/` to support real drive-team practice on laptops, tablets, and competition controllers:

1. **2D Field Mini-Map (`N`):** Toggle a live top-down 2D canvas field radar showing field markings, Speaker/Amp zones, live robot footprint & heading vector, carried Note indicator, dynamic field Notes, active training gates/docks/cones, patrolling Red defenders, and the PB Ghost robot.
2. **Mobile & Tablet Touch Controls:** Auto-enabled on coarse-pointer touchscreens (and toggleable anytime via **Touch Pad**) with dual virtual thumbsticks dynamically labeled for the active Drive Mode (`Swerve: Strafe | Rotate`, `Arcade: Throttle | Turn`, `Tank: Left Track | Right Track`) plus tactile `Intake`, `Speaker`, `Amp`, and `Slow` pads.
3. **Training Ghost Replay:** Samples your robot pose at 10 Hz during every Training Drill and saves each new Personal Best track in `localStorage`. On subsequent runs, race live against a translucent glowing cyan Ghost MAXSwerve robot (`RACING PB GHOST`).
4. **Gamepad Mapping Visualizer & Calibration Drawer:** Open **Gamepad** in the Match/Drive panel to inspect live Left/Right stick & trigger axes and tune **Deadband (`0.02–0.25`)**, **Expo Curve (`1.0–2.5`)**, and **Invert X / Y / Rotate** settings (persisted in `localStorage`).
5. **Custom Autonomous Path Builder:** Open **Custom Auto Builder** in the Match & Auton panel to click waypoints on a 2D field canvas, set per-waypoint headings (`-180°..180°`) and actions (`Move`, `Intake`, `Shoot Speaker`, `Score Amp`), **Run Custom Auto Live** in 3D, or **Export WPILib Java** (`AutonEngine.java` waypoint code with one-click copy).

### New Feature Screenshots

| Feature | Screenshot |
|---------|------------|
| **2D Field Mini-Map (`N`), Scoring Range Ring & HUD** | ![2D Field Mini-Map and Scoring Range Ring](./docs/media/14-minimap-range-ring-hud.png) |
| **Custom Autonomous Path Builder & WPILib Java Export** | ![Custom Autonomous Path Builder](./docs/media/15-custom-auton-builder.png) |
| **Mobile (`390×844`) Virtual Touch Joysticks & Action Pads** | ![Mobile Virtual Touch Controls](./docs/media/16-mobile-touch-controls.png) |
| **Training PB Ghost Replay & Gamepad Calibration** | ![Training Ghost Replay and Gamepad Calibration](./docs/media/17-ghost-replay-and-gamepad.png) |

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

> **Extended Multi-Drive, Autonomous & Match Scoring Topics:** `/sim/robot/{driveMode,speedProfile}`, `/sim/control/{driveMode,speedProfile}`, `/sim/input/{leftTrack,rightTrack,throttle,turn}`, `/sim/auton/selected`, `/sim/match/{phase,timeRemaining,autonSelected,autonStep,command,commandSeq}`, and `/sim/scoring/{hasGamePiece,totalScore,autoScore,teleopScore,speakerCount,ampCount,leaveBonus,lastEvent,lastEventSeq,command,commandSeq}` are documented in full in **[`docs/AUTON_AND_SCORING.md`](./docs/AUTON_AND_SCORING.md#4-extended-networktables-4-nt4-contract)**.

---

## Docker Compose Deployment

Run both the headless WPILib NT4 server and non-root nginx-hosted `web_sim` in containers:

```bash
cp .env.example .env   # optional — customize ports or BIND_HOST
docker compose up --build
```

- **Localhost-safe by default:** Host port bindings default to `${BIND_HOST:-127.0.0.1}` (`127.0.0.1:8080`, `127.0.0.1:5810`, `127.0.0.1:1735`) so the unauthenticated NT4/web endpoints are never accidentally exposed on a LAN unless you explicitly set `BIND_HOST=0.0.0.0`.
- **Web Visualizer:** `http://127.0.0.1:8080` (mapped to non-root container port `8080`; override with `WEB_PORT`).
- **NT4 WebSocket Proxy:** `VITE_NT4_URL` defaults to `/nt/frc-web-sim`, which nginx reverse-proxies over WebSockets to `wpi-robot:5810` so both local and reverse-proxied deployments work without hardcoding host IPs (direct TCP NT4/NT3 remain available on `127.0.0.1:5810` / `1735`).
- **Health-gated startup:** `web-sim` waits for `wpi-robot` to pass its NT4 TCP healthcheck (`condition: service_healthy`), and both containers enforce `no-new-privileges:true`.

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

- **[`docs/CONNECTING_YOUR_CODE.md`](./docs/CONNECTING_YOUR_CODE.md)** — Step-by-step developer guide for connecting your own WPILib Java, Python (RobotPy), or C++ robot code to the 3D simulator (includes copy-paste drop-in `SimBridge` code, NT4 contract, and cloud/local connection tips).
- **[`docs/AGENT_CAD_GENERATOR.md`](./docs/AGENT_CAD_GENERATOR.md)** — Ready-to-feed AI Agent prompt & technical spec to have any coding/CAD agent generate a verified, drop-in `.glb`/`.gltf` robot model (includes standalone zero-dependency validator).
- **[`docs/HOSTING_GITHUB.md`](./docs/HOSTING_GITHUB.md)** — Free cloud hosting guide (GitHub Pages + Render Free + Upstash Redis for persistent accounts, PBs, keybinds, and 3v3 multiplayer).
- **[`docs/AUTON_AND_SCORING.md`](./docs/AUTON_AND_SCORING.md)** — Complete guide to all 4 Drive Modes, 3 Speed Profiles, 4 built-in WPILib Autonomous routines, adding custom Java Auto routines, Match Scoring rules, and the extended NT4 contract.
- **[`docs/TRAINING_GUIDE.md`](./docs/TRAINING_GUIDE.md)** — Student-friendly FRC Swerve Driver Training Guide covering all 6 built-in drills, medal targets, coaching cues, and a 30-minute team practice progression.
- **[`BUILD_SPEC.md`](./BUILD_SPEC.md)** — Original architecture & executable build specification.
- **[`docs/AXIS_CONVERSION.md`](./docs/AXIS_CONVERSION.md)** — Locked WPILib → Three.js & Unity coordinate transforms, camera positions, and sign checklist.
- **[`docs/CAD_EXPORT_CHECKLIST.md`](./docs/CAD_EXPORT_CHECKLIST.md)** — Fusion 360 & Onshape export workflow, scale presets, and wheel calibration.
- **[`docs/assets/sample-maxswerve-cad.glb`](./docs/assets/sample-maxswerve-cad.glb)** — Ready-to-import binary glTF 2.0 sample robot CAD (reproducible via `python3 scripts/generate_sample_glb.py`).
