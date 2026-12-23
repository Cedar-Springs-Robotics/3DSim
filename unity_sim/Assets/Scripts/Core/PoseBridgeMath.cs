using System;

namespace FrcSim.Core
{
    public enum SimInteractionMode
    {
        VisualOnly = 0,
        PhysicsInteraction = 1
    }

    public readonly struct RobotPoseTarget
    {
        public SimVector3 UnityPosition { get; }
        public float UnityYawDegrees { get; }

        public RobotPoseTarget(SimVector3 unityPosition, float unityYawDegrees)
        {
            UnityPosition = unityPosition;
            UnityYawDegrees = unityYawDegrees;
        }
    }

    /// <summary>
    /// Pure-C# pose interpolation, physics target calculation, and swerve wheel roll accumulation.
    /// Shared by RobotPoseBridge and SwerveVisualizer and directly tested via dotnet test.
    /// </summary>
    public static class PoseBridgeMath
    {
        /// <summary>
        /// Default CAD module locations in WPILib robot frame (meters: X forward, Y left).
        /// Order: 0=FL, 1=FR, 2=BL, 3=BR.
        /// </summary>
        public static readonly (double mx, double my)[] DefaultModuleLocationsWpi =
        {
            ( 0.35,  0.35), // 0: Front-Left
            ( 0.35, -0.35), // 1: Front-Right
            (-0.35,  0.35), // 2: Back-Left
            (-0.35, -0.35)  // 3: Back-Right
        };

        public static SimVector3[] GetDefaultModuleLocationsUnity(double mountHeightY = AxisConverterCore.DefaultWheelRadiusMeters)
        {
            var result = new SimVector3[DefaultModuleLocationsWpi.Length];
            for (int i = 0; i < DefaultModuleLocationsWpi.Length; i++)
            {
                var (mx, my) = DefaultModuleLocationsWpi[i];
                result[i] = AxisConverterCore.WpiModuleLocalToUnity(mx, my, mountHeightY);
            }
            return result;
        }

        public static RobotPoseTarget ComputeTarget(double wx, double wy, double headingDeg, double wz = 0.0)
        {
            return new RobotPoseTarget(
                AxisConverterCore.WpiToUnity(wx, wy, wz),
                AxisConverterCore.WpiHeadingToUnity(headingDeg));
        }

        /// <summary>
        /// Frame-rate independent exponential smoothing for Visual-Only mode.
        /// Uses shortest-angle yaw interpolation to prevent spinning across +/-180 degrees.
        /// </summary>
        public static (SimVector3 position, float yawDegrees) StepVisualPose(
            SimVector3 currentPosition,
            float currentYawDegrees,
            RobotPoseTarget target,
            float interpSpeed,
            float dtSeconds)
        {
            if (float.IsNaN(dtSeconds) || float.IsInfinity(dtSeconds) || dtSeconds <= 0f)
            {
                return (currentPosition, currentYawDegrees);
            }

            float alpha = (float.IsNaN(interpSpeed) || float.IsInfinity(interpSpeed) || interpSpeed <= 0f)
                ? 1f
                : (float)(1.0 - Math.Exp(-(double)interpSpeed * dtSeconds));

            if (float.IsNaN(alpha) || alpha < 0f) alpha = 0f;
            if (alpha > 1f) alpha = 1f;

            SimVector3 nextPos = SimVector3.Lerp(currentPosition, target.UnityPosition, alpha);
            float yawDelta = AxisConverterCore.ShortestAngleDeltaDegrees(currentYawDegrees, target.UnityYawDegrees);
            float nextYaw = currentYawDegrees + (yawDelta * alpha);

            return (nextPos, nextYaw);
        }

        /// <summary>
        /// Computes the physics-mode Rigidbody target position/yaw, preserving the Rigidbody's current Y elevation
        /// so gravity and floor collisions stay stable.
        /// </summary>
        public static (SimVector3 movePosition, float moveYawDegrees) ComputePhysicsMoveTarget(
            SimVector3 currentBodyPosition,
            RobotPoseTarget target,
            bool lockFloorY = true)
        {
            float y = lockFloorY ? currentBodyPosition.Y : target.UnityPosition.Y;
            var movePos = new SimVector3(target.UnityPosition.X, y, target.UnityPosition.Z);
            return (movePos, target.UnityYawDegrees);
        }

        /// <summary>
        /// Computes a bounded linear velocity vector to drive a non-kinematic Rigidbody toward the NT4 target pose
        /// while still yielding naturally to solid wall collisions and pushing 5 kg game pieces.
        /// </summary>
        public static SimVector3 ComputePhysicsDriveVelocity(
            SimVector3 currentBodyPosition,
            RobotPoseTarget target,
            float fixedDtSeconds,
            float maxSpeedMetersPerSec = 6.0f)
        {
            if (float.IsNaN(fixedDtSeconds) || float.IsInfinity(fixedDtSeconds) || fixedDtSeconds <= 0f)
                return SimVector3.Zero;
            if (float.IsNaN(maxSpeedMetersPerSec) || float.IsInfinity(maxSpeedMetersPerSec) || maxSpeedMetersPerSec <= 0f)
                return SimVector3.Zero;

            var delta = new SimVector3(
                target.UnityPosition.X - currentBodyPosition.X,
                0f,
                target.UnityPosition.Z - currentBodyPosition.Z);

            SimVector3 vel = delta / fixedDtSeconds;
            float speed = vel.Magnitude;
            if (float.IsNaN(speed) || float.IsInfinity(speed))
            {
                return SimVector3.Zero;
            }
            if (speed > maxSpeedMetersPerSec && speed > 1e-6f)
            {
                vel = vel * (maxSpeedMetersPerSec / speed);
            }
            return vel;
        }

        /// <summary>
        /// Accumulates wheel roll angle in degrees around local +X axle and wraps cleanly to [0, 360).
        /// </summary>
        public static float AccumulateWheelRollDegrees(
            float currentRollDegrees,
            double speedMetersPerSec,
            double wheelRadiusMeters,
            double dtSeconds)
        {
            float deltaDeg = AxisConverterCore.WheelRollDeltaDegrees(speedMetersPerSec, wheelRadiusMeters, dtSeconds);
            float next = (currentRollDegrees + deltaDeg) % 360f;
            if (next < 0f) next += 360f;
            return next;
        }

        public static string ToNtModeString(SimInteractionMode mode)
            => mode == SimInteractionMode.PhysicsInteraction ? "physics" : "visual";

        public static SimInteractionMode ParseNtModeString(string mode)
            => string.Equals(mode, "physics", StringComparison.OrdinalIgnoreCase)
                ? SimInteractionMode.PhysicsInteraction
                : SimInteractionMode.VisualOnly;
    }
}
