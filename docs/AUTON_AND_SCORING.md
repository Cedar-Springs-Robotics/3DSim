# Multi-Drive Modes, Autonomous Routines & Match Scoring Guide

Welcome to the **FRC MAXSwerve Simulator Multi-Drive, Autonomous & Match Scoring Guide**. Beyond full holonomic swerve practice, the simulator runs **4 selectable FRC drive modes** and **3 speed profiles** on the authoritative 50 Hz **WPILib REV MAXSwerve base**, executes **4 built-in Java autonomous routines**, and tracks live **15-second Autonomous + Teleop FRC match scoring** across **Speaker**, **Amp**, and **Leave Bonus** objectives—synchronized in real time over **NetworkTables 4 (NT4 v4.1)** to both `web_sim/` (Three.js + Rapier3D) and `unity_sim/` (Unity 2022.3 LTS), with full offline fallback parity.

---

## 1. Multi-Drive Modes & Speed Configurations

All four drive configurations execute on the same **4-module REV MAXSwerve drivetrain** (`trackWidth = 0.70 m`, modules `0=FL, 1=FR, 2=BL, 3=BR`). Press **`G`** at any time to cycle drive modes, or open the **Match & Auton (`M`)** panel to choose a mode and speed profile directly.

### 1.1 The 4 Drive Modes

| Drive Mode | NT4 ID | Kinematics & Swerve Base Behavior | Best Use Case |
|------------|--------|-----------------------------------|---------------|
| **Full Swerve — Field-Relative** | `swerve-field` | Full holonomic (`vx`, `vy`, `omega`) anchored to field axes (`+X` toward Red wall, `+Y` left). Modules optimize azimuth continuously. | Primary competition swerve driving & scoring cycles |
| **Full Swerve — Robot-Relative** | `swerve-robot` | Full holonomic (`vx`, `vy`, `omega`) relative to the robot's current front bumper (`+X` nose, `+Y` port side). | Onboard `R` camera POV driving & bumper-aligned intake/amp lineups |
| **Arcade Drive on Swerve Base** | `arcade` | Classic FRC differential arcade (`throttle`, `turn`, `vy = 0`, squared input shaping). **Locks all 4 swerve module steer angles to `0°`** and drives differential left/right wheel speeds (`FL = BL = vL`, `FR = BR = vR`, clamped to `maxSpeed`), integrating `vx = (vL + vR) / 2` and `omega = (vR - vL) / 0.70`. | Comparing West Coast / Kitbot arcade feel against swerve on the exact same chassis |
| **Tank Drive on Swerve Base** | `tank` | Classic FRC independent left/right track control (`leftTrack`, `rightTrack ∈ [-1, 1]` scaled by `maxSpeed`). **Locks all 4 swerve module steer angles to `0°`** and commands `FL`/`BL` independently from `FR`/`BR` (e.g., `leftTrack = +0.8, rightTrack = -0.8` spins cleanly in place). | Veteran tank-drive muscle memory, differential skid-turn drills, and hardware-parity comparisons |

> **Why lock swerve azimuth to `0°` in Arcade & Tank modes?** Real FRC teams occasionally fall back to differential ("tank-on-swerve") mode when an azimuth encoder fails mid-event, or use it to let rookie drivers feel the exact difference between differential turning and holonomic swerve strafing. You can visually verify all four wheels locked parallel at `0°` while left/right wheel speeds spin differentially in both 3D visualizers!

### 1.2 Keyboard & Gamepad Mappings by Drive Mode

The bottom controls legend in `web_sim` updates dynamically whenever you switch drive modes. Both browser **Web Gamepad API** controllers and WPILib **`XboxController(0)`** (`8%` deadband) are supported seamlessly.

| Drive Mode | Keyboard Controls | Xbox / PlayStation Gamepad Controls | NT4 Input Topics Published |
|------------|-------------------|-------------------------------------|----------------------------|
| **Full Swerve — Field-Relative** (`swerve-field`) | `W`/`S` (+X/-X), `A`/`D` (+Y/-Y) or Arrow Keys; `Q`/`E` (Rotate CCW/CW); `Shift` (`35%` Precision) | Left Stick Y/X (Field Translate), Right Stick X (Rotate CCW/CW) | `/sim/input/vx`, `/sim/input/vy`, `/sim/input/omega`, `/sim/input/fieldRelative = true` |
| **Full Swerve — Robot-Relative** (`swerve-robot`) | `W`/`S` (Forward/Back), `A`/`D` (Strafe Left/Right) or Arrow Keys; `Q`/`E` (Rotate CCW/CW); `Shift` (`35%` Precision) | Left Stick Y/X (Robot Translate), Right Stick X (Rotate CCW/CW) | `/sim/input/vx`, `/sim/input/vy`, `/sim/input/omega`, `/sim/input/fieldRelative = false` |
| **Arcade Drive** (`arcade`) | `W`/`S` (Throttle Forward/Reverse); `A`/`D` or `←`/`→` (Turn CCW/CW); `Shift` (`35%` Precision) | Left Stick Y (Throttle), Right Stick X (Turn) | `/sim/input/throttle`, `/sim/input/turn` |
| **Tank Drive** (`tank`) | `W`/`S` (**Left Track** `FL+BL`); `↑`/`↓` or `I`/`K` (**Right Track** `FR+BR`); `Shift` (`35%` Precision) | Left Stick Y (**Left Track**), Right Stick Y (**Right Track**) | `/sim/input/leftTrack`, `/sim/input/rightTrack` |

**Global Mode & Match Hotkeys:**
- **`G`** — Cycle Drive Mode (`swerve-field` → `swerve-robot` → `arcade` → `tank`)
- **`F`** — Quick-toggle Field-Relative ↔ Robot-Relative
- **`M`** — Open / close the **Match & Auton** drawer
- **`Shift`** (hold) — Precision Mode (`35%` speed scale for tight Speaker/Amp/dock alignment)
- **`Z` / `X` / `C` / `Space`** — Intake, Shoot Speaker, Score Amp, Smart Action (details in [Section 3](#3-match-phases-game-piece-handling--scoring-rules))

### 1.3 Speed Profiles

Select a speed profile in the **Match & Auton (`M`)** panel (published via `/sim/control/speedProfile` and mirrored back on `/sim/robot/speedProfile`):

| Profile | NT4 ID | Max Linear Speed | Max Angular Speed | Recommended Use |
|---------|--------|------------------|-------------------|-----------------|
| **Rookie** | `rookie` | `2.5 m/s` | `3.0 rad/s` | First-time drivers, Tank/Arcade calibration, indoor demo stations |
| **Standard** | `standard` | `4.8 m/s` | `5.5 rad/s` | Default competition REV MAXSwerve NEO high-speed baseline |
| **Turbo** | `turbo` | `5.5 m/s` | `6.8 rad/s` | High-gear / Kraken-class peak sprint tuning & rapid cycle practice |

---

## 2. Built-In WPILib Autonomous Routines

All four autonomous routines execute inside **`wpi_robot`** (`AutonEngine.java`) at **50 Hz** using a smooth holonomic pose/waypoint controller that commands real chassis velocities (`vx`, `vy`, `omega`) through `SwerveSim`—producing authentic MAXSwerve azimuth steering, wheel velocities, and odometry over NT4. When `web_sim` or `unity_sim` runs offline without `wpi_robot`, `localMatchEngine.ts` / `DriveAndMatchCore.cs` runs the exact same routine waypoints and scoring logic locally.

### 2.1 Routine Summary & Expected Scores

| Routine Name | NT4 ID | Approx. Duration | Preload Note | Scoring Actions | Expected Total |
|--------------|--------|------------------|--------------|-----------------|----------------|
| **Leave Starting Zone (Mobility)** | `mobility` | `~4 s` | No | Cross Blue Auto Line (`wx ≥ 3.3 m`) | **`2 pts`** (`+2 Leave`) |
| **1-Piece Preload Score & Leave** | `one-piece-score` | `~7 s` | Yes | Shoot Preload into Blue Speaker (`+5`) → Leave (`+2`) | **`7 pts`** (`+5 Auto Speaker`, `+2 Leave`) |
| **2-Piece Center Auto** | `two-piece-center` | `~13 s` | Yes | Shoot Preload (`+5`) → Intake Center Wing Note → Shoot 2nd Note (`+5`) → Leave (`+2`) | **`12 pts`** (`2× Auto Speaker`, `+2 Leave`) |
| **Amp-Side 2-Piece & Mobility** | `amp-side-auto` | `~14 s` | Yes | Score Preload in Blue Amp (`+2`) → Intake North Wing Note → Shoot Blue Speaker (`+5`) → Leave (`+2`) | **`9 pts`** (`+2 Auto Amp`, `+5 Auto Speaker`, `+2 Leave`) |

### 2.2 Step-by-Step Autonomous Trajectories (WPILib Field Coordinates)

1. **`mobility` — Leave Starting Zone (`2 pts`)**
   - **Start Pose:** `(2.00, 4.115, 0°)` (`hasGamePiece = false`).
   - **Path:** Drives smoothly along `+X` across the Blue Auto Line (`wx ≥ 3.3 m`) to `(4.60, 4.115, 0°)`, earning the **`+2` Leave Bonus**.
2. **`one-piece-score` — 1-Piece Preload Score & Leave (`7 pts`)**
   - **Start Pose:** `(1.55, 4.115, 180°)` facing the Blue Speaker with a preloaded orange Note (`hasGamePiece = true`).
   - **Step 1:** Aligns to `(1.35, 4.115, 180°)` and fires the preloaded Note into the Blue Speaker (**`+5 pts`** Auto Speaker).
   - **Step 2:** Turns and drives out across the Auto Line to `(4.60, 4.115, 0°)` (**`+2 pts`** Leave Bonus).
3. **`two-piece-center` — 2-Piece Center Auto (`12 pts`)**
   - **Start Pose:** `(1.55, 4.115, 180°)` with preloaded Note (`hasGamePiece = true`).
   - **Step 1:** Aligns at `(1.35, 4.115, 180°)` and scores preload into the Blue Speaker (**`+5 pts`**).
   - **Step 2:** Drives out to the Center Wing Note at `(3.65, 4.115, 0°)`—crossing `wx ≥ 3.3 m` (**`+2 pts`** Leave Bonus)—and intakes the Note (`hasGamePiece = true`).
   - **Step 3:** Returns to `(1.80, 4.115, 180°)` and fires the 2nd Note into the Blue Speaker (**`+5 pts`**).
   - **Step 4:** Exits to midfield staging at `(4.80, 4.115, 0°)` ready for Teleop (`12 pts` total).
4. **`amp-side-auto` — Amp-Side 2-Piece & Mobility (`9 pts`)**
   - **Start Pose:** `(1.60, 6.20, 90°)` on the Amp side of the Blue Wing with preloaded Note (`hasGamePiece = true`).
   - **Step 1:** Drives to the Blue Amp pocket `(2.40, 7.45, 90°)` and deposits the preload (**`+2 pts`** Auto Amp).
   - **Step 2:** Drives to the North Wing Note `(3.65, 5.90, 0°)`—earning **`+2 pts`** Leave Bonus—and intakes it (`hasGamePiece = true`).
   - **Step 3:** Drives to an angled Speaker shot spot `(2.10, 4.80, 165°)` and shoots into the Blue Speaker (**`+5 pts`** Auto Speaker).
   - **Step 4:** Exits cleanly past the Auto Line to `(4.60, 5.50, 0°)` (`9 pts` total).

### 2.3 How Students Can Add a Custom Java Autonomous Routine in `wpi_robot`

The autonomous architecture in `wpi_robot/src/main/java/frc/robot/AutonEngine.java` is intentionally compact and data-driven so programming students can design, simulate, and unit-test their own competition autos in minutes without needing a physical field:

1. **Open `wpi_robot/src/main/java/frc/robot/AutonEngine.java`** and add a new constant ID plus a `map.put(...)` entry inside `buildRoutines()` using `AutonRoutine`, `AutonStep.driveTo(label, x, y, headingDeg, maxSpeedMps)`, and `AutonStep.action(StepKind, label, durationSeconds)`:
   ```java
   // Inside wpi_robot/src/main/java/frc/robot/AutonEngine.java
   public static final String kRoutineSourceSide = "source-side-auto";

   // Inside buildRoutines():
   map.put(
       kRoutineSourceSide,
       new AutonRoutine(
           kRoutineSourceSide,
           "Source-Side 2-Piece Auto",
           new Pose2d(1.6, 2.2, Rotation2d.fromDegrees(-155.0)),
           true, // preloadNote = true
           List.of(
               AutonStep.driveTo("Align to Blue Speaker", 1.9, 3.2, -160.0, 2.4),
               AutonStep.action(StepKind.SHOOT_SPEAKER, "Shoot Preload Note", 0.45),
               AutonStep.driveTo("Drive to South Wing Note", 3.65, 2.3, 0.0, 2.6),
               AutonStep.action(StepKind.INTAKE, "Intake South Note", 0.45),
               AutonStep.driveTo("Return to Speaker", 1.95, 3.25, -160.0, 2.6),
               AutonStep.action(StepKind.SHOOT_SPEAKER, "Shoot 2nd Note", 0.45),
               AutonStep.driveTo("Exit Auto Zone", 4.8, 2.3, 0.0, 2.8)
           )
       )
   );
   ```
   Because `AutonEngine.selectRoutine(...)` and `startSelected(...)` look up routines directly from `kRoutines`, publishing `/sim/auton/selected = "source-side-auto"` immediately runs your new Java routine at 50 Hz!
2. **Add a JUnit 5 verification test** in `wpi_robot/src/test/java/frc/robot/` that steps `AutonEngine` + `SwerveSim` + `MatchScoringEngine` at `dt = 0.02 s` for `750` ticks (`15.0 s`) and asserts your routine completes cleanly with the expected score (e.g., `assertEquals(12, scoring.getTotalScore())`).
3. **Build & verify your routine locally:**
   ```bash
   cd wpi_robot
   ./gradlew --no-daemon build test
   ```
4. **Run it live in 3D:** Launch `./scripts/start.sh`. Select your new routine by publishing `"source-side-auto"` to `/sim/auton/selected` over NT4—or add a matching entry in `web_sim/src/core/localMatchEngine.ts` and `unity_sim/Assets/Scripts/Core/DriveAndMatchCore.cs` so drivers can pick it directly from the Match & Auton HUD!

---

## 3. Match Phases, Game-Piece Handling & Scoring Rules

### 3.1 Match State Machine (`MatchScoringEngine.java`)

Every match follows the standard FRC phase lifecycle controlled via `/sim/match/command` (and mirrored live on `/sim/match/phase` and `/sim/match/timeRemaining`):

```
STANDBY ──(start-auton)──► AUTON (15.0 s) ────────────────────► FINISHED
   │
   ├──(start-match)──► AUTON (15.0 s) ──► TELEOP (120.0 s) ──► FINISHED
   │
   └──(start-teleop)────────────────────► TELEOP (120.0 s) ──► FINISHED
```

| Command (`/sim/match/command`) | Behavior |
|--------------------------------|----------|
| `start-auton` | Resets score & robot pose to selected routine start, runs **`15.0 s` `AUTON`**, then transitions to `FINISHED` |
| `start-match` | Resets score & robot pose, runs **`15.0 s` `AUTON`**, automatically transitions into **`120.0 s` `TELEOP`**, then `FINISHED` |
| `start-teleop` | Enters **`TELEOP`** directly for manual intake, Speaker, and Amp practice |
| `standby` / `reset` | Stops active routine/timer, resets match score counters, and returns to `STANDBY` |

### 3.2 Scoring Rules & Field Geometry

| Scoring Action | Field Target (WPILib Meters) | Range / Trigger Requirement | `AUTON` Points | `TELEOP` Points |
|----------------|------------------------------|-----------------------------|----------------|-----------------|
| **Leave Bonus** | Blue Auto Line (`wx ≥ 3.30 m`) | Robot crosses `wx ≥ 3.30 m` during `AUTON` (awarded once per match) | **`+2 pts`** | — |
| **Speaker Shot** | Blue Speaker `(0.30, 4.115)` or Red Speaker `(16.16, 4.115)` | `hasGamePiece == true` and distance to Speaker **`≤ 4.20 m`** | **`+5 pts`** | **`+2 pts`** |
| **Amp Deposit** | Blue Amp `(2.40, 8.23)` or Red Amp `(14.06, 8.23)` | `hasGamePiece == true` and distance to Amp **`≤ 2.00 m`** | **`+2 pts`** | **`+1 pt`** |

### 3.3 Game-Piece Controls & Visual Feedback

| Key | HUD Button | Action | Visual & NT4 Behavior |
|-----|------------|--------|-----------------------|
| **`Z`** | **Intake (Z)** | Pick up nearest field Note within **`1.2 m`** | Sends `/sim/scoring/command = "intake"`, sets `hasGamePiece = true`, and displays the bright-orange Note seated in the robot's intake cradle |
| **`X`** | **Shoot Speaker (X)** | Fire carried Note into the Speaker | Sends `/sim/scoring/command = "shoot-speaker"`, animates a **3D parabolic flying orange Note** into the glowing Speaker hood, flashes the goal, and triggers a score toast (`+5 AUTO SPEAKER!` / `+2 TELEOP SPEAKER!`) |
| **`C`** | **Score Amp (C)** | Deposit carried Note into the Amp pocket | Sends `/sim/scoring/command = "score-amp"`, animates the Note into the glowing Amp pocket, and triggers a score toast (`+2 AUTO AMP!` / `+1 TELEOP AMP!`) |
| **`Space`** | *(Smart Action)* | Context-aware one-button intake/score | If empty → **Intake**; if carrying within `2.0 m` of Amp → **Score Amp**; otherwise → **Shoot Speaker** |

---

## 4. Extended NetworkTables 4 (NT4) Contract

All new drive-mode, autonomous, match, and scoring topics live under the lowercase **`/sim/`** root alongside the original 17 telemetry and control topics, streaming at **50 Hz** over official **WPILib NT4 v4.1 WebSocket** (`ws://127.0.0.1:5810/nt/<client>`).

### 4.1 Telemetry Topics (`wpi_robot` → `web_sim` & `unity_sim`, 50 Hz)

| Topic | Type | Values / Units | Description |
|-------|------|----------------|-------------|
| `/sim/robot/driveMode` | `string` | `"swerve-field"` \| `"swerve-robot"` \| `"arcade"` \| `"tank"` | Authoritative active drive mode |
| `/sim/robot/speedProfile` | `string` | `"rookie"` \| `"standard"` \| `"turbo"` | Authoritative active speed profile |
| `/sim/match/phase` | `string` | `"STANDBY"` \| `"AUTON"` \| `"TELEOP"` \| `"FINISHED"` | Current FRC match phase |
| `/sim/match/timeRemaining` | `double` | seconds (`≥ 0.0`) | Countdown timer for active phase (`15.0 s` Auton / `120.0 s` Teleop) |
| `/sim/match/autonSelected` | `string` | `"mobility"` \| `"one-piece-score"` \| `"two-piece-center"` \| `"amp-side-auto"` | Currently selected autonomous routine ID |
| `/sim/match/autonStep` | `string` | human-readable status | Live description of the current autonomous step |
| `/sim/scoring/hasGamePiece` | `boolean` | `true` / `false` | Whether the robot is currently holding an orange Note |
| `/sim/scoring/totalScore` | `double` | integer points | Total match score (`autoScore + teleopScore`) |
| `/sim/scoring/autoScore` | `double` | integer points | Points earned during `AUTON` (Leave + Auto Speaker + Auto Amp) |
| `/sim/scoring/teleopScore` | `double` | integer points | Points earned during `TELEOP` (Teleop Speaker + Teleop Amp) |
| `/sim/scoring/speakerCount` | `double` | integer count | Total Speaker Notes scored in the current match |
| `/sim/scoring/ampCount` | `double` | integer count | Total Amp Notes scored in the current match |
| `/sim/scoring/leaveBonus` | `boolean` | `true` / `false` | Whether the `+2` Auto Leave Bonus has been earned |
| `/sim/scoring/lastEvent` | `string` | e.g. `"+5 AUTO SPEAKER!"` | Most recent scoring or intake event toast message |
| `/sim/scoring/lastEventSeq` | `double` | monotonic counter | Increments on every new scoring event so visualizers trigger 3D shot arcs & toasts exactly once |

### 4.2 Control & Input Topics (`web_sim` / `unity_sim` → `wpi_robot`)

| Topic | Type | Values / Units | Description |
|-------|------|----------------|-------------|
| `/sim/control/driveMode` | `string` | `"swerve-field"` \| `"swerve-robot"` \| `"arcade"` \| `"tank"` | Request drive mode change |
| `/sim/control/speedProfile` | `string` | `"rookie"` \| `"standard"` \| `"turbo"` | Request speed profile change (`2.5` / `4.8` / `5.5 m/s`) |
| `/sim/input/throttle` | `double` | normalized `[-1.0, 1.0]` | Forward/reverse throttle for **`arcade`** mode |
| `/sim/input/turn` | `double` | normalized `[-1.0, 1.0]` | Yaw turn command (CCW+) for **`arcade`** mode |
| `/sim/input/leftTrack` | `double` | normalized `[-1.0, 1.0]` | Independent left-side track command (`FL + BL`) for **`tank`** mode |
| `/sim/input/rightTrack` | `double` | normalized `[-1.0, 1.0]` | Independent right-side track command (`FR + BR`) for **`tank`** mode |
| `/sim/auton/selected` | `string` | routine ID | Select active autonomous routine |
| `/sim/match/command` | `string` | `"start-auton"` \| `"start-match"` \| `"start-teleop"` \| `"standby"` \| `"reset"` | Edge-triggered match lifecycle command |
| `/sim/match/commandSeq` | `double` | monotonic counter | Must strictly increase (`Date.now()`-seeded or `++seq`) to trigger `/sim/match/command` |
| `/sim/scoring/command` | `string` | `"intake"` \| `"shoot-speaker"` \| `"score-amp"` \| `"preload"` | Edge-triggered game-piece action |
| `/sim/scoring/commandSeq` | `double` | monotonic counter | Must strictly increase to trigger `/sim/scoring/command` |

> **Why `commandSeq`?** NetworkTables retains the last published value on every topic. Pairing string commands with a strictly increasing `double` sequence counter guarantees `wpi_robot` triggers each `start-auton`, `intake`, or `shoot-speaker` command **exactly once**—even when you press the same action twice in a row or reconnect a browser tab!

---

## 5. Quick Start in `web_sim/` & `unity_sim/`

### Browser Visualizer (`web_sim/`)
1. Launch both the WPILib 50 Hz backend and browser visualizer:
   ```bash
   ./scripts/start.sh
   ```
   Open **`http://127.0.0.1:5173`** and confirm the **`NT4 LIVE · 50 Hz`** badge in the top bar.
2. Press **`M`** (or click **Match & Auton (M)**) to open the Match & Auton drawer.
3. Try switching Drive Modes (**`G`**) between **Full Swerve**, **Arcade**, and **Tank** (`W`/`S` + `↑`/`↓`), and compare **Rookie (`2.5 m/s`)** vs. **Turbo (`5.5 m/s`)** telemetry.
4. Choose **`2-Piece Center Auto`** and click **`Run Auton (15s)`** (or **`Start Full Match`** to roll straight into Teleop!).
5. In Teleop, drive near any orange field Note, press **`Z`** (or **`Space`**) to intake, align within `4.2 m` of the glowing Blue Speaker and press **`X`** to shoot, or drive within `2.0 m` of the Blue Amp and press **`C`** to deposit.

### Unity 2022.3 LTS Visualizer (`unity_sim/`)
1. Start `wpi_robot` (`./scripts/start.sh` or `cd wpi_robot && ./gradlew runSim`).
2. Open `unity_sim/` in **Unity Hub (2022.3 LTS+)**, open `Assets/Scenes/MainField.unity`, and press **Play**.
3. `MatchAutonController.cs` (auto-wired by `FieldBootstrap.cs`) supports the exact same hotkeys (**`G`**, **`M`**, **`Z`**, **`X`**, **`C`**, **`Space`**), renders procedural 3D Blue/Red Speakers & Amps via `AxisConverter`, shows the carried orange Note mesh on the robot, and displays the live Match Scoreboard + Auton HUD.
4. Verify the pure-C# multi-drive, auton, and scoring engine headlessly via xUnit:
   ```bash
   cd unity_sim && dotnet test
   ```

---

## Related Documentation

- **[`README.md`](../README.md)** — Quick start, architecture, full controls reference, and verified screenshots & demo videos.
- **[`docs/TRAINING_GUIDE.md`](./TRAINING_GUIDE.md)** — 6 progressive FRC swerve driver training drills, medal targets, and a 30-minute team practice plan.
- **[`docs/AXIS_CONVERSION.md`](./AXIS_CONVERSION.md)** — Locked WPILib → Three.js & Unity coordinate transforms and camera station placements.
- **[`docs/CAD_EXPORT_CHECKLIST.md`](./CAD_EXPORT_CHECKLIST.md)** — Export your team's Fusion 360 or Onshape robot `.glb` CAD into the simulator.
