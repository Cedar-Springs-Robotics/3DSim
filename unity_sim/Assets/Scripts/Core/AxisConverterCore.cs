using System;

namespace FrcSim.Core
{
    /// <summary>
    /// Locked coordinate conversion between WPILib (right-handed, X-forward, Y-left, Z-up, CCW+ heading)
    /// and Unity (left-handed, X-right, Y-up, Z-forward, CW+ yaw around +Y).
    ///
    /// Matches BUILD_SPEC Appendix:
    /// - WpiToUnity(wx, wy, wz = 0)  => (-wy, wz, wx)
    /// - WpiHeadingToUnity(deg)      => -deg
    /// - WpiModuleLocalToUnity(mx,my)=> (-my, 0, mx)
    /// - WpiModuleAngleToUnity(deg)  => -deg
    /// - Wheel roll around local +X  => +(speed / wheelRadius) * dt (radians)
    /// </summary>
    public static class AxisConverterCore
    {
        public const double FieldLengthMeters = 16.46;
        public const double FieldWidthMeters = 8.23;
        public const double DefaultWheelRadiusMeters = 0.0381; // 1.5 in radius (3 in REV MAXSwerve wheel matching wpi_robot & web_sim)

        /// <summary>
        /// Converts a WPILib field position (X forward, Y left, Z up) to Unity world coordinates (X right, Y up, Z forward).
        /// </summary>
        public static SimVector3 WpiToUnity(double wx, double wy, double wz = 0.0)
        {
            return new SimVector3((float)(-wy), (float)wz, (float)wx);
        }

        /// <summary>
        /// Inverse conversion from Unity world coordinates back to WPILib (wx, wy, wz).
        /// </summary>
        public static (double wx, double wy, double wz) UnityToWpi(SimVector3 unityPos)
        {
            return (unityPos.Z, -unityPos.X, unityPos.Y);
        }

        /// <summary>
        /// Converts WPILib heading in degrees (CCW positive) to Unity yaw in degrees (CW positive around +Y).
        /// </summary>
        public static float WpiHeadingToUnity(double headingDeg)
        {
            return (float)(-headingDeg);
        }

        /// <summary>
        /// Inverse conversion from Unity yaw in degrees back to WPILib heading in degrees (CCW positive).
        /// </summary>
        public static double UnityHeadingToWpi(float unityYawDeg)
        {
            return -(double)unityYawDeg;
        }

        /// <summary>
        /// Converts a swerve module's local robot-frame offset (mx forward, my left) into Unity local coordinates.
        /// </summary>
        public static SimVector3 WpiModuleLocalToUnity(double mx, double my, double mz = 0.0)
        {
            return new SimVector3((float)(-my), (float)mz, (float)mx);
        }

        /// <summary>
        /// Converts a swerve module steer angle in degrees (CCW positive in WPILib) to Unity local Y rotation degrees.
        /// </summary>
        public static float WpiModuleAngleToUnity(double angleDeg)
        {
            return (float)(-angleDeg);
        }

        /// <summary>
        /// Computes incremental wheel roll angle in radians around local +X axle for a forward wheel speed (m/s).
        /// In Unity's left-handed frame, moving toward +Z rotates the wheel positively around +X.
        /// </summary>
        public static double WheelRollDeltaRadians(double speedMetersPerSec, double wheelRadiusMeters, double dtSeconds)
        {
            if (double.IsNaN(wheelRadiusMeters) || double.IsInfinity(wheelRadiusMeters) || wheelRadiusMeters <= 0.0)
            {
                throw new ArgumentOutOfRangeException(nameof(wheelRadiusMeters), "Wheel radius must be finite and positive.");
            }
            if (double.IsNaN(speedMetersPerSec) || double.IsInfinity(speedMetersPerSec) ||
                double.IsNaN(dtSeconds) || double.IsInfinity(dtSeconds))
            {
                return 0.0;
            }
            return (speedMetersPerSec / wheelRadiusMeters) * dtSeconds;
        }

        /// <summary>
        /// Computes incremental wheel roll angle in degrees around local +X axle.
        /// </summary>
        public static float WheelRollDeltaDegrees(double speedMetersPerSec, double wheelRadiusMeters, double dtSeconds)
        {
            return (float)(WheelRollDeltaRadians(speedMetersPerSec, wheelRadiusMeters, dtSeconds) * (180.0 / Math.PI));
        }

        /// <summary>
        /// Normalizes an angle in degrees to the range (-180, 180].
        /// Returns 0.0 for NaN or Infinity inputs.
        /// </summary>
        public static double NormalizeAngleDegrees(double degrees)
        {
            if (double.IsNaN(degrees) || double.IsInfinity(degrees))
            {
                return 0.0;
            }
            double normalized = degrees % 360.0;
            if (normalized > 180.0) normalized -= 360.0;
            if (normalized <= -180.0) normalized += 360.0;
            return normalized;
        }

        /// <summary>
        /// Computes the signed shortest angular delta from currentDeg to targetDeg in (-180, 180].
        /// </summary>
        public static float ShortestAngleDeltaDegrees(float currentDeg, float targetDeg)
        {
            return (float)NormalizeAngleDegrees((double)targetDeg - currentDeg);
        }
    }
}
