using System;
using FrcSim.Core;
using UnityEngine;

namespace FrcSim
{
    /// <summary>
    /// Bridges 50 Hz WPILib NT4 robot pose and module states into Unity.
    /// - Visual-Only Mode: smooth exponential lerp/slerp directly on robotVisual; proxy collider disabled/trigger so game pieces are unaffected.
    /// - Physics-Interaction Mode: Rigidbody.MovePosition / MoveRotation in FixedUpdate so the robot physically pushes 5 kg game pieces and collides with field walls.
    /// </summary>
    public class RobotPoseBridge : MonoBehaviour
    {
        [Header("References")]
        public Transform robotVisual;
        public Transform robotProxy;
        public SwerveVisualizer swerveVisualizer;
        [Tooltip("Optional fallback if SwerveVisualizer is not assigned (Length 4: FL, FR, BL, BR).")]
        public Transform[] swerveModules;

        [Header("Simulation Mode")]
        public bool usePhysicsMode = false;
        public float interpSpeed = 12f;
        public float maxPhysicsDriveSpeedMps = 6.0f;
        public bool syncRemoteModeFromNt = true;

        public event Action<bool> PhysicsModeChanged;

        private Rigidbody m_proxyRb;
        private Collider[] m_proxyColliders;
        private RobotPoseTarget m_target;
        private bool m_hasTarget;
        private bool m_lastAppliedPhysicsMode;
        private string m_lastRemoteMode = "";

        public SimInteractionMode CurrentMode => usePhysicsMode
            ? SimInteractionMode.PhysicsInteraction
            : SimInteractionMode.VisualOnly;

        private void Start()
        {
            CacheProxyComponents();
            ApplyPhysicsModeState(usePhysicsMode);
        }

        public void CacheProxyComponents()
        {
            if (robotProxy != null)
            {
                m_proxyRb = robotProxy.GetComponent<Rigidbody>();
                m_proxyColliders = robotProxy.GetComponentsInChildren<Collider>(true);
            }
        }

        public void SetPhysicsMode(bool enabled)
        {
            bool changed = usePhysicsMode != enabled;
            usePhysicsMode = enabled;
            ApplyPhysicsModeState(enabled);
            if (changed)
            {
                PhysicsModeChanged?.Invoke(enabled);
            }
        }

        private void ApplyPhysicsModeState(bool physicsEnabled)
        {
            m_lastAppliedPhysicsMode = physicsEnabled;
            if (m_proxyRb == null && robotProxy != null)
            {
                CacheProxyComponents();
            }

            if (m_proxyRb != null)
            {
                // Zero linear/angular velocities BEFORE setting isKinematic = true to avoid Unity 2022.3 warnings.
                if (!physicsEnabled && !m_proxyRb.isKinematic)
                {
                    m_proxyRb.velocity = Vector3.zero;
                    m_proxyRb.angularVelocity = Vector3.zero;
                }

                // In Physics mode, non-kinematic Rigidbody with velocity-tracked drive interacts cleanly with
                // dynamic 5 kg game pieces and solid walls; in Visual-Only mode we set isKinematic=true and
                // colliders to trigger so it passes cleanly through field objects.
                m_proxyRb.isKinematic = !physicsEnabled;
                m_proxyRb.useGravity = physicsEnabled;
                m_proxyRb.collisionDetectionMode = physicsEnabled
                    ? CollisionDetectionMode.ContinuousDynamic
                    : CollisionDetectionMode.Discrete;
                m_proxyRb.constraints = RigidbodyConstraints.FreezeRotationX | RigidbodyConstraints.FreezeRotationZ;
            }

            if (m_proxyColliders != null)
            {
                for (int i = 0; i < m_proxyColliders.Length; i++)
                {
                    if (m_proxyColliders[i] != null)
                    {
                        m_proxyColliders[i].isTrigger = !physicsEnabled;
                    }
                }
            }
        }

        private void Update()
        {
            if (usePhysicsMode != m_lastAppliedPhysicsMode)
            {
                ApplyPhysicsModeState(usePhysicsMode);
            }

            var nt = NetworkTablesReader.Instance;
            if (nt == null || !nt.IsConnected()) return;

            if (syncRemoteModeFromNt)
            {
                string remoteMode = nt.GetMode();
                if (!string.IsNullOrEmpty(remoteMode) && !string.Equals(remoteMode, m_lastRemoteMode, System.StringComparison.OrdinalIgnoreCase))
                {
                    m_lastRemoteMode = remoteMode;
                    bool remotePhysics = PoseBridgeMath.ParseNtModeString(remoteMode) == SimInteractionMode.PhysicsInteraction;
                    if (remotePhysics != usePhysicsMode)
                    {
                        SetPhysicsMode(remotePhysics);
                    }
                }
            }

            m_target = PoseBridgeMath.ComputeTarget(
                nt.GetRobotX(),
                nt.GetRobotY(),
                nt.GetRobotHeadingDeg());
            m_hasTarget = true;

            if (swerveVisualizer != null)
            {
                swerveVisualizer.UpdateFromNetworkTables(nt, Time.deltaTime);
            }
            else if (swerveModules != null)
            {
                for (int i = 0; i < swerveModules.Length && i < 4; i++)
                {
                    if (swerveModules[i] != null)
                    {
                        float yaw = AxisConverter.WpiModuleAngleToUnity(nt.GetModuleAngle(i));
                        swerveModules[i].localRotation = Quaternion.Euler(0f, yaw, 0f);
                    }
                }
            }

            if (!usePhysicsMode && robotVisual != null)
            {
                var currentPos = new SimVector3(robotVisual.position.x, robotVisual.position.y, robotVisual.position.z);
                float currentYaw = robotVisual.eulerAngles.y;

                var (nextPos, nextYaw) = PoseBridgeMath.StepVisualPose(
                    currentPos,
                    currentYaw,
                    m_target,
                    interpSpeed,
                    Time.deltaTime);

                robotVisual.position = new Vector3(nextPos.X, nextPos.Y, nextPos.Z);
                robotVisual.rotation = Quaternion.Euler(0f, nextYaw, 0f);

                if (robotProxy != null)
                {
                    robotProxy.position = robotVisual.position;
                    robotProxy.rotation = robotVisual.rotation;
                }
            }
            else if (usePhysicsMode && robotVisual != null && robotProxy != null)
            {
                // Visual follows the physics-resolved proxy transform
                robotVisual.position = robotProxy.position;
                robotVisual.rotation = robotProxy.rotation;
            }
        }

        private void FixedUpdate()
        {
            if (!usePhysicsMode || !m_hasTarget || m_proxyRb == null || m_proxyRb.isKinematic) return;

            var bodyPos = new SimVector3(m_proxyRb.position.x, m_proxyRb.position.y, m_proxyRb.position.z);
            SimVector3 driveVel = PoseBridgeMath.ComputePhysicsDriveVelocity(
                bodyPos,
                m_target,
                Time.fixedDeltaTime,
                maxPhysicsDriveSpeedMps);

            m_proxyRb.velocity = new Vector3(driveVel.X, m_proxyRb.velocity.y, driveVel.Z);
            m_proxyRb.MoveRotation(Quaternion.Euler(0f, m_target.UnityYawDegrees, 0f));
        }
    }
}
