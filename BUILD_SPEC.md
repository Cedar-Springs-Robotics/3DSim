# FRC MAXSwerve Simulator — Build Specification

**Purpose:** A complete, executable specification for building a first-person FRC simulator that runs real WPILib robot code (MAXSwerve drivetrain), imports CAD from Fusion 360 or Onshape, and offers six alliance-station POV cameras plus a toggle between visual-only and physics-interaction modes.

**Intended audience:** An agent swarm or contractors who will build this without further clarification.

**Output:** A working desktop application with two processes:
1. **WPILib Robot Simulation** (Java) — source of truth for robot pose and module states.
2. **Unity 3D Visualizer** (C#) — reads NetworkTables, renders the field and CAD robot, provides POV cameras.

---

## Table of Contents

1. [Prerequisites & Environment](#prerequisites--environment)
2. [Repository Structure](#repository-structure)
3. [NetworkTables Contract](#networktables-contract)
4. [Module A: WPILib Robot Simulation (Java)](#module-a-wpilib-robot-simulation-java)
5. [Module B: Unity Visualizer (C#)](#module-b-unity-visualizer-c)
6. [CAD Import Pipeline](#cad-import-pipeline)
7. [Field & Camera Assets](#field--camera-assets)
8. [Build & Test Procedures](#build--test-procedures)
9. [Deliverables Checklist](#deliverables-checklist)
10. [Appendix: Axis Conversion Matrix](#appendix-axis-conversion-matrix)
11. [Appendix: CAD Export Checklist](#appendix-cad-export-checklist)
12. [Appendix: README Template](#appendix-readme-template)

---

## Prerequisites & Environment

| Item | Specification | Notes |
|------|---------------|-------|
| OS | Windows 10/11, macOS, or Linux | Both modules run on the same machine |
| Java | JDK 17 or newer | For WPILib robot project |
| VS Code | Latest stable + WPILib extension | Robot code development |
| Unity | Unity Hub + Unity Editor LTS (2022.3 or later) | Install Visual Studio Code or Visual Studio for C# |
| .NET SDK | .NET 6.0 or newer | Required by Unity for C# scripting |
| CAD | Fusion 360 **or** Onshape | Used only for export, not runtime |
| Network Port | TCP 1735 (localhost) | Default NetworkTables port; must be open |

**Network assumption:** WPILib and Unity run on `127.0.0.1`. If they run on separate machines, replace `127.0.0.1` with the appropriate IP in both modules.

---

## Repository Structure

```
frc-simulator/
├── wpi_robot/                  # Module A: WPILib Java project
│   ├── src/main/java/frc/robot/
│   │   ├── Robot.java
│   │   ├── Constants.java
│   │   ├── SwerveSim.java
│   │   └── NetworkTablesPublisher.java
│   ├── build.gradle
│   └── wpilib.json
├── unity_sim/                  # Module B: Unity project
│   ├── Assets/
│   │   ├── Scenes/
│   │   │   └── MainField.unity
│   │   ├── Scripts/
│   │   │   ├── NetworkTablesReader.cs
│   │   │   ├── RobotPoseBridge.cs
│   │   │   ├── SwerveVisualizer.cs
│   │   │   ├── CameraRigController.cs
│   │   │   ├── ModeToggle.cs
│   │   │   └── AxisConverter.cs
│   │   ├── Prefabs/
│   │   │   ├── RobotProxy.prefab
│   │   │   └── CameraRig.prefab
│   │   ├── Models/
│   │   │   ├── CAD/
│   │   │   │   └── RobotVisual.glb
│   │   │   └── Field/
│   │   │       ├── FieldMesh.fbx
│   │       └── GamePieces/
│   │   ├── Materials/
│   │   └── Physics/
│   ├── ProjectSettings/
│   └── unity_sim.sln
├── docs/
│   ├── CAD_EXPORT_CHECKLIST.md
│   └── AXIS_CONVERSION.md
└── README.md
```

---

## NetworkTables Contract

**Transport:** WPILib `NetworkTableInstance` (Java) → Unity C# client (`org.wpi.networktables` or equivalent .NET NT4 client).

**Server address:** `127.0.0.1`  
**Port:** `1735`  
**Update rate:** 50 Hz (every 20 ms) from WPILib side.

### Required Topics

| Topic Path | Type | WPILib Writes | Unity Reads | Description |
|------------|------|---------------|-------------|-------------|
| `/sim/robot/x` | double | Yes | Yes | Robot X position (meters) |
| `/sim/robot/y` | double | Yes | Yes | Robot Y position (meters) |
| `/sim/robot/heading` | double | Yes | Yes | Robot heading (degrees) |
| `/sim/modules/0/angle` | double | Yes | Yes | Module 0 steer angle (degrees) |
| `/sim/modules/0/speed` | double | Yes | Yes | Module 0 wheel speed (m/s) |
| `/sim/modules/1/angle` | double | Yes | Yes | Module 1 steer angle (degrees) |
| `/sim/modules/1/speed` | double | Yes | Yes | Module 1 wheel speed (m/s) |
| `/sim/modules/2/angle` | double | Yes | Yes | Module 2 steer angle (degrees) |
| `/sim/modules/2/speed` | double | Yes | Yes | Module 2 wheel speed (m/s) |
| `/sim/modules/3/angle` | double | Yes | Yes | Module 3 steer angle (degrees) |
| `/sim/modules/3/speed` | double | Yes | Yes | Module 3 wheel speed (m/s) |

**Topic naming rule:** All topics are under `/sim/`. No other topics required for MVP.

---

## Module A: WPILib Robot Simulation (Java)

### Goal
Run actual FRC robot code. Simulate a MAXSwerve drivetrain. Publish odometry and module states to NetworkTables at 50 Hz.

### `frc/robot/Constants.java`

```java
package frc.robot;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.geometry.Translation2d;
import edu.wpi.first.math.kinematics.SwerveDriveKinematics;

/**
 * Central constants for the MAXSwerve simulation.
 * All distances in meters, angles in radians unless noted.
 */
public final class Constants {
    public static final class Swerve {
        // Module locations relative to robot center (meters).
        // MEASURE THESE FROM YOUR CAD. Defaults below are placeholders.
        public static final Translation2d kFrontLeft = new Translation2d(0.35, 0.35);
        public static final Translation2d kFrontRight = new Translation2d(0.35, -0.35);
        public static final Translation2d kBackLeft = new Translation2d(-0.35, 0.35);
        public static final Translation2d kBackRight = new Translation2d(-0.35, -0.35);

        public static final SwerveDriveKinematics kDriveKinematics =
            new SwerveDriveKinematics(kFrontLeft, kFrontRight, kBackLeft, kBackRight);

        // Rev MAXSwerve wheel radius (meters). Measure your wheel.
        public static final double kWheelRadiusMeters = 0.0508; // 2 inch
    }

    public static final class Simulation {
        public static final double kUpdatePeriodSeconds = 0.02; // 50 Hz
        public static final String kNetworkTablesServer = "127.0.0.1";
    }
}
```

> **Action item for builder:** Replace the placeholder module translations with measurements from your Fusion/Onshape CAD. The contact patch of each swerve module relative to the robot center.

### `frc/robot/SwerveSim.java`

```java
package frc.robot;

import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.geometry.Rotation2d;
import edu.wpi.first.math.geometry.Translation2d;
import edu.wpi.first.math.kinematics.ChassisSpeeds;
import edu.wpi.first.math.kinematics.SwerveDriveKinematics;
import edu.wpi.first.math.kinematics.SwerveModuleState;

/**
 * Simple first-order MAXSwerve simulation.
 * Accepts module states, integrates to a Pose2d.
 */
public class SwerveSim {
    private final SwerveDriveKinematics m_kinematics;
    private Pose2d m_pose = new Pose2d();

    public SwerveSim(SwerveDriveKinematics kinematics) {
        m_kinematics = kinematics;
    }

    public Pose2d getPose() { return m_pose; }

    /**
     * Update simulation given target module states and dt.
     * @param states desired SwerveModuleState for each module
     * @param dt seconds since last update
     */
    public void update(SwerveModuleState[] states, double dt) {
        // Convert desired states to chassis speeds
        ChassisSpeeds speeds = m_kinematics.toChassisSpeeds(states);

        // Integrate pose (simple Euler integration; sufficient for sim)
        double vx = speeds.vxMetersPerSecond;
        double vy = speeds.vyMetersPerSecond;
        double omega = speeds.omegaRadiansPerSecond;

        double heading = m_pose.getRotation().getRadians();
        double dx = (vx * Math.cos(heading) - vy * Math.sin(heading)) * dt;
        double dy = (vx * Math.sin(heading) + vy * Math.cos(heading)) * dt;
        double dtheta = omega * dt;

        m_pose = new Pose2d(
            m_pose.getTranslation().plus(new Translation2d(dx, dy)),
            Rotation2d.fromRadians(heading + dtheta)
        );
    }

    public void resetPose(Pose2d pose) {
        m_pose = pose;
    }
}
```

### `frc/robot/NetworkTablesPublisher.java`

```java
package frc.robot;

import edu.wpi.first.networktables.NetworkTable;
import edu.wpi.first.networktables.NetworkTableInstance;
import edu.wpi.first.math.geometry.Pose2d;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import edu.wpi.first.math.util.Units;

public class NetworkTablesPublisher {
    private final NetworkTable m_table;

    public NetworkTablesPublisher() {
        NetworkTableInstance inst = NetworkTableInstance.getDefault();
        inst.setServer(Constants.Simulation.kNetworkTablesServer);
        inst.startClient();
        m_table = inst.getTable("Sim");
    }

    public void publishPose(Pose2d pose) {
        m_table.getEntry("robot/x").setDouble(pose.getX());
        m_table.getEntry("robot/y").setDouble(pose.getY());
        m_table.getEntry("robot/heading").setDouble(
            Units.radiansToDegrees(pose.getRotation().getRadians())
        );
    }

    public void publishModules(SwerveModuleState[] states) {
        for (int i = 0; i < states.length; i++) {
            String prefix = "modules/" + i + "/";
            m_table.getEntry(prefix + "angle").setDouble(
                Units.radiansToDegrees(states[i].angle.getRadians())
            );
            m_table.getEntry(prefix + "speed").setDouble(states[i].speedMetersPerSecond);
        }
    }
}
```

### `frc/robot/Robot.java`

```java
package frc.robot;

import edu.wpi.first.wpilibj.TimedRobot;
import edu.wpi.first.wpilibj.XboxController;
import edu.wpi.first.math.geometry.ChassisSpeeds;
import edu.wpi.first.math.kinematics.SwerveDriveKinematics;
import edu.wpi.first.math.kinematics.SwerveModuleState;
import edu.wpi.first.math.util.Units;

public class Robot extends TimedRobot {
    private static final XboxController m_controller = new XboxController(0);
    private final SwerveSim m_swerveSim = new SwerveSim(Constants.Swerve.kDriveKinematics);
    private final NetworkTablesPublisher m_nt = new NetworkTablesPublisher();

    @Override
    public void robotPeriodic() {
        // 1. Read driver inputs (real FRC controls)
        double xSpeed = -m_controller.getLeftY() * 3.0;   // m/s, tune as needed
        double ySpeed = -m_controller.getLeftX() * 3.0;
        double rot = -m_controller.getRightX() * 2.0;     // rad/s

        // 2. Convert to module states
        SwerveModuleState[] states = Constants.Swerve.kDriveKinematics.toSwerveModuleStates(
            new ChassisSpeeds(xSpeed, ySpeed, rot)
        );
        SwerveDriveKinematics.normalizeWheelSpeeds(states, 4.0); // max 4 m/s

        // 3. Update sim
        m_swerveSim.update(states, Constants.Simulation.kUpdatePeriodSeconds);

        // 4. Publish to Unity via NetworkTables
        m_nt.publishPose(m_swerveSim.getPose());
        m_nt.publishModules(states);
    }
}
```

**Build:** `./gradlew build` (or use VS Code WPILib: Build Robot Code).

---

## Module B: Unity Visualizer (C#)

### Goal
Read NetworkTables, render the field, import CAD, display six alliance-station POV cameras, and toggle between visual-only and physics-interaction modes.

### Packages to install (Unity Package Manager)
- `com.unity.physics`
- `com.unity.inputsystem` (optional, for keyboard camera switching)
- NetworkTables .NET client: add `org.wpi.networktables` NuGet or include the DLL in `Assets/Plugins/NetworkTables/`.

### `Assets/Scripts/AxisConverter.cs`

```csharp
using UnityEngine;

public static class AxisConverter
{
    // WPILib convention: X forward, Y left, Z up (right-handed, Z up)
    // Unity convention: X right, Y up, Z forward (left-handed, Y up)
    //
    // WPILib (x, y) -> Unity (X, Z):
    //   Unity.X = WPILib.y   (WPILib Y-left maps to Unity X-right, may need negation)
    //   Unity.Z = WPILib.x   (WPILib X-forward maps to Unity Z-forward)
    //
    // IMPORTANT: Verify axis signs by driving forward in WPILib sim
    // and confirming the robot moves toward the far end of the Unity field.

    public static Vector3 WpiToUnity(double wx, double wy)
    {
        return new Vector3((float)wy, 0f, (float)wx);
    }

    public static float WpiHeadingToUnity(double degrees)
    {
        // WPILib heading 0 = forward. Unity Y rotation 0 = forward (Z).
        // May need negation depending on gyro convention.
        return (float)degrees;
    }
}
```

> **Action item:** Test axis conversion by commanding forward motion in WPILib and verifying the robot moves toward the positive Z end of the Unity field. Flip signs in `WpiToUnity` if needed.

### `Assets/Scripts/NetworkTablesReader.cs`

```csharp
using UnityEngine;
using Wpi.NetworkTables; // Adjust namespace to match your installed client

public class NetworkTablesReader : MonoBehaviour
{
    public static NetworkTablesReader Instance;

    private NetworkTableInstance m_nt;
    private NetworkTable m_table;

    void Awake()
    {
        if (Instance != null) { Destroy(gameObject); return; }
        Instance = this;
        DontDestroyOnLoad(gameObject);
    }

    void Start()
    {
        m_nt = NetworkTableInstance.Create();
        m_nt.SetServer("127.0.0.1");
        m_nt.StartClient();
        m_table = m_nt.GetTable("Sim");
    }

    public double GetRobotX() => m_table.GetEntry("robot/x").GetDouble(0);
    public double GetRobotY() => m_table.GetEntry("robot/y").GetDouble(0);
    public double GetRobotHeadingDeg() => m_table.GetEntry("robot/heading").GetDouble(0);

    public double GetModuleAngle(int index) =>
        m_table.GetEntry($"modules/{index}/angle").GetDouble(0);

    public double GetModuleSpeed(int index) =>
        m_table.GetEntry($"modules/{index}/speed").GetDouble(0);

    public bool IsConnected() => m_nt.IsConnected();
}
```

### `Assets/Scripts/RobotPoseBridge.cs`

```csharp
using UnityEngine;

public class RobotPoseBridge : MonoBehaviour
{
    [Header("References")]
    public Transform robotVisual;     // High-detail CAD mesh
    public Transform[] swerveModules; // Length 4, module steering transforms
    public Transform robotProxy;      // Simplified physics proxy (box + colliders)

    [Header("Settings")]
    public bool usePhysicsMode = false;
    public float interpSpeed = 10f;   // Lerp smoothness for visual-only mode

    private Rigidbody m_proxyRb;
    private Vector3 m_targetPosition;
    private Quaternion m_targetRotation;

    void Start()
    {
        m_proxyRb = robotProxy.GetComponent<Rigidbody>();
        if (m_proxyRb != null) m_proxyRb.isKinematic = !usePhysicsMode;
    }

    void Update()
    {
        if (!NetworkTablesReader.Instance.IsConnected()) return;

        // Read from NetworkTables
        double wx = NetworkTablesReader.Instance.GetRobotX();
        double wy = NetworkTablesReader.Instance.GetRobotY();
        double heading = NetworkTablesReader.Instance.GetRobotHeadingDeg();

        Vector3 unityPos = AxisConverter.WpiToUnity(wx, wy);
        Quaternion unityRot = Quaternion.Euler(0f, AxisConverter.WpiHeadingToUnity(heading), 0f);

        m_targetPosition = unityPos;
        m_targetRotation = unityRot;

        // Animate swerve module steering visually
        for (int i = 0; i < swerveModules.Length && i < 4; i++)
        {
            double angle = NetworkTablesReader.Instance.GetModuleAngle(i);
            swerveModules[i].localRotation = Quaternion.Euler(0f, (float)angle, 0f);
        }

        ApplyMode();
    }

    void ApplyMode()
    {
        if (usePhysicsMode && m_proxyRb != null)
        {
            // Physics interaction: move proxy with MovePosition/MoveRotation, let it collide
            m_proxyRb.MovePosition(m_targetPosition);
            m_proxyRb.MoveRotation(m_targetRotation);
            // Visual follows proxy
            robotVisual.position = robotProxy.position;
            robotVisual.rotation = robotProxy.rotation;
        }
        else
        {
            // Visual-only: direct transform set, no physics collision
            robotVisual.position = Vector3.Lerp(robotVisual.position, m_targetPosition, Time.deltaTime * interpSpeed);
            robotVisual.rotation = Quaternion.Slerp(robotVisual.rotation, m_targetRotation, Time.deltaTime * interpSpeed);
            // Keep proxy aligned (optional)
            if (robotProxy != null) { robotProxy.position = robotVisual.position; robotProxy.rotation = robotVisual.rotation; }
        }
    }
}
```

### `Assets/Scripts/CameraRigController.cs`

```csharp
using UnityEngine;

public class CameraRigController : MonoBehaviour
{
    [Header("Camera Rigs (assign in Inspector)")]
    public Transform redLeft;
    public Transform redCenter;
    public Transform redRight;
    public Transform blueLeft;
    public Transform blueCenter;
    public Transform blueRight;
    public Transform robotMounted; // Optional: on robot bumper

    private Transform[] m_rigs;
    private Camera m_activeCamera;
    private int m_activeIndex = 1; // Default: Red Center

    void Start()
    {
        m_rigs = new Transform[] { redLeft, redCenter, redRight, blueLeft, blueCenter, blueRight };
        SetCamera(1);
    }

    void Update()
    {
        // Number keys 1-6 switch alliance station cameras
        for (int i = 0; i < 6; i++)
        {
            if (Input.GetKeyDown(KeyCode.Alpha1 + i)) SetCamera(i);
        }
        // R key toggles robot-mounted camera
        if (Input.GetKeyDown(KeyCode.R)) ToggleRobotMounted();
    }

    public void SetCamera(int index)
    {
        if (index < 0 || index >= m_rigs.Length || m_rigs[index] == null) return;
        m_activeIndex = index;
        m_activeCamera = m_rigs[index].GetComponentInChildren<Camera>();
        if (m_activeCamera != null) m_activeCamera.enabled = true;
        // Disable other cameras
        foreach (var rig in m_rigs)
        {
            if (rig == m_rigs[index]) continue;
            var cam = rig.GetComponentInChildren<Camera>();
            if (cam != null) cam.enabled = false;
        }
    }

    void ToggleRobotMounted()
    {
        if (robotMounted == null) return;
        foreach (var rig in m_rigs)
        {
            var cam = rig.GetComponentInChildren<Camera>();
            if (cam != null) cam.enabled = false;
        }
        m_activeCamera = robotMounted.GetComponentInChildren<Camera>();
        if (m_activeCamera != null) m_activeCamera.enabled = true;
    }
}
```

### `Assets/Scripts/ModeToggle.cs`

```csharp
using UnityEngine;
using UnityEngine.UI;

public class ModeToggle : MonoBehaviour
{
    public RobotPoseBridge robotPoseBridge;
    public Button toggleButton;
    public TMPro.TextMeshProUGUI statusText; // Optional, requires TextMeshPro

    void Start()
    {
        toggleButton.onClick.AddListener(Toggle);
        UpdateText();
    }

    void Toggle()
    {
        robotPoseBridge.usePhysicsMode = !robotPoseBridge.usePhysicsMode;
        if (robotPoseBridge.robotProxy != null)
        {
            var rb = robotPoseBridge.robotProxy.GetComponent<Rigidbody>();
            if (rb != null) rb.isKinematic = !robotPoseBridge.usePhysicsMode;
        }
        UpdateText();
    }

    void UpdateText()
    {
        string mode = robotPoseBridge.usePhysicsMode ? "PHYSICS (Interacts with field)" : "VISUAL ONLY (No collision)";
        if (statusText != null) statusText.text = mode;
        Debug.Log("[Sim Mode] " + mode);
    }
}
```

### Scene Setup Instructions (for Unity Editor)

1. Create a new scene `MainField.unity`.
2. Add a Plane or imported field mesh at `(0, 0, 0)`. Scale so 1 unit = 1 meter.
3. Add Field Mesh Collider to all static field elements (walls, guardrails).
4. Create an empty GameObject `Robot_Root`.
   - Add `RobotPoseBridge` component.
   - Child: `Robot_Visual` (import your CAD here; no collider).
   - Child: `Robot_Proxy` (simple box/capsules; Box Collider + Rigidbody).
   - Four children under `Robot_Proxy` named `Module0`…`Module3` (assign to `swerveModules` array).
5. Create six empty GameObjects for alliance station cameras. Position them at the approximate driver station locations (see CAD field drawing). Add a Camera to each at eye height (~1.6 m), facing the field center. Assign to `CameraRigController`.
6. Create a UI Canvas with a Button and assign to `ModeToggle`.
7. Assign all references in the Inspector.

---

## CAD Import Pipeline

### Export (Fusion 360 or Onshape)

**Fusion 360:**
1. Open your robot assembly.
2. File → Export → Select **STL** or **STEP**.
   - If STL: choose **Binary**, units = **millimeters** (or meters if available).
   - If STEP: Unity can import directly, but STL→glTF is often cleaner.
3. Save to `unity_sim/Assets/Models/CAD/RobotVisual.stl` (or `.glb`).

**Onshape:**
1. Open assembly.
2. Right-click → Export → **STL** or **glTF**.
   - glTF preferred (preserves hierarchy/colors).
3. Save to `unity_sim/Assets/Models/CAD/RobotVisual.glb`.

### Unity Import Checklist

| Step | Action |
|------|--------|
| 1 | Drag the exported CAD file into `Assets/Models/CAD/`. |
| 2 | Select the imported model. In Inspector, set **Scale Factor** so 1 Unity unit = 1 meter. (If exported in mm, scale = 0.001.) |
| 3 | Create a Prefab: `RobotVisual.prefab`. |
| 4 | Create `Robot_Proxy`: empty GameObject with Box Collider (size ≈ robot footprint) + Rigidbody (set `isKinematic = true` by default). |
| 5 | Parent `Robot_Visual` under `Robot_Proxy` or `Robot_Root`. |
| 6 | Add four empty children for swerve modules at their CAD locations. Assign to `swerveModules` array. |
| 7 | Verify: drag robot to origin; it should match the field's alliance station starting position. |

---

## Field & Camera Assets

### Field Dimensions (Reference)
Use the current FRC field drawing (from FIRST). Key values to model (approximate, verify against current year):
- Field: ~16.46 m × 8.23 m (varies by year)
- Alliance station depth: ~1.2 m from field edge
- Driver station wall height: ~0.9 m

### Camera Rig Placement
Create six camera rigs at the alliance stations. Exact coordinates depend on your field origin, but relative placement:
- **Red Alliance:** Near one end of the field, three cameras spaced horizontally across the station wall.
- **Blue Alliance:** Opposite end, mirrored.
- **Height:** 1.5–1.7 m above floor.
- **Rotation:** Look toward the center of the field (approx. 0° or 180° yaw).

---

## Build & Test Procedures

### Step 1: WPILib Sim Only
1. Open `wpi_robot` in VS Code.
2. Update `Constants.java` with your CAD module locations.
3. Run WPILib simulation.
4. Open Shuffleboard (or use a simple NetworkTables client) to confirm `/sim/robot/x`, `/y`, `/heading` update as you move the joystick.

### Step 2: Unity Only (No WPILib)
1. Open `unity_sim` in Unity.
2. Play scene. Verify a simple cube moves when you manually change values in `NetworkTablesReader` inspector (or hardcode a test path).
3. Verify camera switching with keys `1`–`6`.

### Step 3: Integrated Test
1. Start WPILib sim (Java). Confirm it connects to NetworkTables on port 1735.
2. Start Unity scene. Confirm `NetworkTablesReader.Instance.IsConnected()` becomes true.
3. Move joystick in WPILib sim. Robot CAD in Unity should follow.
4. Toggle mode button: switch between Visual-Only and Physics.
5. In Physics mode, spawn a game piece (sphere/cube with Rigidbody) and drive into it; it should move.
6. In Visual-only mode, drive through the game piece; it should not move (no collision).

### Success Criteria
- [ ] WPILib robot code runs unchanged (except simulation wrappers).
- [ ] Robot pose updates in Unity at ≥30 FPS with no visible teleportation.
- [ ] Six alliance-station POV cameras switch cleanly.
- [ ] Robot-mounted camera toggles with `R`.
- [ ] CAD model imported at correct scale (verify against 6-inch wheel).
- [ ] Physics mode: robot pushes a 5 kg game piece.
- [ ] Visual-only mode: robot clips through field (by design) but renders correctly.

---

## Deliverables Checklist

For the swarm/build team, mark each item complete:

### Code Deliverables
- [ ] `wpi_robot/` builds with `./gradlew build`
- [ ] `unity_sim/` opens in Unity LTS without missing package errors
- [ ] NetworkTables connection established between Java and C#
- [ ] All 10 NetworkTables topics documented and populated

### Asset Deliverables
- [ ] Field mesh imported at correct scale (1 unit = 1 meter)
- [ ] CAD robot imported (`.glb` or `.stl`)
- [ ] Robot proxy (box + colliders) created
- [ ] 6 camera rig prefabs positioned at alliance stations
- [ ] Robot-mounted camera prefab
- [ ] UI button for mode toggle

### Documentation Deliverables
- [ ] `docs/CAD_EXPORT_CHECKLIST.md`
- [ ] `docs/AXIS_CONVERSION.md` (signed axis rules for your specific field layout)
- [ ] `README.md` with build/run instructions for both modules

---

## Appendix: Axis Conversion Matrix

This is the most common failure point. Document your specific conversion here after the first successful test.

| From (WPILib) | To (Unity) | Formula | Sign to verify |
|---------------|------------|---------|----------------|
| X (forward) | Z (forward) | `Unity.Z = Wpi.X` | Drive forward → robot moves +Z |
| Y (left) | X (right) | `Unity.X = -Wpi.Y` | Strafe left → robot moves -X |
| Heading (deg, CCW +) | Y rotation (deg) | `Unity.Y = -Wpi.Heading` | Turn right → Unity Y decreases |

**Test procedure:**
1. Command pure forward in WPILib sim.
2. Observe Unity robot. If it moves backward, negate `Unity.Z`.
3. Command pure strafe left. If it moves right, negate `Unity.X`.
4. Command rotate clockwise. If Unity spins counter-clockwise, negate `Unity.Y` rotation.

---

## Appendix: CAD Export Checklist

```
# CAD Export Checklist

## Before Export
- [ ] Robot is in neutral pose (all mechanisms retracted)
- [ ] Origin is at robot center (or document the offset)
- [ ] Units are known (mm or m)

## Fusion 360 Export
- [ ] File → Export → STL (Binary) or STEP
- [ ] Units: millimeters (note for Unity scale factor)
- [ ] Save to: unity_sim/Assets/Models/CAD/

## Onshape Export
- [ ] Right-click assembly → Export → glTF (preferred) or STL
- [ ] Save to: unity_sim/Assets/Models/CAD/

## Unity Import
- [ ] Set model Scale Factor to convert export units → meters
- [ ] Create Robot_Visual (mesh, no collider)
- [ ] Create Robot_Proxy (box/capsule colliders + Rigidbody)
- [ ] Add 4 module child transforms at module locations
- [ ] Verify scale against 6-inch wheel (0.1524 m diameter)
```

---

## Appendix: README Template

```
# FRC MAXSwerve Simulator

## Prerequisites
- JDK 17+
- VS Code with WPILib extension
- Unity Hub with Unity 2022.3 LTS
- .NET SDK 6.0+

## Run WPILib Simulation
1. Open `wpi_robot` in VS Code.
2. Update `Constants.java` with your CAD module locations.
3. Run robot code (simulation).

## Run Unity Visualizer
1. Open `unity_sim` in Unity Hub.
2. Open scene `Assets/Scenes/MainField.unity`.
3. Press Play.
4. Ensure WPILib sim is running first (NetworkTables on 127.0.0.1:1735).

## Controls
- Keys 1-6: Switch alliance station POV cameras
- Key R: Toggle robot-mounted camera
- UI Button: Toggle Visual-Only vs Physics Interaction mode

## NetworkTables Topics
/sim/robot/x, /sim/robot/y, /sim/robot/heading
/sim/modules/0..3/angle, /sim/modules/0..3/speed
```
