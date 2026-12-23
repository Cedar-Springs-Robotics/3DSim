using System;
using FrcSim.Core;
using Xunit;

namespace FrcSim.Tests
{
    public class AxisConverterTests
    {
        [Fact]
        public void DriveForward_PositiveWpiX_MapsToPositiveUnityZ()
        {
            SimVector3 unity = AxisConverterCore.WpiToUnity(wx: 3.5, wy: 0.0, wz: 0.0);
            Assert.Equal(0f, unity.X, 4);
            Assert.Equal(0f, unity.Y, 4);
            Assert.Equal(3.5f, unity.Z, 4);
        }

        [Fact]
        public void StrafeLeft_PositiveWpiY_MapsToNegativeUnityX()
        {
            SimVector3 unity = AxisConverterCore.WpiToUnity(wx: 0.0, wy: 2.25, wz: 0.0);
            Assert.Equal(-2.25f, unity.X, 4);
            Assert.Equal(0f, unity.Y, 4);
            Assert.Equal(0f, unity.Z, 4);
        }

        [Fact]
        public void Elevation_PositiveWpiZ_MapsToPositiveUnityY()
        {
            SimVector3 unity = AxisConverterCore.WpiToUnity(wx: 2.0, wy: 4.115, wz: 1.65);
            Assert.Equal(-4.115f, unity.X, 3);
            Assert.Equal(1.65f, unity.Y, 3);
            Assert.Equal(2.0f, unity.Z, 3);
        }

        [Fact]
        public void UnityToWpi_InverseRoundTrip_MatchesOriginal()
        {
            SimVector3 unity = AxisConverterCore.WpiToUnity(8.23, 4.115, 0.75);
            var (wx, wy, wz) = AxisConverterCore.UnityToWpi(unity);
            Assert.Equal(8.23, wx, 3);
            Assert.Equal(4.115, wy, 3);
            Assert.Equal(0.75, wz, 3);
        }

        [Fact]
        public void HeadingCcwPositive_MapsToNegativeUnityYaw()
        {
            // WPILib +90 deg CCW -> Unity -90 deg (since Unity +Y rotation is CW from above)
            Assert.Equal(-90f, AxisConverterCore.WpiHeadingToUnity(90.0), 4);
            // WPILib -45 deg CW -> Unity +45 deg
            Assert.Equal(45f, AxisConverterCore.WpiHeadingToUnity(-45.0), 4);
            // Inverse round-trip
            Assert.Equal(135.0, AxisConverterCore.UnityHeadingToWpi(AxisConverterCore.WpiHeadingToUnity(135.0)), 4);
        }

        [Fact]
        public void SwerveModuleLocations_MatchLockedWpiToUnityMapping()
        {
            // 0=FL (+0.35, +0.35) -> Unity (-0.35, 0, +0.35)
            SimVector3 fl = AxisConverterCore.WpiModuleLocalToUnity(0.35, 0.35);
            Assert.Equal(new SimVector3(-0.35f, 0f, 0.35f), fl);

            // 1=FR (+0.35, -0.35) -> Unity (+0.35, 0, +0.35)
            SimVector3 fr = AxisConverterCore.WpiModuleLocalToUnity(0.35, -0.35);
            Assert.Equal(new SimVector3(0.35f, 0f, 0.35f), fr);

            // 2=BL (-0.35, +0.35) -> Unity (-0.35, 0, -0.35)
            SimVector3 bl = AxisConverterCore.WpiModuleLocalToUnity(-0.35, 0.35);
            Assert.Equal(new SimVector3(-0.35f, 0f, -0.35f), bl);

            // 3=BR (-0.35, -0.35) -> Unity (+0.35, 0, -0.35)
            SimVector3 br = AxisConverterCore.WpiModuleLocalToUnity(-0.35, -0.35);
            Assert.Equal(new SimVector3(0.35f, 0f, -0.35f), br);
        }

        [Fact]
        public void ModuleSteerAngle_NegatesSignForUnityY()
        {
            Assert.Equal(-30f, AxisConverterCore.WpiModuleAngleToUnity(30.0), 4);
            Assert.Equal(60f, AxisConverterCore.WpiModuleAngleToUnity(-60.0), 4);
        }

        [Fact]
        public void WheelRollDelta_ForwardSpeedProducesPositiveRollAroundLocalX()
        {
            double radius = 0.0508;
            double speed = 2.0 * Math.PI * radius; // 1 full revolution per second
            double rad = AxisConverterCore.WheelRollDeltaRadians(speed, radius, 0.5);
            float deg = AxisConverterCore.WheelRollDeltaDegrees(speed, radius, 0.5);

            Assert.Equal(Math.PI, rad, 5);
            Assert.Equal(180f, deg, 3);

            // Reverse speed produces negative roll
            float revDeg = AxisConverterCore.WheelRollDeltaDegrees(-speed, radius, 0.25);
            Assert.Equal(-90f, revDeg, 3);
        }

        [Fact]
        public void ShortestAngleDelta_WrapsAcross180Boundary()
        {
            Assert.Equal(20f, AxisConverterCore.ShortestAngleDeltaDegrees(170f, -170f), 3);
            Assert.Equal(-20f, AxisConverterCore.ShortestAngleDeltaDegrees(-170f, 170f), 3);
        }

        [Fact]
        public void DefaultWheelRadius_MatchesRevMaxSwerveThreeInchWheel()
        {
            Assert.Equal(0.0381, AxisConverterCore.DefaultWheelRadiusMeters, 6);
        }

        [Fact]
        public void MathPrimitives_GuardAgainstNaNAndInfinity()
        {
            Assert.Equal(0.0, AxisConverterCore.NormalizeAngleDegrees(double.NaN), 6);
            Assert.Equal(0.0, AxisConverterCore.NormalizeAngleDegrees(double.PositiveInfinity), 6);
            Assert.Equal(0.0, AxisConverterCore.NormalizeAngleDegrees(double.NegativeInfinity), 6);

            Assert.Equal(0.0, AxisConverterCore.WheelRollDeltaRadians(double.NaN, 0.0381, 0.02), 6);
            Assert.Equal(0.0, AxisConverterCore.WheelRollDeltaRadians(2.0, 0.0381, double.PositiveInfinity), 6);
            Assert.Throws<ArgumentOutOfRangeException>(() => AxisConverterCore.WheelRollDeltaRadians(1.0, double.NaN, 0.02));
            Assert.Throws<ArgumentOutOfRangeException>(() => AxisConverterCore.WheelRollDeltaRadians(1.0, double.PositiveInfinity, 0.02));

            var a = new SimVector3(1f, 2f, 3f);
            var b = new SimVector3(5f, 6f, 7f);
            Assert.Equal(a, SimVector3.Lerp(a, b, float.NaN));
            Assert.Equal(a, SimVector3.Lerp(a, b, float.NegativeInfinity));
            Assert.Equal(b, SimVector3.Lerp(a, b, float.PositiveInfinity));
        }
    }
}
