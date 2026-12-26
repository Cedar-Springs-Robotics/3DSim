# Connecting Your Own Robot Code to the 3D Simulator

This guide explains everything you need to connect your own **WPILib Java**, **Python (RobotPy)**, **C++**, or custom robot code to the **FRC MAXSwerve 3D Simulator** — and answers the most common setup questions up front.

---

## Quick Answers First

### 1. Do I need to upload a 3D model (`.glb` / `.gltf`)?
**No!** A 3D CAD model is **100% optional**.
- Out of the box, the simulator renders the built-in **REV MAXSwerve 9721 robot** complete with bumpers, chassis, battery/electronics, and **4 independently steering & spinning swerve wheels**.
- Physics collisions, driving, autonomous routines, training drills, and scoring work identically with the default robot.
- If you *want* your team's real robot look, drag-and-drop any `.glb`/`.gltf` onto the 3D field (or load it under **Config (`B`) → CAD Model**). See [`docs/CAD_EXPORT_CHECKLIST.md`](./CAD_EXPORT_CHECKLIST.md) or hand [`docs/AGENT_CAD_GENERATOR.md`](./AGENT_CAD_GENERATOR.md) to an AI agent to generate a drop-in `.glb` for you.

### 2. What actually needs to happen to connect my code?
Your robot code and the 3D simulator talk over **WPILib NetworkTables 4 (NT4 WebSockets)** on port **`5810`**:

```
┌─────────────────────────────────────────────────────────────┐
│  Your Robot Code (WPILib Java / RobotPy / C++ / Custom)     │
│  Runs built-in NT4 Server on ws://127.0.0.1:5810            │
│                                                             │
│  Publishes at 50 Hz:  /sim/robot/x, y, heading              │
│                       /sim/modules/0..3/angle, speed (opt)  │
│  Subscribes (opt):    /sim/input/* & /sim/control/*         │
└──────────────────────────────┬──────────────────────────────┘
                               │ NT4 v4.1 WebSocket (:5810)
┌──────────────────────────────▼──────────────────────────────┐
│  3D Simulator (web_sim in Chrome/Edge/Firefox OR unity_sim) │
│  Switch top-left mode to "NT4" → Connect                    │
└─────────────────────────────────────────────────────────────┘
```

- **Works with the GitHub Pages cloud simulator too!** Because browsers treat `127.0.0.1` / `localhost` as a secure local context, you can run your WPILib robot code locally on your laptop (`./gradlew simulateJava`) and connect directly from `https://cedar-springs-robotics.github.io/3DSim/` using `ws://127.0.0.1:5810/nt/frc-web-sim`.
- **Connecting to a real RoboRIO or another machine on LAN:** If your NT4 server is *not* on `127.0.0.1` (for example `ws://10.97.21.2:5810/nt/frc-web-sim`), run `web_sim` locally (`cd web_sim && npm run dev` → `http://127.0.0.1:5173`) so the browser doesn't block unencrypted `ws://` from an `https://` page.

---

## Step-by-Step: Connect in 5 Minutes

### Step 1 — Choose Your Integration Level

You don't have to implement all 52 topics on day one:

| Level | Topics You Publish | What You Get in 3D |
|-------|--------------------|--------------------|
| **Level 1 — Pose Only** *(fastest)* | **3 topics:** `/sim/robot/x`, `/sim/robot/y`, `/sim/robot/heading` | Your robot drives around the 3D field live using your code's odometry/pose estimator, works in all 6 alliance POVs + Robot FPV, and collides with walls/Notes in Physics mode. |
| **Level 2 — Pose + Swerve Wheels** *(recommended)* | **+8 topics:** `/sim/modules/0..3/angle` and `/sim/modules/0..3/speed` | All 4 swerve modules visually steer and spin in real time, and the HUD Swerve Compass updates live. |
| **Level 3 — Full Bi-Directional** *(optional)* | Subscribe to `/sim/input/*`, `/sim/control/*`, `/sim/auton/selected`, `/sim/match/command`, `/sim/scoring/command` | Drive your robot code using the simulator's keyboard, gamepad, or mobile touch pad (no NI Driver Station or Sim GUI joystick setup required!), plus reset & match controls. |

---

### Step 2 — Check Coordinate System & Units

The simulator uses the standard **WPILib Blue-Alliance Origin** right-handed field frame:

| Quantity | Meaning | Units / Convention |
|----------|---------|--------------------|
| **Field Origin `(0, 0)`** | Blue Alliance Right corner (looking from Blue toward Red) | meters |
| **`+X` (`/sim/robot/x`)** | Downfield from Blue Wall (`0.0 m`) toward Red Wall (`16.46 m`) | meters `[0.0, 16.46]` |
| **`+Y` (`/sim/robot/y`)** | Left across field from Right Wall (`0.0 m`) toward Blue Amp (`8.23 m`) | meters `[0.0, 8.23]` |
| **Heading (`/sim/robot/heading`)** | Counter-clockwise positive (`0°` = facing `+X` toward Red, `+90°` = facing `+Y` Left) | **degrees** (note: `Pose2d.getRotation().getDegrees()`) |
| **Module Order (`0..3`)** | `0` = Front-Left (`+x, +y`), `1` = Front-Right (`+x, -y`), `2` = Back-Left (`-x, +y`), `3` = Back-Right (`-x, -y`) | `angle` in **degrees CCW+**, `speed` in **m/s** |
| **Update Rate** | Publish once every robot loop (`20 ms` / `50 Hz`) | `robotPeriodic()` / `simulationPeriodic()` |

> **Important:** Make sure you publish **IEEE-754 `double`** values (not `float` or `int`), and guard against `NaN`/`Infinity`.

---

### Step 3 — Drop the Bridge Into Your Robot Code

#### Option A: WPILib Java (Drop-in for Any Command-Based or TimedRobot Project)

Create `src/main/java/frc/robot/SimBridge.java` in your robot project:

```java
package frc.robot;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import edu.wpi.first.networktables.BooleanPublisher;
import edu.wpi.first.networktables.BooleanSubscriber;
import edu.wpi.first.networktables.DoublePublisher;
import edu.wpi.first.networktables.DoubleSubscriber;
import edu.wpi.first.networktables.NetworkTable;
import edu.wpi.first.networktables.NetworkTableInstance;
import edu.wpi.first.wpilibj.Timer;

/**
 * Minimal drop-in bridge connecting any WPILib Java robot project to the
 * FRC MAXSwerve 3D Simulator over NetworkTables 4 (port 5810).
 */
public class SimBridge {
    private final DoublePublisher xPub;
    private final DoublePublisher yPub;
    private final DoublePublisher headingPub;
    private final DoublePublisher vxPub;
    private final DoublePublisher vyPub;
    private final DoublePublisher omegaPub;
    private final BooleanPublisher fieldRelPub;
    private final DoublePublisher heartbeatPub;

    private final DoublePublisher[] modAnglePub = new DoublePublisher[4];
    private final DoublePublisher[] modSpeedPub = new DoublePublisher[4];

    // Optional: read drive commands directly from the browser simulator
    private final DoubleSubscriber inputVxSub;
    private final DoubleSubscriber inputVySub;
    private final DoubleSubscriber inputOmegaSub;
    private final BooleanSubscriber inputFieldRelSub;
    private final DoubleSubscriber resetCounterSub;
    private final DoubleSubscriber resetXSub;
    private final DoubleSubscriber resetYSub;
    private final DoubleSubscriber resetHeadingSub;

    private double lastResetCounter = 0.0;

    public SimBridge() {
        NetworkTable sim = NetworkTableInstance.getDefault().getTable("sim");

        xPub = sim.getDoubleTopic("robot/x").publish();
        yPub = sim.getDoubleTopic("robot/y").publish();
        headingPub = sim.getDoubleTopic("robot/heading").publish();
        vxPub = sim.getDoubleTopic("robot/vx").publish();
        vyPub = sim.getDoubleTopic("robot/vy").publish();
        omegaPub = sim.getDoubleTopic("robot/omega").publish();
        fieldRelPub = sim.getBooleanTopic("robot/fieldRelative").publish();
        heartbeatPub = sim.getDoubleTopic("robot/heartbeat").publish();

        // Module index order: 0=FL, 1=FR, 2=BL, 3=BR
        for (int i = 0; i < 4; i++) {
            modAnglePub[i] = sim.getDoubleTopic("modules/" + i + "/angle").publish();
            modSpeedPub[i] = sim.getDoubleTopic("modules/" + i + "/speed").publish();
        }

        inputVxSub = sim.getDoubleTopic("input/vx").subscribe(0.0);
        inputVySub = sim.getDoubleTopic("input/vy").subscribe(0.0);
        inputOmegaSub = sim.getDoubleTopic("input/omega").subscribe(0.0);
        inputFieldRelSub = sim.getBooleanTopic("input/fieldRelative").subscribe(false);
        resetCounterSub = sim.getDoubleTopic("control/reset").subscribe(0.0);
        resetXSub = sim.getDoubleTopic("control/resetX").subscribe(2.0);
        resetYSub = sim.getDoubleTopic("control/resetY").subscribe(4.115);
        resetHeadingSub = sim.getDoubleTopic("control/resetHeading").subscribe(0.0);
    }

    /** Call every 20 ms from robotPeriodic() or simulationPeriodic(). */
    public void publish(
        Pose2d pose,
        double vxMps,
        double vyMps,
        double omegaDegPerSec,
        boolean fieldRelative,
        SwerveModuleState[] states // pass null if non-swerve (Tank/Arcade)
    ) {
        xPub.set(pose.getX());
        yPub.set(pose.getY());
        headingPub.set(pose.getRotation().getDegrees());
        vxPub.set(vxMps);
        vyPub.set(vyMps);
        omegaPub.set(omegaDegPerSec);
        fieldRelPub.set(fieldRelative);
        heartbeatPub.set(Timer.getFPGATimestamp());

        if (states != null) {
            for (int i = 0; i < Math.min(4, states.length); i++) {
                modAnglePub[i].set(states[i].angle.getDegrees());
                modSpeedPub[i].set(states[i].speedMetersPerSecond);
            }
        }
    }

    /** Optional: read browser keyboard/gamepad drive inputs (m/s, m/s, rad/s). */
    public double getSimVxMps() { return inputVxSub.get(); }
    public double getSimVyMps() { return inputVySub.get(); }
    public double getSimOmegaRadPerSec() { return inputOmegaSub.get(); }
    public boolean getSimFieldRelative() { return inputFieldRelSub.get(); }

    /** Returns a new Pose2d when the user clicks "Reset Field" in the browser, else null. */
    public Pose2d pollResetRequest() {
        double counter = resetCounterSub.get();
        if (counter != lastResetCounter) {
            lastResetCounter = counter;
            return new Pose2d(
                resetXSub.get(),
                resetYSub.get(),
                edu.wpi.first.math.geometry.Rotation2d.fromDegrees(resetHeadingSub.get())
            );
        }
        return null;
    }
}
```

Then in `Robot.java` (inside `robotPeriodic()`):

```java
// 1. Publish your drivetrain's current pose + swerve states at 50 Hz
simBridge.publish(
    drivetrain.getPose(),
    chassisSpeeds.vxMetersPerSecond,
    chassisSpeeds.vyMetersPerSecond,
    Math.toDegrees(chassisSpeeds.omegaRadiansPerSecond),
    isFieldRelative,
    drivetrain.getModuleStates() // [FL, FR, BL, BR]
);

// 2. (Optional) Handle "Reset Field" clicked in the 3D simulator
Pose2d resetPose = simBridge.pollResetRequest();
if (resetPose != null) {
    drivetrain.resetOdometry(resetPose);
}
```

> **Tip for WPILib Physics Simulation:** When running `./gradlew simulateJava`, make sure your drivetrain updates its simulated pose in `simulationPeriodic()` (e.g., integrating `ChassisSpeeds` or feeding simulated motor encoders into `SwerveDriveOdometry` / `SwerveDrivePoseEstimator`). See [`wpi_robot/src/main/java/frc/robot/SwerveSim.java`](../wpi_robot/src/main/java/frc/robot/SwerveSim.java) for a complete, ready-to-reference example.

---

#### Option B: Python (RobotPy / `pyntcore`)

```python
import time
import ntcore


class SimBridge:
    def __init__(self) -> None:
        inst = ntcore.NetworkTableInstance.getDefault()
        # In RobotPy sim this server is already running on :5810.
        # For a standalone Python script, uncomment the next line:
        # inst.startServer("", "127.0.0.1", 1735, 5810)
        sim = inst.getTable("sim")

        self.x_pub = sim.getDoubleTopic("robot/x").publish()
        self.y_pub = sim.getDoubleTopic("robot/y").publish()
        self.heading_pub = sim.getDoubleTopic("robot/heading").publish()
        self.vx_pub = sim.getDoubleTopic("robot/vx").publish()
        self.vy_pub = sim.getDoubleTopic("robot/vy").publish()
        self.omega_pub = sim.getDoubleTopic("robot/omega").publish()
        self.field_rel_pub = sim.getBooleanTopic("robot/fieldRelative").publish()
        self.heartbeat_pub = sim.getDoubleTopic("robot/heartbeat").publish()

        self.mod_angle_pub = [sim.getDoubleTopic(f"modules/{i}/angle").publish() for i in range(4)]
        self.mod_speed_pub = [sim.getDoubleTopic(f"modules/{i}/speed").publish() for i in range(4)]

        # Optional browser drive inputs
        self.in_vx = sim.getDoubleTopic("input/vx").subscribe(0.0)
        self.in_vy = sim.getDoubleTopic("input/vy").subscribe(0.0)
        self.in_omega = sim.getDoubleTopic("input/omega").subscribe(0.0)
        self.in_field_rel = sim.getBooleanTopic("input/fieldRelative").subscribe(False)

    def publish(self, x: float, y: float, heading_deg: float, vx: float = 0.0, vy: float = 0.0,
                omega_deg_s: float = 0.0, field_rel: bool = False, modules=None) -> None:
        self.x_pub.set(float(x))
        self.y_pub.set(float(y))
        self.heading_pub.set(float(heading_deg))
        self.vx_pub.set(float(vx))
        self.vy_pub.set(float(vy))
        self.omega_pub.set(float(omega_deg_s))
        self.field_rel_pub.set(bool(field_rel))
        self.heartbeat_pub.set(time.monotonic())
        if modules:
            for i, (angle_deg, speed_mps) in enumerate(modules[:4]):
                self.mod_angle_pub[i].set(float(angle_deg))
                self.mod_speed_pub[i].set(float(speed_mps))
```

---

### Step 4 — Launch & Connect in the 3D Simulator

1. **Start your robot code simulation:**
   - **WPILib Java:** `./gradlew simulateJava` *(enable Teleop or Autonomous in the WPILib Sim GUI, or auto-enable in your sim code like `wpi_robot/src/main/java/frc/robot/Robot.java`)*.
   - **RobotPy:** `python3 -m robotpy sim`
   - **Standalone Python test script:** run your script with `inst.startServer("", "127.0.0.1", 1735, 5810)`.
2. **Open the 3D Simulator** (either your team's GitHub Pages site or local `http://127.0.0.1:5173`).
3. In the top-left HUD panel, click **`NT4`** in the `Solo | 3v3 MP (L) | NT4` switcher.
4. Confirm the URL field reads:
   ```
   ws://127.0.0.1:5810/nt/frc-web-sim
   ```
5. Click **Connect**. The badge turns green (**`NT4 LIVE`**), and the 3D robot immediately mirrors your code's pose and swerve modules at 50 Hz!

---

## Complete NT4 Topic Contract Reference

### Robot Code → 3D Simulator (Publish at 50 Hz)

| Topic | Type | Required? | Units / Values | Description |
|-------|------|-----------|----------------|-------------|
| `/sim/robot/x` | `double` | **Yes** | meters `[0, 16.46]` | Field X (Blue wall `0` → Red wall `16.46`) |
| `/sim/robot/y` | `double` | **Yes** | meters `[0, 8.23]` | Field Y (Right wall `0` → Left wall `8.23`) |
| `/sim/robot/heading` | `double` | **Yes** | degrees (CCW+) | Heading (`0°` = facing `+X` toward Red) |
| `/sim/modules/0..3/angle` | `double` | Recommended | degrees (CCW+) | Steer angle (`0=FL, 1=FR, 2=BL, 3=BR`) |
| `/sim/modules/0..3/speed` | `double` | Recommended | m/s | Wheel linear speed |
| `/sim/robot/vx` | `double` | Optional | m/s | Velocity X (displayed on HUD) |
| `/sim/robot/vy` | `double` | Optional | m/s | Velocity Y (displayed on HUD) |
| `/sim/robot/omega` | `double` | Optional | deg/s (CCW+) | Angular velocity (displayed on HUD) |
| `/sim/robot/fieldRelative` | `boolean` | Optional | `true` / `false` | Active field-relative state |
| `/sim/robot/mode` | `string` | Optional | `"visual"` \| `"physics"` | Echoed sim mode |
| `/sim/robot/heartbeat` | `double` | Optional | seconds | Monotonic clock |
| `/sim/robot/driveMode` | `string` | Optional | `"swerve-field"` \| `"swerve-robot"` \| `"arcade"` \| `"tank"` | Active drive mode |
| `/sim/robot/speedProfile` | `string` | Optional | `"rookie"` \| `"standard"` \| `"turbo"` | Active speed profile |
| `/sim/match/*` & `/sim/scoring/*` | various | Optional | see [`AUTON_AND_SCORING.md`](./AUTON_AND_SCORING.md) | Live Match HUD & Speaker/Amp scoring telemetry |

### 3D Simulator → Robot Code (Subscribe if Driving from Browser)

| Topic | Type | Units / Values | Description |
|-------|------|----------------|-------------|
| `/sim/input/vx` | `double` | m/s | Requested X velocity (`W`/`S` or Left Stick Y) |
| `/sim/input/vy` | `double` | m/s | Requested Y velocity (`A`/`D` or Left Stick X) |
| `/sim/input/omega` | `double` | **rad/s** (CCW+) | Requested yaw rate (`Q`/`E` or Right Stick X) |
| `/sim/input/fieldRelative` | `boolean` | `true` / `false` | Requested field-relative flag |
| `/sim/input/leftTrack`, `rightTrack` | `double` | `[-1, 1]` | Tank mode normalized left/right tracks |
| `/sim/input/throttle`, `turn` | `double` | `[-1, 1]` | Arcade mode normalized throttle/turn |
| `/sim/control/reset` | `double` | monotonic counter | Increments whenever user clicks Reset Field |
| `/sim/control/resetX`, `resetY`, `resetHeading` | `double` | meters, meters, degrees | Target pose for reset |
| `/sim/control/mode` | `string` | `"visual"` \| `"physics"` | Requested interaction mode |
| `/sim/control/driveMode` | `string` | drive mode ID | Requested drive mode |
| `/sim/control/speedProfile` | `string` | speed profile ID | Requested speed profile |
| `/sim/auton/selected` | `string` | auton ID | Selected autonomous routine |
| `/sim/match/command`, `commandSeq` | `string`, `double` | `"run-auton"` \| `"start-match"` \| `"start-teleop"` \| `"reset"` | Sequenced match command |
| `/sim/scoring/command`, `commandSeq` | `string`, `double` | `"intake"` \| `"shoot-speaker"` \| `"score-amp"` \| `"smart"` | Sequenced scoring command |

---

## Troubleshooting

- **Badge stays `CONNECTING` or falls back to `LOCAL SIM`:**
  - Verify your robot sim is running and listening on TCP port `5810` (`lsof -i :5810` on macOS/Linux).
  - Confirm the URL includes the NT4 client path suffix: `ws://127.0.0.1:5810/nt/frc-web-sim` (not just `ws://127.0.0.1:5810`).
- **Browser blocks `ws://` when connecting to a LAN IP from HTTPS:**
  - `ws://127.0.0.1:5810/...` works from HTTPS sites (including GitHub Pages). For a remote LAN IP (like a RoboRIO at `10.97.21.2`), run `web_sim` locally over HTTP (`cd web_sim && npm run dev`).
- **Robot connects (`NT4 LIVE`) but doesn't move:**
  - Make sure your WPILib simulation is **Enabled** (Teleop or Autonomous) in the WPILib Sim GUI, and verify your code is publishing `/sim/robot/x`, `/sim/robot/y`, and `/sim/robot/heading` in `robotPeriodic()`.
- **Robot drives sideways or rotates backwards:**
  - Double-check WPILib conventions: `+X` is forward toward Red, `+Y` is left, and `+heading` is **counter-clockwise in degrees** (not radians!). See [`docs/AXIS_CONVERSION.md`](./AXIS_CONVERSION.md).
- **Want to use our built-in reference robot code as a template?**
  - Inspect [`wpi_robot/src/main/java/frc/robot/NetworkTablesPublisher.java`](../wpi_robot/src/main/java/frc/robot/NetworkTablesPublisher.java) and [`wpi_robot/src/main/java/frc/robot/Robot.java`](../wpi_robot/src/main/java/frc/robot/Robot.java).
