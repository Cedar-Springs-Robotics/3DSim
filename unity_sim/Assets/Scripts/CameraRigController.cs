using UnityEngine;

namespace FrcSim
{
    /// <summary>
    /// Manages all 8 FRC simulator cameras:
    /// - Keys 1-3: Red Alliance Stations (Left, Center, Right)
    /// - Keys 4-6: Blue Alliance Stations (Left, Center, Right)
    /// - Key R: Robot-Mounted First-Person POV
    /// - Key 0: Overhead Arena Camera
    /// </summary>
    public class CameraRigController : MonoBehaviour
    {
        [Header("Alliance Station Cameras (Keys 1-6)")]
        public Transform redLeft;
        public Transform redCenter;
        public Transform redRight;
        public Transform blueLeft;
        public Transform blueCenter;
        public Transform blueRight;

        [Header("Special Cameras (Keys R and 0)")]
        public Transform robotMounted;
        public Transform overhead;

        private Transform[] m_allianceRigs;
        private Camera m_activeCamera;
        private int m_activeIndex = 4; // Default: Blue Center (Key 5) facing +Z toward Red wall
        private bool m_robotMountedActive = false;
        private bool m_overheadActive = false;

        public string ActiveCameraName { get; private set; } = "Blue Center";
        public Camera ActiveCamera => m_activeCamera;

        private static readonly string[] s_allianceNames =
        {
            "1: Red Left",
            "2: Red Center",
            "3: Red Right",
            "4: Blue Left",
            "5: Blue Center",
            "6: Blue Right"
        };

        private void Start()
        {
            RefreshRigArray();
            SetCamera(m_activeIndex);
        }

        public void RefreshRigArray()
        {
            m_allianceRigs = new[] { redLeft, redCenter, redRight, blueLeft, blueCenter, blueRight };
        }

        private void Update()
        {
            for (int i = 0; i < 6; i++)
            {
                if (Input.GetKeyDown(KeyCode.Alpha1 + i) || Input.GetKeyDown(KeyCode.Keypad1 + i))
                {
                    SetCamera(i);
                }
            }

            if (Input.GetKeyDown(KeyCode.R))
            {
                ToggleRobotMounted();
            }

            if (Input.GetKeyDown(KeyCode.Alpha0) || Input.GetKeyDown(KeyCode.Keypad0))
            {
                SetOverhead();
            }
        }

        public void SetCamera(int index)
        {
            if (m_allianceRigs == null || m_allianceRigs.Length != 6)
            {
                RefreshRigArray();
            }

            if (index < 0 || index >= m_allianceRigs.Length || m_allianceRigs[index] == null)
            {
                return;
            }

            DisableAllCameras();
            m_activeIndex = index;
            m_robotMountedActive = false;
            m_overheadActive = false;
            ActiveCameraName = s_allianceNames[index];
            EnableCameraOnRig(m_allianceRigs[index]);
        }

        public void ToggleRobotMounted()
        {
            if (robotMounted == null) return;

            if (m_robotMountedActive)
            {
                SetCamera(m_activeIndex);
                return;
            }

            DisableAllCameras();
            m_robotMountedActive = true;
            m_overheadActive = false;
            ActiveCameraName = "R: Robot POV";
            EnableCameraOnRig(robotMounted);
        }

        public void SetOverhead()
        {
            if (overhead == null) return;

            DisableAllCameras();
            m_robotMountedActive = false;
            m_overheadActive = true;
            ActiveCameraName = "0: Overhead";
            EnableCameraOnRig(overhead);
        }

        private void EnableCameraOnRig(Transform rig)
        {
            if (rig == null) return;
            Camera cam = rig.GetComponentInChildren<Camera>(true);
            if (cam != null)
            {
                cam.enabled = true;
                m_activeCamera = cam;
            }
        }

        private void DisableAllCameras()
        {
            if (m_allianceRigs != null)
            {
                for (int i = 0; i < m_allianceRigs.Length; i++)
                {
                    DisableRigCamera(m_allianceRigs[i]);
                }
            }
            DisableRigCamera(robotMounted);
            DisableRigCamera(overhead);
        }

        private static void DisableRigCamera(Transform rig)
        {
            if (rig == null) return;
            Camera cam = rig.GetComponentInChildren<Camera>(true);
            if (cam != null)
            {
                cam.enabled = false;
            }
        }
    }
}
