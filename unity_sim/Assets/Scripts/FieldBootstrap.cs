using System.Collections.Generic;
using FrcSim.Core;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace FrcSim
{
    /// <summary>
    /// Procedural bootstrapper so MainField.unity runs out-of-the-box in Unity 2022.3 LTS
    /// without requiring manual Inspector wiring.
    /// Builds:
    /// - Full-scale 16.46 m x 8.23 m FRC field with perimeter walls & colliders (locked WpiToUnity coordinates)
    /// - Dynamic 5 kg game pieces near starting zone & midfield for Physics-Interaction testing
    /// - Default MAXSwerve Robot_Root (Robot_Visual + Robot_Proxy + 4 animated SwerveModules)
    /// - All 8 cameras (Red 1-3, Blue 4-6, Robot POV [R], Overhead [0])
    /// - On-screen HUD & ModeToggle button [P]
    /// </summary>
    public class FieldBootstrap : MonoBehaviour
    {
        [Header("Optional Pre-Bound Scene References (auto-created if null)")]
        public RobotPoseBridge robotPoseBridge;
        public CameraRigController cameraRigController;
        public ModeToggle modeToggle;
        public TrainingScenarioController trainingScenarioController;
        public MatchAutonController matchAutonController;

        [Header("Field & Physics Settings")]
        public float gamePieceMassKg = 5.0f;
        public bool buildHudCanvas = true;

        private Text m_hudStatusText;
        private readonly HashSet<Material> m_ownedMaterials = new HashSet<Material>();

        private void OnDestroy()
        {
            foreach (Material mat in m_ownedMaterials)
            {
                if (mat != null)
                {
                    Destroy(mat);
                }
            }
            m_ownedMaterials.Clear();
        }

        private void Awake()
        {
            EnsureNetworkTablesReader();
            BuildFieldGeometry();
            SpawnGamePieces();
            EnsureRobotRig();
            EnsureCameraRig();
            if (buildHudCanvas)
            {
                EnsureHudCanvas();
            }
            EnsureTrainingController();
            EnsureMatchAutonController();
        }

        private void Update()
        {
            if (m_hudStatusText == null) return;

            var nt = NetworkTablesReader.Instance;
            bool connected = nt != null && nt.IsConnected();
            string status = connected
                ? $"NT4 LIVE ({nt.UpdatesPerSecond:F0} Hz)"
                : $"NT4 DISCONNECTED ({nt?.ServerUri})";

            double wx = nt?.GetRobotX() ?? 0.0;
            double wy = nt?.GetRobotY() ?? 0.0;
            double hdg = nt?.GetRobotHeadingDeg() ?? 0.0;
            string cam = cameraRigController != null ? cameraRigController.ActiveCameraName : "N/A";
            string mode = robotPoseBridge != null && robotPoseBridge.usePhysicsMode ? "PHYSICS" : "VISUAL ONLY";
            string driveMode = DriveModeUtil.GetDisplayName(nt != null ? nt.GetDriveModeEnum() : DriveMode.SwerveField);

            m_hudStatusText.text =
                $"{status} | Mode [P]: {mode} | Drive [G]: {driveMode} | Cam [1-6/R/0]: {cam}\n" +
                $"Pose (WPI): X={wx:F2} m  Y={wy:F2} m  Hdg={hdg:F1} deg | M=Match/Auton  Z/X/C/Space=Score  T=Training  Backspace=Reset";
        }

        private void EnsureNetworkTablesReader()
        {
            if (FindObjectOfType<NetworkTablesReader>() == null)
            {
                var go = new GameObject("NetworkTablesReader");
                go.AddComponent<NetworkTablesReader>();
            }
        }

        private void BuildFieldGeometry()
        {
            if (GameObject.Find("FRC_Field_Root") != null) return;

            var root = new GameObject("FRC_Field_Root");
            float L = (float)AxisConverterCore.FieldLengthMeters; // 16.46 m along +Z
            float W = (float)AxisConverterCore.FieldWidthMeters;  // 8.23 m along -X ([-W, 0])

            // Field carpet: X in [-8.23, 0], Z in [0, 16.46]
            var floor = GameObject.CreatePrimitive(PrimitiveType.Cube);
            floor.name = "FieldCarpet";
            floor.transform.SetParent(root.transform, false);
            floor.transform.position = new Vector3(-W * 0.5f, -0.05f, L * 0.5f);
            floor.transform.localScale = new Vector3(W, 0.1f, L);
            SetColor(floor, new Color(0.18f, 0.21f, 0.25f));

            // Center line
            var centerLine = GameObject.CreatePrimitive(PrimitiveType.Cube);
            centerLine.name = "CenterLine";
            centerLine.transform.SetParent(root.transform, false);
            centerLine.transform.position = new Vector3(-W * 0.5f, 0.002f, L * 0.5f);
            centerLine.transform.localScale = new Vector3(W - 0.1f, 0.004f, 0.08f);
            Destroy(centerLine.GetComponent<Collider>());
            SetColor(centerLine, Color.white);

            // Perimeter walls (height 0.95 m, thickness 0.15 m)
            float wallH = 0.95f;
            float wallT = 0.15f;

            CreateWall(root.transform, "BlueAllianceWall", new Vector3(-W * 0.5f, wallH * 0.5f, -wallT * 0.5f), new Vector3(W + wallT * 2f, wallH, wallT), new Color(0.12f, 0.35f, 0.85f));
            CreateWall(root.transform, "RedAllianceWall", new Vector3(-W * 0.5f, wallH * 0.5f, L + wallT * 0.5f), new Vector3(W + wallT * 2f, wallH, wallT), new Color(0.85f, 0.15f, 0.15f));
            CreateWall(root.transform, "RightGuardrail", new Vector3(wallT * 0.5f, wallH * 0.5f, L * 0.5f), new Vector3(wallT, wallH, L), new Color(0.35f, 0.38f, 0.42f));
            CreateWall(root.transform, "LeftGuardrail", new Vector3(-W - wallT * 0.5f, wallH * 0.5f, L * 0.5f), new Vector3(wallT, wallH, L), new Color(0.35f, 0.38f, 0.42f));
        }

        private void SpawnGamePieces()
        {
            if (GameObject.Find("GamePieces_Root") != null) return;

            var root = new GameObject("GamePieces_Root");
            // WPILib coordinates (wx, wy) near default start (2.0, 4.115) and midfield
            var coords = new[]
            {
                (3.4, 4.115),
                (4.2, 3.30),
                (4.2, 4.93),
                (8.23, 2.50),
                (8.23, 4.115),
                (8.23, 5.73)
            };

            for (int i = 0; i < coords.Length; i++)
            {
                var piece = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                piece.name = $"GamePiece_{i}";
                piece.transform.SetParent(root.transform, false);
                Vector3 pos = AxisConverter.WpiToUnity(coords[i].Item1, coords[i].Item2, 0.12);
                piece.transform.position = pos;
                piece.transform.localScale = new Vector3(0.36f, 0.08f, 0.36f);
                SetColor(piece, new Color(0.98f, 0.44f, 0.08f)); // High-visibility FRC orange

                var rb = piece.AddComponent<Rigidbody>();
                rb.mass = gamePieceMassKg;
                rb.drag = 1.2f;
                rb.angularDrag = 1.0f;
            }
        }

        private void EnsureRobotRig()
        {
            if (robotPoseBridge == null)
            {
                robotPoseBridge = FindObjectOfType<RobotPoseBridge>();
            }

            GameObject robotRoot;
            if (robotPoseBridge == null)
            {
                robotRoot = new GameObject("Robot_Root");
                robotPoseBridge = robotRoot.AddComponent<RobotPoseBridge>();
            }
            else
            {
                robotRoot = robotPoseBridge.gameObject;
            }

            Vector3 startPos = AxisConverter.WpiToUnity(2.0, 4.115, 0.0);

            if (robotPoseBridge.robotProxy == null)
            {
                var proxy = new GameObject("Robot_Proxy");
                proxy.transform.SetParent(robotRoot.transform, false);
                proxy.transform.position = startPos;

                var box = proxy.AddComponent<BoxCollider>();
                box.center = new Vector3(0f, 0.22f, 0f);
                box.size = new Vector3(0.86f, 0.36f, 0.86f);

                var rb = proxy.AddComponent<Rigidbody>();
                rb.mass = 55.0f; // Typical 120 lb FRC robot
                rb.isKinematic = !robotPoseBridge.usePhysicsMode;

                robotPoseBridge.robotProxy = proxy.transform;
            }

            if (robotPoseBridge.robotVisual == null)
            {
                var visual = new GameObject("Robot_Visual");
                visual.transform.SetParent(robotRoot.transform, false);
                visual.transform.position = startPos;

                // Chassis plate
                var chassis = GameObject.CreatePrimitive(PrimitiveType.Cube);
                chassis.name = "Chassis";
                chassis.transform.SetParent(visual.transform, false);
                chassis.transform.localPosition = new Vector3(0f, 0.14f, 0f);
                chassis.transform.localScale = new Vector3(0.72f, 0.12f, 0.72f);
                Destroy(chassis.GetComponent<Collider>());
                SetColor(chassis, new Color(0.75f, 0.78f, 0.82f));

                // Bumpers
                var bumper = GameObject.CreatePrimitive(PrimitiveType.Cube);
                bumper.name = "Bumpers";
                bumper.transform.SetParent(visual.transform, false);
                bumper.transform.localPosition = new Vector3(0f, 0.13f, 0f);
                bumper.transform.localScale = new Vector3(0.86f, 0.14f, 0.86f);
                Destroy(bumper.GetComponent<Collider>());
                SetColor(bumper, new Color(0.15f, 0.38f, 0.88f));

                // Forward direction indicator (+Z)
                var arrow = GameObject.CreatePrimitive(PrimitiveType.Cube);
                arrow.name = "ForwardIndicator";
                arrow.transform.SetParent(visual.transform, false);
                arrow.transform.localPosition = new Vector3(0f, 0.22f, 0.26f);
                arrow.transform.localScale = new Vector3(0.14f, 0.03f, 0.28f);
                Destroy(arrow.GetComponent<Collider>());
                SetColor(arrow, new Color(0.95f, 0.82f, 0.12f));

                // 4 Swerve modules
                var swerveVis = visual.AddComponent<SwerveVisualizer>();
                double wheelRadius = AxisConverterCore.DefaultWheelRadiusMeters;
                float wheelDiameter = (float)(wheelRadius * 2.0);
                var locations = PoseBridgeMath.GetDefaultModuleLocationsUnity(wheelRadius);
                swerveVis.wheelRadiusMeters = (float)wheelRadius;
                swerveVis.steerYokes = new Transform[4];
                swerveVis.wheelMeshes = new Transform[4];

                for (int i = 0; i < 4; i++)
                {
                    var yoke = new GameObject($"Module{i}_Yoke");
                    yoke.transform.SetParent(visual.transform, false);
                    yoke.transform.localPosition = new Vector3(locations[i].X, locations[i].Y, locations[i].Z);

                    // WheelHub rotates around its local +X axle while its child cylinder stays aligned along +X
                    var wheelHub = new GameObject("WheelHub");
                    wheelHub.transform.SetParent(yoke.transform, false);
                    wheelHub.transform.localPosition = Vector3.zero;
                    wheelHub.transform.localRotation = Quaternion.identity;

                    var wheel = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                    wheel.name = "Wheel";
                    wheel.transform.SetParent(wheelHub.transform, false);
                    wheel.transform.localPosition = Vector3.zero;
                    // Align cylinder axis with local +X axle
                    wheel.transform.localRotation = Quaternion.Euler(0f, 0f, 90f);
                    wheel.transform.localScale = new Vector3(wheelDiameter, 0.025f, wheelDiameter);
                    Destroy(wheel.GetComponent<Collider>());
                    SetColor(wheel, new Color(0.12f, 0.12f, 0.14f));

                    swerveVis.steerYokes[i] = yoke.transform;
                    swerveVis.wheelMeshes[i] = wheelHub.transform;
                }

                swerveVis.CaptureWheelBaseRotations();

                // Runtime GLB loader ready for Fusion 360 / Onshape CAD override
                var loader = visual.AddComponent<RuntimeGlbLoader>();
                loader.visualContainer = visual.transform;

                robotPoseBridge.robotVisual = visual.transform;
                robotPoseBridge.swerveVisualizer = swerveVis;
                robotPoseBridge.swerveModules = swerveVis.steerYokes;
            }

            robotPoseBridge.CacheProxyComponents();
        }

        private void EnsureCameraRig()
        {
            if (cameraRigController == null)
            {
                cameraRigController = FindObjectOfType<CameraRigController>();
            }

            GameObject rigRoot;
            if (cameraRigController == null)
            {
                rigRoot = new GameObject("CameraRig");
                cameraRigController = rigRoot.AddComponent<CameraRigController>();
            }
            else
            {
                rigRoot = cameraRigController.gameObject;
            }

            Vector3 fieldCenter = AxisConverter.WpiToUnity(8.23, 4.115, 0.5);

            // Red Alliance stations (behind wx = 16.46 -> Z = 16.46, looking toward -Z)
            if (cameraRigController.redLeft == null)
                cameraRigController.redLeft = CreateStationCamera(rigRoot.transform, "RedLeft_Cam", AxisConverter.WpiToUnity(17.6, 1.8, 1.65), fieldCenter);
            if (cameraRigController.redCenter == null)
                cameraRigController.redCenter = CreateStationCamera(rigRoot.transform, "RedCenter_Cam", AxisConverter.WpiToUnity(17.6, 4.115, 1.65), fieldCenter);
            if (cameraRigController.redRight == null)
                cameraRigController.redRight = CreateStationCamera(rigRoot.transform, "RedRight_Cam", AxisConverter.WpiToUnity(17.6, 6.4, 1.65), fieldCenter);

            // Blue Alliance stations (behind wx = 0 -> Z = 0, looking toward +Z)
            if (cameraRigController.blueLeft == null)
                cameraRigController.blueLeft = CreateStationCamera(rigRoot.transform, "BlueLeft_Cam", AxisConverter.WpiToUnity(-1.15, 6.4, 1.65), fieldCenter);
            if (cameraRigController.blueCenter == null)
                cameraRigController.blueCenter = CreateStationCamera(rigRoot.transform, "BlueCenter_Cam", AxisConverter.WpiToUnity(-1.15, 4.115, 1.65), fieldCenter);
            if (cameraRigController.blueRight == null)
                cameraRigController.blueRight = CreateStationCamera(rigRoot.transform, "BlueRight_Cam", AxisConverter.WpiToUnity(-1.15, 1.8, 1.65), fieldCenter);

            // Overhead camera
            if (cameraRigController.overhead == null)
                cameraRigController.overhead = CreateStationCamera(rigRoot.transform, "Overhead_Cam", AxisConverter.WpiToUnity(8.23, 4.115, 14.5), AxisConverter.WpiToUnity(8.23, 4.115, 0.0));

            // Robot-mounted camera
            if (cameraRigController.robotMounted == null && robotPoseBridge != null && robotPoseBridge.robotVisual != null)
            {
                var mounted = new GameObject("RobotMounted_Cam");
                mounted.transform.SetParent(robotPoseBridge.robotVisual, false);
                mounted.transform.localPosition = new Vector3(0f, 0.55f, 0.15f);
                mounted.transform.localRotation = Quaternion.Euler(10f, 0f, 0f);
                var cam = mounted.AddComponent<Camera>();
                cam.fieldOfView = 72f;
                cam.enabled = false;
                cameraRigController.robotMounted = mounted.transform;
            }

            cameraRigController.RefreshRigArray();
        }

        private void EnsureHudCanvas()
        {
            EnsureEventSystem();
            if (GameObject.Find("SimHudCanvas") != null) return;

            var canvasGo = new GameObject("SimHudCanvas");
            var canvas = canvasGo.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvasGo.AddComponent<CanvasScaler>();
            canvasGo.AddComponent<GraphicRaycaster>();

            // Status bar panel
            var panelGo = new GameObject("HudPanel");
            panelGo.transform.SetParent(canvasGo.transform, false);
            var panelImg = panelGo.AddComponent<Image>();
            panelImg.color = new Color(0.06f, 0.08f, 0.12f, 0.78f);
            var panelRt = panelGo.GetComponent<RectTransform>();
            panelRt.anchorMin = new Vector2(0f, 1f);
            panelRt.anchorMax = new Vector2(1f, 1f);
            panelRt.pivot = new Vector2(0.5f, 1f);
            panelRt.anchoredPosition = Vector2.zero;
            panelRt.sizeDelta = new Vector2(0f, 64f);

            var textGo = new GameObject("HudText");
            textGo.transform.SetParent(panelGo.transform, false);
            m_hudStatusText = textGo.AddComponent<Text>();
            m_hudStatusText.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            m_hudStatusText.fontSize = 14;
            m_hudStatusText.color = Color.white;
            m_hudStatusText.alignment = TextAnchor.MiddleLeft;
            var textRt = textGo.GetComponent<RectTransform>();
            textRt.anchorMin = Vector2.zero;
            textRt.anchorMax = Vector2.one;
            textRt.offsetMin = new Vector2(16f, 4f);
            textRt.offsetMax = new Vector2(-240f, -4f);

            // Mode toggle button
            var btnGo = new GameObject("ModeToggleButton");
            btnGo.transform.SetParent(panelGo.transform, false);
            var btnImg = btnGo.AddComponent<Image>();
            btnImg.color = new Color(0.18f, 0.45f, 0.85f, 0.95f);
            var btn = btnGo.AddComponent<Button>();
            var btnRt = btnGo.GetComponent<RectTransform>();
            btnRt.anchorMin = new Vector2(1f, 0.5f);
            btnRt.anchorMax = new Vector2(1f, 0.5f);
            btnRt.pivot = new Vector2(1f, 0.5f);
            btnRt.anchoredPosition = new Vector2(-12f, 0f);
            btnRt.sizeDelta = new Vector2(210f, 40f);

            var btnLabelGo = new GameObject("Label");
            btnLabelGo.transform.SetParent(btnGo.transform, false);
            var btnLabel = btnLabelGo.AddComponent<Text>();
            btnLabel.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            btnLabel.fontSize = 12;
            btnLabel.color = Color.white;
            btnLabel.alignment = TextAnchor.MiddleCenter;
            var btnLabelRt = btnLabelGo.GetComponent<RectTransform>();
            btnLabelRt.anchorMin = Vector2.zero;
            btnLabelRt.anchorMax = Vector2.one;
            btnLabelRt.offsetMin = Vector2.zero;
            btnLabelRt.offsetMax = Vector2.zero;

            if (modeToggle == null)
            {
                modeToggle = FindObjectOfType<ModeToggle>();
            }
            if (modeToggle == null)
            {
                modeToggle = canvasGo.AddComponent<ModeToggle>();
            }
            modeToggle.robotPoseBridge = robotPoseBridge;
            modeToggle.toggleButton = btn;
            modeToggle.fallbackUiText = btnLabel;
            modeToggle.UpdateText();
        }

        private void EnsureTrainingController()
        {
            if (trainingScenarioController == null)
            {
                trainingScenarioController = FindObjectOfType<TrainingScenarioController>();
            }
            if (trainingScenarioController == null)
            {
                var go = new GameObject("TrainingScenarioController");
                trainingScenarioController = go.AddComponent<TrainingScenarioController>();
            }

            trainingScenarioController.robotPoseBridge = robotPoseBridge;
            trainingScenarioController.cameraRigController = cameraRigController;
            trainingScenarioController.modeToggle = modeToggle;
            var canvasGo = GameObject.Find("SimHudCanvas");
            if (canvasGo != null)
            {
                trainingScenarioController.hudCanvas = canvasGo.GetComponent<Canvas>();
            }
        }

        private void EnsureMatchAutonController()
        {
            if (matchAutonController == null)
            {
                matchAutonController = FindObjectOfType<MatchAutonController>();
            }
            if (matchAutonController == null)
            {
                var go = new GameObject("MatchAutonController");
                matchAutonController = go.AddComponent<MatchAutonController>();
            }

            matchAutonController.robotPoseBridge = robotPoseBridge;
            var canvasGo = GameObject.Find("SimHudCanvas");
            if (canvasGo != null)
            {
                matchAutonController.hudCanvas = canvasGo.GetComponent<Canvas>();
            }
        }

        private static Transform CreateStationCamera(Transform parent, string camName, Vector3 position, Vector3 lookTarget)
        {
            var go = new GameObject(camName);
            go.transform.SetParent(parent, false);
            go.transform.position = position;
            go.transform.LookAt(lookTarget, Vector3.up);
            var cam = go.AddComponent<Camera>();
            cam.fieldOfView = 62f;
            cam.nearClipPlane = 0.1f;
            cam.farClipPlane = 100f;
            cam.enabled = false;
            return go.transform;
        }

        private static void EnsureEventSystem()
        {
            if (FindObjectOfType<EventSystem>() != null) return;
            var esGo = new GameObject("EventSystem");
            esGo.AddComponent<EventSystem>();
            esGo.AddComponent<StandaloneInputModule>();
        }

        private void CreateWall(Transform parent, string wallName, Vector3 pos, Vector3 scale, Color color)
        {
            var wall = GameObject.CreatePrimitive(PrimitiveType.Cube);
            wall.name = wallName;
            wall.transform.SetParent(parent, false);
            wall.transform.position = pos;
            wall.transform.localScale = scale;
            SetColor(wall, color);
        }

        private void SetColor(GameObject go, Color color)
        {
            var renderer = go.GetComponent<Renderer>();
            if (renderer != null && renderer.material != null)
            {
                Material mat = renderer.material;
                m_ownedMaterials.Add(mat);
                mat.color = color;
            }
        }
    }
}
