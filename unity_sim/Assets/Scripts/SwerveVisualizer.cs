using FrcSim.Core;
using UnityEngine;

namespace FrcSim
{
    /// <summary>
    /// Animates 4 independently steering MAXSwerve yokes (around local +Y)
    /// and spinning wheel meshes (around local +X) from NT4 module states.
    /// Module order: 0=FL, 1=FR, 2=BL, 3=BR.
    /// </summary>
    public class SwerveVisualizer : MonoBehaviour
    {
        [Header("Swerve Module Transforms (Length 4: FL, FR, BL, BR)")]
        public Transform[] steerYokes = new Transform[4];
        public Transform[] wheelMeshes = new Transform[4];

        [Header("Wheel Geometry")]
        [Tooltip("Wheel radius in meters (0.0508 m = 2 in radius per BUILD_SPEC; 0.0381 m = 3 in REV MAXSwerve wheel)")]
        public float wheelRadiusMeters = (float)AxisConverterCore.DefaultWheelRadiusMeters;

        private readonly float[] m_wheelRollDegrees = new float[4];

        private void Awake()
        {
            AutoDiscoverWheels();
        }

        /// <summary>
        /// If wheelMeshes entries are unassigned, searches each steerYoke for a child named "Wheel".
        /// </summary>
        public void AutoDiscoverWheels()
        {
            if (steerYokes == null) return;
            if (wheelMeshes == null || wheelMeshes.Length != steerYokes.Length)
            {
                wheelMeshes = new Transform[steerYokes.Length];
            }

            for (int i = 0; i < steerYokes.Length; i++)
            {
                if (wheelMeshes[i] == null && steerYokes[i] != null)
                {
                    Transform found = steerYokes[i].Find("Wheel");
                    if (found != null)
                    {
                        wheelMeshes[i] = found;
                    }
                }
            }
        }

        /// <summary>
        /// Updates a single swerve module's steer angle (WPILib degrees, CCW+) and wheel speed (m/s).
        /// </summary>
        public void UpdateModule(int index, double wpiSteerAngleDeg, double wheelSpeedMetersPerSec, float dt)
        {
            if (index < 0 || index >= 4) return;

            if (steerYokes != null && index < steerYokes.Length && steerYokes[index] != null)
            {
                float unityYaw = AxisConverter.WpiModuleAngleToUnity(wpiSteerAngleDeg);
                steerYokes[index].localRotation = Quaternion.Euler(0f, unityYaw, 0f);
            }

            if (wheelMeshes != null && index < wheelMeshes.Length && wheelMeshes[index] != null && wheelRadiusMeters > 0.001f)
            {
                m_wheelRollDegrees[index] = PoseBridgeMath.AccumulateWheelRollDegrees(
                    m_wheelRollDegrees[index],
                    wheelSpeedMetersPerSec,
                    wheelRadiusMeters,
                    dt);
                wheelMeshes[index].localRotation = Quaternion.Euler(m_wheelRollDegrees[index], 0f, 0f);
            }
        }

        /// <summary>
        /// Pulls all 4 module states from NetworkTablesReader and animates yokes & wheels.
        /// </summary>
        public void UpdateFromNetworkTables(NetworkTablesReader nt, float dt)
        {
            if (nt == null) return;
            for (int i = 0; i < 4; i++)
            {
                UpdateModule(i, nt.GetModuleAngle(i), nt.GetModuleSpeed(i), dt);
            }
        }
    }
}
