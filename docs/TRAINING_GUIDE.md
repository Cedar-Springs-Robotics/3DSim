# FRC Swerve Driver Training Guide

Welcome to the **FRC MAXSwerve Simulator Driver Training Curriculum**. Whether you are a brand-new rookie learning field-relative swerve for the first time or a veteran drive team sharpening cycle speed before district events, these **6 progressive built-in drills** let you build real competition muscle memory from a laptop or gamepad—no physical robot or practice field required.

Every drill runs on the exact same **50 Hz WPILib MAXSwerve kinematics** (or local fallback) in both **`web_sim/`** (browser Three.js + Rapier3D) and **`unity_sim/`** (Unity 2022.3 LTS), with live stopwatches, automated penalty detection, medal targets (**Gold / Silver / Bronze**), and saved **Personal Best (PB)** times.

---

## 1. Quick Controls & Training Hotkeys

### Training Controls (`web_sim` & `unity_sim`)

| Key / Input | Action |
|-------------|--------|
| `T` (or **Training Drills** HUD button) | Open / close the **Training Drills** drawer (`web_sim`) or cycle / open drills (`unity_sim`) |
| `Enter` | **Restart** the active drill immediately from its starting pose (zero friction for rapid reps) |
| `Esc` | **Exit** the active drill and return to **Free Practice** |
| Hold `Shift` | **Precision Mode** (`35%` speed scale: `1.68 m/s` max linear, `1.925 rad/s` max rotation on Standard `4.8`/`5.5` profile) — essential for docking! |

### Driving & Camera Controls

| Input | Keyboard (Laptop) | Xbox / PlayStation Controller |
|-------|-------------------|-------------------------------|
| **Translate Forward / Back** | `W` / `S` or `↑` / `↓` | Left Stick Up / Down |
| **Strafe Left / Right** | `A` / `D` or `←` / `→` | Left Stick Left / Right |
| **Rotate CCW / CW** | `Q` / `E` | Right Stick Left / Right |
| **Precision Slow-Mode** | Hold `Shift` (`35%` speed) | Gently feather sticks past `8%` deadband (or hold `Shift`) |
| **Field-Relative Toggle** | `F` | `F` (keyboard) or HUD toggle |
| **Visual / Physics Mode** | `P` | `P` (keyboard) or HUD toggle |
| **Alliance Station POVs** | `1–3` (Red 1–3), `4–6` (Blue 1–3) | Keyboard `1–6` or HUD camera bar |
| **Robot-Mounted POV** | `R` | Keyboard `R` (lifesaver behind field trusses!) |
| **Overhead Free Orbit** | `0` (drag to orbit, scroll to zoom) | Keyboard `0` |
| **Reset Robot Pose** | `Backspace` | Keyboard `Backspace` |

> **Coach's Tip on Hardware:** Laptop keyboards are great for learning field-relative geometry, spatial awareness, and blind-side POV drills, while an **Xbox or PlayStation USB/Bluetooth controller** (automatically supported via the browser's Web Gamepad API and WPILib) is strongly recommended when chasing Gold medals because analog sticks let you feather speed and blend smooth diagonals.

---

## 2. Drill Overview & Medal Targets

| # | Drill (`id`) | Difficulty | Skill Focus | Recommended POV | Auto Mode | Gold | Silver | Bronze | Penalty Rules |
|---|--------------|------------|-------------|-----------------|-----------|------|--------|--------|---------------|
| 1 | **Figure-8 Swerve Slalom** (`figure8`) | `Beginner` | Swerve Cornering & Flow | `5` (Blue Station 2) | Visual / Current | `≤ 18 s` | `≤ 26 s` | `≤ 40 s` | `+2.0 s` per pylon hit (`1.2 s` cooldown) |
| 2 | **Precision Bumper Docking** (`box-dock`) | `Beginner` | Alignment & Precision Mode | `5` (Blue Station 2) | Visual / Current | `≤ 20 s` | `≤ 30 s` | `≤ 45 s` | None (must hold steady `0.75 s` within `0.35 m`, `±14°`, `< 0.35 m/s`) |
| 3 | **Field-Relative Orbit & Pirouette** (`field-rel-spin`) | `Intermediate` | Field-Relative Mastery | `5` (Blue Station 2) | **Field-Relative (auto)** | `≤ 16 s` | `≤ 24 s` | `≤ 36 s` | `+2.0 s` per pylon hit (`1.2 s` cooldown); requires `≥ 360°` total spin |
| 4 | **Game-Piece Delivery Cycle** (`cycle-rush`) | `Intermediate` | Match Cycling & Physics | `5` (Blue Station 2) | **Physics-Interaction (auto)** | `≤ 25 s` | `≤ 38 s` | `≤ 55 s` | None (all 3 × `5 kg` Notes must enter Blue Scoring Zone) |
| 5 | **Defense Evasion Gauntlet** (`defense-gauntlet`) | `Advanced` | Match Awareness & Evasion | `5` (Blue Station 2) | **Physics-Interaction (auto)** | `≤ 22 s` | `≤ 32 s` | `≤ 48 s` | `+3.0 s` foul per defender or cone hit (`1.5 s` cooldown) |
| 6 | **Far-Side Driver Station Challenge** (`blind-pov`) | `Advanced` | Real Competition POV | `1` (Red Station 1, auto) / `R` | Visual / Current | `≤ 24 s` | `≤ 35 s` | `≤ 50 s` | `+2.0 s` per cone hit (`1.2 s` cooldown); final dock hold `0.60 s` |

> **Final Score Formula:** `Total Time = Elapsed Time + Penalties`. Completing a drill cleanly without hitting obstacles is almost always faster than clipping a pylon or taking a `+3.0 s` foul!

---

## 3. Step-by-Step Drill Breakdown & Coaching Cues

### Drill 1: Figure-8 Swerve Slalom (`figure8`)
- **Difficulty:** Beginner · **Skill Focus:** Smooth swerve cornering, cutting lines, and carrying speed through turns.
- **Setup:** Starts at `(2.5, 4.115, 0°)` in **Blue Station 2 (`5`)**. Two central traffic pylons sit at `(5.5, 4.115)` and `(11.0, 4.115)` surrounded by **8 sequential glowing checkpoint gates** arranged in a full-field Figure-8.
- **How to Drive It:**
  1. Look **one gate ahead**, not at your robot's bumpers. The active gate glows brightest while the next gate previews your exit angle.
  2. **On a laptop keyboard:** Tap diagonals (`W+A`, `W+D`, `S+A`, `S+D`) to curve cleanly around the two pylons instead of stopping to make 90° square turns. Keep heading steady (`0°`) on your first few runs so your brain locks in translation before adding `Q/E` rotation.
  3. **On a controller:** Keep your left thumb moving in a continuous circle along the outer rim of the stick—avoid snapping back to center between gates.
- **Common Mistake:** Clipping the inside corner of a pylon (`+2.0 s` penalty) when crossing midfield. Give the cones a half-bumper margin (`~0.5 m`); clean lines easily beat `18 s` Gold.

---

### Drill 2: Precision Bumper Docking (`box-dock`)
- **Difficulty:** Beginner · **Skill Focus:** Micro-adjustments, heading control, and using Precision Mode (`Shift`) like a real scoring/feeder alignment.
- **Setup:** Starts at `(2.0, 4.115, 0°)` in **Blue Station 2 (`5`)**. Four sequential glowing floor docking pads with directional heading chevrons appear around the field:
  1. **North Station:** `(4.6, 5.8, 90°)`
  2. **Midfield Center:** `(8.23, 4.115, 0°)`
  3. **South Station:** `(11.8, 2.4, -90°)`
  4. **Blue Feeder Wall:** `(1.4, 4.115, 180°)`
- **Lock-In Criteria:** Center within **`0.35 m`** of the pad, robot nose aligned within **`±14°`** of the directional chevron, linear speed **`< 0.35 m/s`**, and **hold steady for `0.75 s`**. Watch the 3D radial ring on the pad and the HUD progress bar fill up to `100%`.
- **How to Drive It:**
  1. **Sprint between pads at 100% speed**, rotating (`Q`/`E` or Right Stick) *while* translating so you arrive already pointing near the chevron angle.
  2. About `1.0 m` out from the pad, **hold `Shift`** (or feather to `< 30%` stick deflection) to drop into `35%` Precision Mode.
  3. As soon as the radial ring starts filling, **release all drive inputs** so speed drops below `0.35 m/s` and the `0.75 s` lock completes without jittering out of tolerance.
- **Common Mistake:** Rotating only *after* arriving on the pad (wastes `2–3 s` per dock) or feather-tapping keys during the `0.75 s` hold and resetting the timer.

---

### Drill 3: Field-Relative Orbit & Pirouette (`field-rel-spin`)
- **Difficulty:** Intermediate · **Skill Focus:** Decoupling translation from robot heading — the superpower of field-relative swerve!
- **Setup:** Starts at `(5.43, 4.115, 0°)` in **Blue Station 2 (`5`)** with **Field-Relative automatically enabled (`fieldRelative = true`)**. A central midfield pylon sits at `(8.23, 4.115)` ringed by **6 orbital checkpoint gates** on a `2.8 m` radius.
- **Objective:** Pass all 6 orbital gates **AND** accumulate at least **`360°` of cumulative yaw rotation** while driving (tracked live in the HUD: `Spin: 185° / 360°`). Hitting the central pylon adds `+2.0 s`.
- **How to Drive It:**
  1. Trust field-relative steering: pressing `W` (or Left Stick Up) *always* drives toward the Red wall, regardless of which way your robot's front bumper is currently spinning!
  2. **On a laptop keyboard:** Hold `Q` (or `E`) continuously while driving the `W → D → S → A` diamond around the midfield pylon. Ignore the robot's nose and steer strictly relative to the field carpet.
  3. **On a controller:** Trace a smooth circle with your Left Stick while holding a steady `40–60%` Right Stick input. You will clear `360°` of spin before gate 4 and finish cleanly under `16 s`.
- **Common Mistake:** Panic-steering relative to the robot's front bumper mid-spin and diving straight into the midfield pylon. Keep your eyes locked on the glowing gate ring, not the robot's nose!

---

### Drill 4: Game-Piece Delivery Cycle (`cycle-rush`)
- **Difficulty:** Intermediate · **Skill Focus:** Real match scoring cycles, momentum transfer, and bumper control under **Rapier3D physics**.
- **Setup:** Starts at `(2.0, 4.115, 0°)` in **Blue Station 2 (`5`)** with **Physics-Interaction Mode automatically enabled**. Three highlighted `5 kg` orange Notes spawn at `(4.2, 4.115)`, `(6.0, 2.3)`, and `(6.0, 5.9)`. A glowing emerald **Blue Scoring Zone** (`wx ∈ [0.25, 2.35]`, `wy ∈ [2.3, 5.93]`) lights up on the Blue alliance end.
- **Objective:** Push/herd all **3 Notes** inside the glowing Blue Scoring Zone (`Scored 1/3 → 3/3`).
- **How to Drive It:**
  1. **Approach behind the Note** (on the Red side of the piece) so you push it straight back toward the Blue Scoring Zone rather than knocking it deeper downfield.
  2. **Square your bumper to the piece:** Hitting a circular Note dead-center sends it rolling straight; clipping it off-center deflects it sideways into the wall.
  3. **Control impact speed:** Tap `Shift` right before contact to "catch" and push the Note smoothly, or give a firm squared-up bump and let momentum carry it across the scoring line while you immediately turn for the next Note.
  4. **Route order tip:** Grab the closest center Note `(4.2, 4.115)` first—approach slightly from the side, hook behind it, push it home—then sweep the `(6.0, 2.3)` and `(6.0, 5.9)` wing Notes in one continuous loop.
- **Common Mistake:** Charging straight forward (`+X`) into the first Note from the starting line and punting it away from the Blue Scoring Zone toward midfield. Always loop around the far side first!

---

### Drill 5: Defense Evasion Gauntlet (`defense-gauntlet`)
- **Difficulty:** Advanced · **Skill Focus:** Reading moving defenders, timing midfield gaps, and avoiding costly FRC contact fouls.
- **Setup:** Starts at `(1.6, 4.115, 0°)` in **Blue Station 2 (`5`)** with **Physics-Interaction Mode automatically enabled**. Features **4 static obstacle cones** plus **2 animated Red-bumper patrolling Defender robots** sweeping opposite phases across midfield lanes (`wx = 6.4` and `wx = 10.6`, oscillating `wy ∈ [1.8, 6.4]`) with solid kinematic colliders.
- **Objective:** Thread **6 sequential gates** from the Blue Wing → Red Wing → back to the Blue Wing. Touching a defender or cone incurs a harsh **`+3.0 s` foul penalty** (`1.5 s` cooldown + red HUD flash).
- **How to Drive It:**
  1. **Aim where the defender *was*, not where it's going.** As a patrolling defender slides past the centerline, cut sharply behind its tail bumper—by the time you cross its lane, the gap is wide open.
  2. **Use swerve strafe fakes:** Approach at a diagonal and strafe laterally (`A`/`D` or Left Stick X) through the opening instead of braking to a dead stop.
  3. **Respect the return trip:** Gate 4→6 brings you back across *both* defender lanes in reverse. Glance at both defenders before committing out of the Red Wing.
- **Common Mistake:** Racing a defender to the gap and getting bumped (`+3.0 s` foul + physics knockback). A `0.4 s` hesitation to slip behind a defender is **7× faster** than absorbing a single `+3.0 s` foul!

---

### Drill 6: Far-Side Driver Station Challenge (`blind-pov`)
- **Difficulty:** Advanced · **Skill Focus:** Competition-authentic far-end depth perception, mirrored controls awareness, and switching to Robot-Mounted POV (`R`) when trusses obstruct your sightline.
- **Setup:** Starts at `(2.2, 1.8, 0°)` on the Blue end, while the camera **auto-switches to Red Station 1 (`1`)** (`16.46 m` away at the opposite end of the field!). Features **4 midfield obstacle cones**, **4 far-end checkpoints**, and **1 final precision dock** at `(13.8, 6.4, 0°)` (`0.38 m` tolerance, `±15°` heading, `0.60 s` hold). Cone contact = `+2.0 s`.
- **How to Drive It:**
  1. **Re-anchor your mental axes immediately:** From Red Station 1 looking toward Blue (`-X`), pressing `W` (`+X` in WPILib field-relative) drives **toward you**, while `S` drives away, and `A`/`D` appear mirrored relative to Blue Station! Do a quick `0.2 s` test tap on your first run to verify directions.
  2. **Use `R` (Robot-Mounted POV) strategically:** Whenever the robot passes behind the midfield stage trusses or when lining up the final precision dock, press `R` for a crisp onboard camera view, then press `1` to return to Red Station 1 if you want the full-field perspective.
  3. **Slow down early for the final dock:** Depth perception from the driver wall is deceptive—hold `Shift` as you enter the Red wing so you nail `(13.8, 6.4, 0°)` on the first attempt.
- **Common Mistake:** Panicking when left/right feel inverted from the opposite alliance wall. Stay calm, anchor `W = toward Red wall`, and practice toggling `1 ↔ R` cleanly without letting go of the sticks.

---

## 4. Suggested 30-Minute Team Driver Practice Progression

Use this structured 30-minute session block for solo home practice or rotating drivers at team meetings. Press **`Enter`** after every run to immediately restart and chase your Personal Best!

| Block | Time | Drill | Target Goal | Coach Focus |
|-------|------|-------|-------------|-------------|
| **1. Warm-Up** | `0:00 – 5:00` | **Figure-8 Swerve Slalom** (`figure8`) | 3 clean runs (`0` penalties), beat **Bronze (`≤ 40 s`)** → **Silver (`≤ 26 s`)** | Smooth continuous curves, eyes one gate ahead |
| **2. Precision Control** | `5:00 – 10:00` | **Precision Bumper Docking** (`box-dock`) | Complete 2–3 full runs, beat **Silver (`≤ 30 s`)** | Rotate *during* transit; hold `Shift` in the final `1.0 m` |
| **3. Field-Relative Mastery** | `10:00 – 15:00` | **Field-Relative Orbit & Pirouette** (`field-rel-spin`) | Hit `≥ 360°` spin before Gate 5, beat **Silver (`≤ 24 s`)** | Zero hesitation while spinning; don't stare at robot nose |
| **4. Match Cycling** | `15:00 – 20:00` | **Game-Piece Delivery Cycle** (`cycle-rush`) | Score `3/3` Notes cleanly, beat **Silver (`≤ 38 s`)** | Approach behind pieces; square bumpers before pushing |
| **5. Defense Pressure** | `20:00 – 25:00` | **Defense Evasion Gauntlet** (`defense-gauntlet`) | Finish with `0` fouls (`+0.0 s`), beat **Silver (`≤ 32 s`)** | Cut behind patrolling defenders; never race a closing gap |
| **6. Competition POV & PB Push** | `25:00 – 30:00` | **Far-Side Driver Station** (`blind-pov`) + Favorite Drill | Complete `blind-pov` + attempt 1 **Gold** medal PB | Practice `1 ↔ R` camera swaps & record team leaderboard times |

### Rookie → Veteran Driver Certification Tiers

- **Tier 1 — Rookie Cleared (Practice Robot Ready):** Earn **Bronze** or better on Drills 1–4 with `0` penalties on `figure8`.
- **Tier 2 — Match Driver (Competition Qualified):** Earn **Silver** or better on **all 6 drills**, including a zero-foul run on `defense-gauntlet`.
- **Tier 3 — Varsity / Playoff Ace:** Earn **Gold** on at least **4 of 6 drills** (and **Silver+** on the remaining 2) using a competition Xbox/PS controller from Alliance Station POVs (`1–6`).

---

## 5. Running Training Drills in `web_sim/` (Browser)

1. **Launch the full simulator** (WPILib 50 Hz NT4 backend + Three.js/Rapier3D browser visualizer):
   ```bash
   ./scripts/start.sh
   ```
   Open **`http://127.0.0.1:5173`** in Chrome, Edge, Firefox, or Safari. *(Note: `web_sim` also runs standalone with its local swerve physics fallback if `wpi_robot` is offline.)*
2. **Open the Training Drawer:** Press **`T`** or click **Training Drills (T)** in the top bar.
3. **Select a drill:** Each card displays its difficulty badge, skill focus, and your saved **Personal Best** time & medal (persisted automatically in browser `localStorage`). Click **Start Drill**.
4. **Watch the Active Drill HUD Pill (top-center):**
   - Displays the drill title, live stopwatch (`00.00s`), penalty chip (`+0.0s`), live objective counter (`Gate 3/8`, `Dock 1/4`, `Scored 2/3`), live **Spin Meter** (`field-rel-spin`) or **Dock Hold Bar** (`box-dock`, `blind-pov`), and a dynamic coaching tip.
   - The simulator automatically resets your robot pose to the drill start, selects the recommended camera POV, and activates **Field-Relative** (`field-rel-spin`) or **Physics-Interaction Mode** (`cycle-rush`, `defense-gauntlet`) as needed.
5. **Finish & Iterate:** When you finish a drill, the **Completion Card** displays your Final Time, Penalties, Medal (`GOLD` / `SILVER` / `BRONZE` / `COMPLETE`), and a `NEW PERSONAL BEST!` badge when you beat your record. Press **`Enter`** for an instant retry, click **Next Drill** to advance, or press **`Esc`** to return to Free Practice.

---

## 6. Running Training Drills in `unity_sim/` (Unity 2022.3 LTS)

`unity_sim/` implements the exact same 6 drills, WPILib field coordinates, tolerances, defender patrol curves, and medal thresholds via a pure-C# core (`Assets/Scripts/Core/TrainingScenarioCore.cs`) and Unity scene controller (`Assets/Scripts/TrainingScenarioController.cs`, auto-wired by `FieldBootstrap.cs`).

1. **Start the WPILib backend first:**
   ```bash
   ./scripts/start.sh
   # or backend-only:
   cd wpi_robot && ./gradlew runSim
   ```
2. **Open the Unity project:** Open `unity_sim/` in **Unity Hub (Unity 2022.3 LTS or later)**, load **`Assets/Scenes/MainField.unity`**, and press **Play**.
3. **Use the exact same training hotkeys:**
   - Press **`T`** to open / cycle through the 6 training drills (procedural 3D gates, docking pads, traffic cones, glowing scoring zone, and patrolling Red-bumper defenders spawn automatically in Unity coordinates via `AxisConverter`).
   - Press **`Enter`** to restart the active drill (resets pose over NT4, clears stopwatch & penalties).
   - Press **`Esc`** to exit back to Free Practice.
   - An on-screen status overlay shows the active drill name, stopwatch, penalties, progress, and medal results in real time.
4. **Verify training logic headlessly (no Unity Editor required):**
   ```bash
   cd unity_sim && dotnet test
   ```
   Runs the full xUnit suite—including `Tests/TrainingScenarioTests.cs` covering all 6 drills, hit cooldowns, docking hold timers, spin tracking, cycle scoring, defender oscillation, medals, and personal bests.

---

## Related Documentation

- **[`README.md`](../README.md)** — Quick start, architecture, full controls reference, and verified media demos.
- **[`docs/AXIS_CONVERSION.md`](./AXIS_CONVERSION.md)** — Locked WPILib → Three.js & Unity coordinate transforms and camera station placements.
- **[`docs/CAD_EXPORT_CHECKLIST.md`](./CAD_EXPORT_CHECKLIST.md)** — Import your team's real Fusion 360 or Onshape robot `.glb` CAD so you can run all 6 training drills with your exact robot dimensions!
