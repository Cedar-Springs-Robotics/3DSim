using FrcSim.Core;
using UnityEngine;

namespace FrcSim
{
    /// <summary>
    /// Thin Unity facade delegating all coordinate conversions to pure-C# AxisConverterCore.
    /// Locked mapping: WPILib (X-fwd, Y-left, Z-up, CCW+) -> Unity (X-right, Y-up, Z-fwd, CW+).
    /// </summary>
    public static class AxisConverter
    {
        public static Vector3 WpiToUnity(double wx, double wy, double wz = 0.0)
        {
            SimVector3 v = AxisConverterCore.WpiToUnity(wx, wy, wz);
            return new Vector3(v.X, v.Y, v.Z);
        }

        public static (double wx, double wy, double wz) UnityToWpi(Vector3 unityPos)
        {
            return AxisConverterCore.UnityToWpi(new SimVector3(unityPos.x, unityPos.y, unityPos.z));
        }

        public static float WpiHeadingToUnity(double headingDeg)
        {
            return AxisConverterCore.WpiHeadingToUnity(headingDeg);
        }

        public static Quaternion WpiHeadingToUnityRotation(double headingDeg)
        {
            return Quaternion.Euler(0f, AxisConverterCore.WpiHeadingToUnity(headingDeg), 0f);
        }

        public static Vector3 WpiModuleLocalToUnity(double mx, double my, double mz = 0.0)
        {
            SimVector3 v = AxisConverterCore.WpiModuleLocalToUnity(mx, my, mz);
            return new Vector3(v.X, v.Y, v.Z);
        }

        public static float WpiModuleAngleToUnity(double angleDeg)
        {
            return AxisConverterCore.WpiModuleAngleToUnity(angleDeg);
        }

        public static float WheelRollDeltaDegrees(double speedMetersPerSec, double wheelRadiusMeters, double dtSeconds)
        {
            return AxisConverterCore.WheelRollDeltaDegrees(speedMetersPerSec, wheelRadiusMeters, dtSeconds);
        }
    }
}
