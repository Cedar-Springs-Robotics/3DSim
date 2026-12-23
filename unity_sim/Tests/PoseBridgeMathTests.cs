using FrcSim.Core;
using Xunit;

namespace FrcSim.Tests
{
    public class PoseBridgeMathTests
    {
        [Fact]
        public void StepVisualPose_ConvergesSmoothlyAndWrapsShortestYaw()
        {
            var startPos = AxisConverterCore.WpiToUnity(2.0, 4.115, 0.0);
            var target = PoseBridgeMath.ComputeTarget(4.0, 5.115, -170.0); // Unity yaw = +170

            // Current yaw = -170 -> target +170 should move negatively (-20 deg total), NOT +340 deg
            var (pos1, yaw1) = PoseBridgeMath.StepVisualPose(startPos, -170f, target, interpSpeed: 10f, dtSeconds: 0.02f);

            Assert.True(pos1.Z > startPos.Z && pos1.Z < target.UnityPosition.Z);
            Assert.True(pos1.X < startPos.X && pos1.X > target.UnityPosition.X);
            Assert.True(yaw1 < -170f, $"Expected yaw to step negatively across wrap, got {yaw1}");

            // Simulate 1 second at 50 Hz -> converges tightly to target
            SimVector3 p = pos1;
            float y = yaw1;
            for (int i = 0; i < 50; i++)
            {
                (p, y) = PoseBridgeMath.StepVisualPose(p, y, target, interpSpeed: 12f, dtSeconds: 0.02f);
            }
            Assert.True(SimVector3.Distance(p, target.UnityPosition) < 0.01f);
            Assert.True(System.Math.Abs(AxisConverterCore.ShortestAngleDeltaDegrees(y, target.UnityYawDegrees)) < 0.1f);
        }

        [Fact]
        public void ComputePhysicsMoveTarget_PreservesFloorElevationWhenLocked()
        {
            var bodyPos = new SimVector3(-4.115f, 0.18f, 2.0f);
            var target = PoseBridgeMath.ComputeTarget(5.0, 3.0, 45.0, wz: 0.0);

            var (movePos, moveYaw) = PoseBridgeMath.ComputePhysicsMoveTarget(bodyPos, target, lockFloorY: true);
            Assert.Equal(-3.0f, movePos.X, 4);
            Assert.Equal(0.18f, movePos.Y, 4);
            Assert.Equal(5.0f, movePos.Z, 4);
            Assert.Equal(-45f, moveYaw, 4);
        }

        [Fact]
        public void ComputePhysicsDriveVelocity_ClampsExcessiveTeleportJump()
        {
            var bodyPos = new SimVector3(0f, 0f, 0f);
            var target = PoseBridgeMath.ComputeTarget(10.0, 0.0, 0.0); // 10 m jump in 1 fixed step
            var vel = PoseBridgeMath.ComputePhysicsDriveVelocity(bodyPos, target, fixedDtSeconds: 0.02f, maxSpeedMetersPerSec: 6.0f);

            Assert.Equal(6.0f, vel.Magnitude, 3);
            Assert.Equal(6.0f, vel.Z, 3);
        }

        [Fact]
        public void AccumulateWheelRollDegrees_WrapsBetween0And360()
        {
            double radius = 0.0508;
            double fullRevPerSec = 2.0 * System.Math.PI * radius;

            float roll = 350f;
            roll = PoseBridgeMath.AccumulateWheelRollDegrees(roll, fullRevPerSec, radius, 0.1); // +36 deg -> 386 -> 26
            Assert.Equal(26f, roll, 1);

            roll = PoseBridgeMath.AccumulateWheelRollDegrees(roll, -fullRevPerSec, radius, 0.1); // -36 deg -> -10 -> 350
            Assert.Equal(350f, roll, 1);
        }

        [Fact]
        public void ModeStringRoundTrip_MatchesContract()
        {
            Assert.Equal("visual", PoseBridgeMath.ToNtModeString(SimInteractionMode.VisualOnly));
            Assert.Equal("physics", PoseBridgeMath.ToNtModeString(SimInteractionMode.PhysicsInteraction));
            Assert.Equal(SimInteractionMode.PhysicsInteraction, PoseBridgeMath.ParseNtModeString("physics"));
            Assert.Equal(SimInteractionMode.VisualOnly, PoseBridgeMath.ParseNtModeString("visual"));
        }
    }
}
