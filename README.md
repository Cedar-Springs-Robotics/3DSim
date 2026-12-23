# FRC MAXSwerve Simulator

First-person FRC simulator combining:
1. **WPILib Robot Simulation (Java)** — runs real robot code and acts as the source of truth for robot pose and REV MAXSwerve module states.
2. **Unity 3D Visualizer (C#)** — reads NetworkTables, renders the field and CAD robot (Fusion 360 / Onshape), provides six alliance-station POV cameras, and supports toggling between visual-only and physics-interaction modes.

## Documentation
- **[`BUILD_SPEC.md`](./BUILD_SPEC.md)** — Complete executable build specification (extracted from Open WebUI session `FRC Simulator Development`).

## Before Starting the Build
1. Update **`Constants.java`** with real module translations measured from your Fusion 360 or Onshape CAD.
2. Verify axis signs in **`AxisConverter.cs`** (`WpiToUnity`) against WPILib field coordinates.
