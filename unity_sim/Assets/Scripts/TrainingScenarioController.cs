using System;
using System.Collections.Generic;
using FrcSim.Core;
using UnityEngine;
using UnityEngine.UI;

namespace FrcSim
{
    /// <summary>
    /// Unity MonoBehaviour driving the 6 progressive FRC Driver Training Scenarios.
    /// Integrates with NetworkTablesReader, RobotPoseBridge, CameraRigController, and ModeToggle.
    ///
    /// Hotkeys:
    /// - T: Cycle through the 6 training drills (and back to Free Practice)
    /// - Enter: Restart the active drill
    /// - Esc: Return to Free Practice
    /// </summary>
    public class TrainingScenarioController : MonoBehaviour
    {
        private const string PlayerPrefsPbPrefix = "FRC_SIM_TRAINING_PB_";

        [Header("Scene References")]
        public RobotPoseBridge robotPoseBridge;
        public CameraRigController cameraRigController;
        public ModeToggle modeToggle;
        public Canvas hudCanvas;

        [Header("Hotkeys")]
        public KeyCode cycleDrillKey = KeyCode.T;
        public KeyCode exitDrillKey = KeyCode.Escape;

        [Header("Overlay UI")]
        public bool buildTrainingOverlay = true;
        public float penaltyFlashDurationSec = 0.65f;
        [Tooltip("Grace window (seconds) after NT4 PublishReset before stepping engine so stale pose does not trigger false penalties or free spin.")]
        public float ntResetGraceWindowSec = 0.40f;

        private readonly TrainingScenarioEngine m_engine = new TrainingScenarioEngine();
        private readonly List<GameObject> m_gateObjects = new List<GameObject>();
        private readonly List<Renderer[]> m_gateRenderers = new List<Renderer[]>();
        private readonly List<GameObject> m_dockObjects = new List<GameObject>();
        private readonly List<Renderer[]> m_dockRenderers = new List<Renderer[]>();
        private readonly List<Transform> m_dockProgressBars = new List<Transform>();
        private readonly List<GameObject> m_targetPieceObjects = new List<GameObject>();
        private readonly List<Renderer> m_targetPieceRenderers = new List<Renderer>();
        private readonly List<GameObject> m_defenderObjects = new List<GameObject>();
        private readonly List<Rigidbody> m_defenderRigidbodies = new List<Rigidbody>();
        private readonly List<WpiPoint2D> m_pieceWpiBuffer = new List<WpiPoint2D>();
        private readonly HashSet<Material> m_propMaterials = new HashSet<Material>();

        private GameObject m_propsRoot;
        private GameObject m_persistentGamePiecesRoot;
        private TrainingSnapshot m_lastSnapshot;
        private float m_penaltyFlashTimer;
        private float m_resetGraceRemaining;
        private bool m_awaitingResetAck;
        private WpiPose2D m_pendingResetPose;
        private Vector3 m_lastOfflinePos;
        private bool m_hasOfflinePos;

        // Procedural overlay UI elements
        private GameObject m_overlayPanel;
        private Image m_overlayBackground;
        private Text m_overlayTitleText;
        private Text m_overlayMetricsText;
        private Text m_overlayCoachingText;
        private Button m_cycleButton;
        private Button m_restartButton;
        private Button m_exitButton;

        public TrainingScenarioEngine Engine => m_engine;
        public TrainingSnapshot CurrentSnapshot => m_lastSnapshot ?? m_engine.GetSnapshot();

        private void Awake()
        {
            LoadPersonalBestsFromPrefs();
            m_lastSnapshot = m_engine.GetSnapshot();
        }

        private void Start()
        {
            ResolveSceneReferences();
            if (buildTrainingOverlay)
            {
                EnsureOverlayUi();
            }
            RefreshOverlayUi();
        }

        private void Update()
        {
            if (Input.GetKeyDown(cycleDrillKey))
            {
                CycleNextScenario();
            }
            else if (Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.KeypadEnter))
            {
                if (m_engine.ActiveScenario != null)
                {
                    RestartScenario();
                }
            }
            else if (Input.GetKeyDown(exitDrillKey))
            {
                if (m_engine.ActiveScenario != null)
                {
                    StopScenario();
                }
            }

            if (m_penaltyFlashTimer > 0f)
            {
                m_penaltyFlashTimer = Mathf.Max(0f, m_penaltyFlashTimer - Time.deltaTime);
            }

            if (m_engine.Status == TrainingScenarioStatus.Running)
            {
                if (m_awaitingResetAck)
                {
                    m_resetGraceRemaining = Mathf.Max(0f, m_resetGraceRemaining - Time.deltaTime);
                    RobotTelemetrySample probe = ReadRobotTelemetry(Time.deltaTime);
                    double dist = probe.Position.DistanceTo(m_pendingResetPose.Position);
                    double hdgErr = Math.Abs(AxisConverterCore.NormalizeAngleDegrees(probe.HeadingDeg - m_pendingResetPose.HeadingDeg));
                    if ((dist <= 0.25 && hdgErr <= 10.0) || m_resetGraceRemaining <= 0f)
                    {
                        m_awaitingResetAck = false;
                    }
                }

                if (!m_awaitingResetAck)
                {
                    RobotTelemetrySample sample = ReadRobotTelemetry(Time.deltaTime);
                    IReadOnlyList<WpiPoint2D> pieceCoords = CollectTargetPiecePositions();
                    m_lastSnapshot = m_engine.Step(sample, Time.deltaTime, pieceCoords);

                    if (m_lastSnapshot.PenaltyTriggeredThisStep)
                    {
                        m_penaltyFlashTimer = penaltyFlashDurationSec;
                    }

                    if (m_lastSnapshot.IsNewPersonalBest && m_lastSnapshot.PersonalBestSec.HasValue)
                    {
                        SavePersonalBestToPrefs(m_lastSnapshot.ScenarioId, m_lastSnapshot.PersonalBestSec.Value);
                    }

                    UpdateVisualPropStates(m_lastSnapshot);
                }
            }

            RefreshOverlayUi();
        }

        private void FixedUpdate()
        {
            if (m_engine.Status != TrainingScenarioStatus.Running || m_lastSnapshot == null)
            {
                return;
            }

            IReadOnlyList<DefenderState> defenders = m_lastSnapshot.Defenders;
            int count = Mathf.Min(defenders.Count, m_defenderObjects.Count);
            for (int i = 0; i < count; i++)
            {
                DefenderState def = defenders[i];
                Vector3 pos = AxisConverter.WpiToUnity(def.Wx, def.Wy, 0.0);
                Quaternion rot = AxisConverter.WpiHeadingToUnityRotation(def.HeadingDeg);

                if (i < m_defenderRigidbodies.Count && m_defenderRigidbodies[i] != null)
                {
                    m_defenderRigidbodies[i].MovePosition(pos);
                    m_defenderRigidbodies[i].MoveRotation(rot);
                }
                else if (m_defenderObjects[i] != null)
                {
                    m_defenderObjects[i].transform.SetPositionAndRotation(pos, rot);
                }
            }
        }

        private void OnDestroy()
        {
            if (m_cycleButton != null) m_cycleButton.onClick.RemoveAllListeners();
            if (m_restartButton != null) m_restartButton.onClick.RemoveAllListeners();
            if (m_exitButton != null) m_exitButton.onClick.RemoveAllListeners();
            SetPersistentGamePiecesVisible(true);
            ClearScenarioProps();
        }

        // --- Public Control API ---

        public void CycleNextScenario()
        {
            TrainingScenarioDef next = m_engine.CycleNextScenario();
            if (next == null)
            {
                ApplyFreePracticeState();
            }
            else
            {
                ApplyActiveScenarioState(next);
            }
        }

        public void StartScenario(string scenarioId)
        {
            TrainingScenarioDef def = m_engine.StartScenario(scenarioId);
            if (def == null)
            {
                ApplyFreePracticeState();
            }
            else
            {
                ApplyActiveScenarioState(def);
            }
        }

        public void RestartScenario()
        {
            TrainingScenarioDef def = m_engine.RestartScenario();
            if (def != null)
            {
                ApplyActiveScenarioState(def);
            }
        }

        public void StopScenario()
        {
            m_engine.StopScenario();
            ApplyFreePracticeState();
        }

        // --- Scenario Setup & Prop Construction ---

        private void ApplyFreePracticeState()
        {
            ClearScenarioProps();
            SetPersistentGamePiecesVisible(true);
            m_awaitingResetAck = false;
            m_resetGraceRemaining = 0f;
            m_penaltyFlashTimer = 0f;
            m_lastSnapshot = m_engine.GetSnapshot();
            RefreshOverlayUi();
            Debug.Log("[Training] Returned to Free Practice.");
        }

        private void ApplyActiveScenarioState(TrainingScenarioDef def)
        {
            ResolveSceneReferences();
            m_penaltyFlashTimer = 0f;
            m_hasOfflinePos = false;

            // Hide FieldBootstrap's persistent GamePiece_* objects during cycle-rush so only drill target Notes exist
            SetPersistentGamePiecesVisible(!def.IsCycleRush);

            // 1. Apply Physics / Visual mode
            bool wantPhysics = def.RecommendedPhysicsMode == SimInteractionMode.PhysicsInteraction;
            if (robotPoseBridge != null)
            {
                robotPoseBridge.SetPhysicsMode(wantPhysics);
            }
            if (modeToggle != null)
            {
                modeToggle.UpdateText();
            }
            NetworkTablesReader.Instance?.PublishMode(PoseBridgeMath.ToNtModeString(def.RecommendedPhysicsMode));

            // 2. Apply Field-Relative mode if mandated by scenario (e.g. field-rel-spin)
            if (def.ForceFieldRelative.HasValue)
            {
                NetworkTablesReader.Instance?.SetFieldRelative(def.ForceFieldRelative.Value);
            }

            // 3. Apply Recommended Camera POV (e.g. Red Station 1 for blind-pov, Blue Station 2 for others)
            if (cameraRigController != null)
            {
                cameraRigController.SetCamera(def.RecommendedCameraIndex);
            }

            // 4. Reset robot pose in NT4 and locally, arming reset grace window when NT4 is live
            var nt = NetworkTablesReader.Instance;
            nt?.PublishReset(def.StartPose.Wx, def.StartPose.Wy, def.StartPose.HeadingDeg);
            SnapLocalRobotToStart(def.StartPose);
            if (nt != null && nt.IsConnected())
            {
                m_awaitingResetAck = true;
                m_resetGraceRemaining = Mathf.Max(0.05f, ntResetGraceWindowSec);
                m_pendingResetPose = def.StartPose;
            }
            else
            {
                m_awaitingResetAck = false;
                m_resetGraceRemaining = 0f;
            }

            // 5. Build glowing procedural 3D props
            BuildScenarioProps(def);

            m_lastSnapshot = m_engine.GetSnapshot();
            UpdateVisualPropStates(m_lastSnapshot);
            RefreshOverlayUi();
            Debug.Log($"[Training] Started '{def.Name}' ({def.Id}) — Mode: {def.RecommendedPhysicsMode}, Cam: {def.RecommendedCameraIndex + 1}");
        }

        private void SetPersistentGamePiecesVisible(bool visible)
        {
            if (m_persistentGamePiecesRoot == null)
            {
                m_persistentGamePiecesRoot = GameObject.Find("GamePieces_Root");
            }
            if (m_persistentGamePiecesRoot != null && m_persistentGamePiecesRoot.activeSelf != visible)
            {
                m_persistentGamePiecesRoot.SetActive(visible);
            }
        }

        private void SnapLocalRobotToStart(WpiPose2D startPose)
        {
            if (robotPoseBridge == null) return;

            Vector3 unityPos = AxisConverter.WpiToUnity(startPose.Wx, startPose.Wy, 0.0);
            Quaternion unityRot = AxisConverter.WpiHeadingToUnityRotation(startPose.HeadingDeg);

            if (robotPoseBridge.robotVisual != null)
            {
                robotPoseBridge.robotVisual.SetPositionAndRotation(unityPos, unityRot);
            }

            if (robotPoseBridge.robotProxy != null)
            {
                Rigidbody rb = robotPoseBridge.robotProxy.GetComponent<Rigidbody>();
                if (rb != null)
                {
                    rb.position = unityPos;
                    rb.rotation = unityRot;
                    if (!rb.isKinematic)
                    {
                        rb.velocity = Vector3.zero;
                        rb.angularVelocity = Vector3.zero;
                    }
                }
                else
                {
                    robotPoseBridge.robotProxy.SetPositionAndRotation(unityPos, unityRot);
                }
            }
        }

        private void ClearScenarioProps()
        {
            if (m_propsRoot != null)
            {
                Destroy(m_propsRoot);
                m_propsRoot = null;
            }
            foreach (Material mat in m_propMaterials)
            {
                if (mat != null)
                {
                    Destroy(mat);
                }
            }
            m_propMaterials.Clear();
            m_gateObjects.Clear();
            m_gateRenderers.Clear();
            m_dockObjects.Clear();
            m_dockRenderers.Clear();
            m_dockProgressBars.Clear();
            m_targetPieceObjects.Clear();
            m_targetPieceRenderers.Clear();
            m_defenderObjects.Clear();
            m_defenderRigidbodies.Clear();
        }

        private void BuildScenarioProps(TrainingScenarioDef def)
        {
            ClearScenarioProps();
            m_propsRoot = new GameObject($"TrainingProps_{def.Id}");

            // Checkpoint Gates
            for (int i = 0; i < def.Checkpoints.Count; i++)
            {
                BuildGateProp(m_propsRoot.transform, i, def.Checkpoints[i]);
            }

            // Precision Docking Pads
            for (int i = 0; i < def.DockZones.Count; i++)
            {
                BuildDockProp(m_propsRoot.transform, i, def.DockZones[i]);
            }

            // Obstacle Pylon Cones
            bool addPhysicsColliders = def.RecommendedPhysicsMode == SimInteractionMode.PhysicsInteraction;
            for (int i = 0; i < def.Cones.Count; i++)
            {
                BuildConeProp(m_propsRoot.transform, i, def.Cones[i], addPhysicsColliders);
            }

            // Blue Scoring Zone Pad (Cycle Rush)
            if (def.ScoringZone.HasValue)
            {
                BuildScoringZoneProp(m_propsRoot.transform, def.ScoringZone.Value);
            }

            // Target 5 kg Notes (Cycle Rush)
            for (int i = 0; i < def.TargetPieces.Count; i++)
            {
                BuildTargetPieceProp(m_propsRoot.transform, i, def.TargetPieces[i]);
            }

            // Patrolling Kinematic Red-Bumper Defender Robots (Defense Gauntlet)
            for (int i = 0; i < def.Defenders.Count; i++)
            {
                BuildDefenderProp(m_propsRoot.transform, i, def.Defenders[i]);
            }
        }

        private void BuildGateProp(Transform parent, int index, CheckpointGateDef gate)
        {
            var gateGo = new GameObject($"Gate_{index + 1}");
            gateGo.transform.SetParent(parent, false);
            gateGo.transform.position = AxisConverter.WpiToUnity(gate.Wx, gate.Wy, 0.0);
            gateGo.transform.rotation = AxisConverter.WpiHeadingToUnityRotation(gate.HeadingDeg);

            float halfWidth = Mathf.Max(0.75f, (float)gate.RadiusMeters * 0.85f);
            float postHeight = 1.35f;

            var leftPost = CreateGlowPrimitive(PrimitiveType.Cylinder, "LeftPost", gateGo.transform,
                new Vector3(-halfWidth, postHeight * 0.5f, 0f), new Vector3(0.10f, postHeight * 0.5f, 0.10f),
                new Color(0.10f, 0.85f, 1.0f), removeCollider: true);

            var rightPost = CreateGlowPrimitive(PrimitiveType.Cylinder, "RightPost", gateGo.transform,
                new Vector3(halfWidth, postHeight * 0.5f, 0f), new Vector3(0.10f, postHeight * 0.5f, 0.10f),
                new Color(0.10f, 0.85f, 1.0f), removeCollider: true);

            var arch = CreateGlowPrimitive(PrimitiveType.Cube, "ArchBar", gateGo.transform,
                new Vector3(0f, postHeight, 0f), new Vector3((halfWidth * 2f) + 0.12f, 0.10f, 0.10f),
                new Color(0.10f, 0.85f, 1.0f), removeCollider: true);

            var floorStrip = CreateGlowPrimitive(PrimitiveType.Cube, "FloorLine", gateGo.transform,
                new Vector3(0f, 0.015f, 0f), new Vector3(halfWidth * 2f, 0.02f, 0.14f),
                new Color(0.10f, 0.85f, 1.0f), removeCollider: true);

            m_gateObjects.Add(gateGo);
            m_gateRenderers.Add(new[]
            {
                leftPost.GetComponent<Renderer>(),
                rightPost.GetComponent<Renderer>(),
                arch.GetComponent<Renderer>(),
                floorStrip.GetComponent<Renderer>()
            });
        }

        private void BuildDockProp(Transform parent, int index, DockZoneDef dock)
        {
            var dockGo = new GameObject($"DockPad_{index + 1}");
            dockGo.transform.SetParent(parent, false);
            dockGo.transform.position = AxisConverter.WpiToUnity(dock.Wx, dock.Wy, 0.0);
            dockGo.transform.rotation = AxisConverter.WpiHeadingToUnityRotation(dock.TargetHeadingDeg);

            var pad = CreateGlowPrimitive(PrimitiveType.Cube, "PadBase", dockGo.transform,
                new Vector3(0f, 0.012f, 0f), new Vector3(0.96f, 0.02f, 0.96f),
                new Color(0.18f, 0.65f, 1.0f), removeCollider: true);

            // Directional forward heading chevron (+Z in Unity local robot frame)
            var chevron = CreateGlowPrimitive(PrimitiveType.Cube, "HeadingChevron", dockGo.transform,
                new Vector3(0f, 0.03f, 0.30f), new Vector3(0.24f, 0.025f, 0.36f),
                new Color(1.0f, 0.88f, 0.15f), removeCollider: true);

            // Hold progress bar along dock front edge (scales X from 0 -> 0.96 as DockHoldProgress goes 0 -> 1)
            var progressBar = CreateGlowPrimitive(PrimitiveType.Cube, "HoldProgressBar", dockGo.transform,
                new Vector3(0f, 0.045f, -0.42f), new Vector3(0.01f, 0.03f, 0.10f),
                new Color(0.15f, 0.98f, 0.45f), removeCollider: true);

            m_dockObjects.Add(dockGo);
            m_dockRenderers.Add(new[]
            {
                pad.GetComponent<Renderer>(),
                chevron.GetComponent<Renderer>()
            });
            m_dockProgressBars.Add(progressBar.transform);
        }

        private void BuildConeProp(Transform parent, int index, ObstacleConeDef cone, bool withCollider)
        {
            var coneGo = new GameObject($"ObstacleCone_{index + 1}");
            coneGo.transform.SetParent(parent, false);
            coneGo.transform.position = AxisConverter.WpiToUnity(cone.Wx, cone.Wy, 0.0);

            float diameter = Mathf.Max(0.32f, (float)cone.RadiusMeters * 2f);
            CreateGlowPrimitive(PrimitiveType.Cube, "BasePlate", coneGo.transform,
                new Vector3(0f, 0.03f, 0f), new Vector3(diameter, 0.06f, diameter),
                new Color(0.96f, 0.42f, 0.06f), removeCollider: true);

            CreateGlowPrimitive(PrimitiveType.Cylinder, "LowerBody", coneGo.transform,
                new Vector3(0f, 0.24f, 0f), new Vector3(diameter * 0.68f, 0.20f, diameter * 0.68f),
                new Color(0.98f, 0.38f, 0.05f), removeCollider: true);

            CreateGlowPrimitive(PrimitiveType.Cylinder, "ReflectiveStripe", coneGo.transform,
                new Vector3(0f, 0.46f, 0f), new Vector3(diameter * 0.48f, 0.09f, diameter * 0.48f),
                new Color(0.96f, 0.96f, 0.98f), removeCollider: true);

            CreateGlowPrimitive(PrimitiveType.Cylinder, "Tip", coneGo.transform,
                new Vector3(0f, 0.62f, 0f), new Vector3(diameter * 0.30f, 0.09f, diameter * 0.30f),
                new Color(0.98f, 0.38f, 0.05f), removeCollider: true);

            if (withCollider)
            {
                var col = coneGo.AddComponent<CapsuleCollider>();
                col.center = new Vector3(0f, 0.35f, 0f);
                col.radius = (float)cone.RadiusMeters;
                col.height = 0.72f;
            }
        }

        private void BuildScoringZoneProp(Transform parent, ScoringZoneRect zone)
        {
            var zoneGo = new GameObject("BlueScoringZone");
            zoneGo.transform.SetParent(parent, false);
            zoneGo.transform.position = AxisConverter.WpiToUnity(zone.CenterWx, zone.CenterWy, 0.0);

            // WPILib X -> Unity Z, WPILib Y -> Unity -X
            float scaleX = (float)zone.SizeWy;
            float scaleZ = (float)zone.SizeWx;

            CreateGlowPrimitive(PrimitiveType.Cube, "ZoneFloorPad", zoneGo.transform,
                new Vector3(0f, 0.01f, 0f), new Vector3(scaleX, 0.02f, scaleZ),
                new Color(0.10f, 0.88f, 0.48f), removeCollider: true);

            // 4 glowing corner beacons
            WpiPoint2D[] corners =
            {
                new WpiPoint2D(zone.MinWx, zone.MinWy),
                new WpiPoint2D(zone.MinWx, zone.MaxWy),
                new WpiPoint2D(zone.MaxWx, zone.MinWy),
                new WpiPoint2D(zone.MaxWx, zone.MaxWy)
            };

            for (int i = 0; i < corners.Length; i++)
            {
                var beacon = CreateGlowPrimitive(PrimitiveType.Cylinder, $"ZoneBeacon_{i + 1}", parent,
                    AxisConverter.WpiToUnity(corners[i].Wx, corners[i].Wy, 0.45),
                    new Vector3(0.12f, 0.45f, 0.12f),
                    new Color(0.15f, 1.0f, 0.58f), removeCollider: true);
                beacon.transform.SetParent(zoneGo.transform, true);
            }
        }

        private void BuildTargetPieceProp(Transform parent, int index, WpiPoint2D startWpi)
        {
            var piece = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            piece.name = $"TrainingNote_{index + 1}";
            piece.transform.SetParent(parent, false);
            piece.transform.position = AxisConverter.WpiToUnity(startWpi.Wx, startWpi.Wy, 0.12);
            piece.transform.localScale = new Vector3(0.36f, 0.08f, 0.36f);
            ApplyGlowMaterial(piece, new Color(1.0f, 0.46f, 0.06f), emissionIntensity: 0.45f);

            var rb = piece.AddComponent<Rigidbody>();
            rb.mass = 5.0f;
            rb.drag = 1.2f;
            rb.angularDrag = 1.0f;

            m_targetPieceObjects.Add(piece);
            m_targetPieceRenderers.Add(piece.GetComponent<Renderer>());
        }

        private void BuildDefenderProp(Transform parent, int index, PatrollingDefenderDef defender)
        {
            var defGo = new GameObject($"PatrollingDefender_{index + 1}");
            defGo.transform.SetParent(parent, false);
            WpiPoint2D startPos = defender.EvaluateWpiPosition(0.0);
            defGo.transform.position = AxisConverter.WpiToUnity(startPos.Wx, startPos.Wy, 0.0);

            var box = defGo.AddComponent<BoxCollider>();
            box.center = new Vector3(0f, 0.22f, 0f);
            box.size = new Vector3(0.86f, 0.36f, 0.86f);

            var rb = defGo.AddComponent<Rigidbody>();
            rb.mass = 55.0f;
            rb.isKinematic = true;
            rb.useGravity = false;

            CreateGlowPrimitive(PrimitiveType.Cube, "DefenderChassis", defGo.transform,
                new Vector3(0f, 0.18f, 0f), new Vector3(0.70f, 0.18f, 0.70f),
                new Color(0.24f, 0.26f, 0.30f), removeCollider: true);

            CreateGlowPrimitive(PrimitiveType.Cube, "RedBumpers", defGo.transform,
                new Vector3(0f, 0.14f, 0f), new Vector3(0.86f, 0.16f, 0.86f),
                new Color(0.92f, 0.14f, 0.14f), removeCollider: true);

            CreateGlowPrimitive(PrimitiveType.Cube, "BeaconTop", defGo.transform,
                new Vector3(0f, 0.34f, 0f), new Vector3(0.22f, 0.10f, 0.22f),
                new Color(1.0f, 0.32f, 0.12f), removeCollider: true);

            m_defenderObjects.Add(defGo);
            m_defenderRigidbodies.Add(rb);
        }

        private void UpdateVisualPropStates(TrainingSnapshot snap)
        {
            float pulse = 0.75f + (0.25f * Mathf.Sin(Time.time * 5.0f));

            // Gate states: Done (emerald), Active (bright cyan pulsing), Upcoming (amber)
            for (int i = 0; i < m_gateRenderers.Count; i++)
            {
                Color color;
                float emission;
                if (i < snap.CheckpointsPassed)
                {
                    color = new Color(0.14f, 0.85f, 0.42f);
                    emission = 0.25f;
                }
                else if (i == snap.CheckpointsPassed && snap.Status == TrainingScenarioStatus.Running)
                {
                    color = new Color(0.08f, 0.92f, 1.0f);
                    emission = 0.85f * pulse;
                }
                else
                {
                    color = new Color(0.95f, 0.68f, 0.15f);
                    emission = 0.20f;
                }

                SetRendererGroupColor(m_gateRenderers[i], color, emission);
            }

            // Dock pad states & hold progress bar
            bool docksActivePhase = m_engine.ActiveScenario != null &&
                                    snap.CheckpointsPassed >= m_engine.ActiveScenario.Checkpoints.Count;
            for (int i = 0; i < m_dockRenderers.Count; i++)
            {
                Color padColor;
                float emission;
                float progressScaleX = 0.01f;

                if (i < snap.DocksCompleted)
                {
                    padColor = new Color(0.14f, 0.90f, 0.46f);
                    emission = 0.45f;
                    progressScaleX = 0.96f;
                }
                else if (docksActivePhase && i == snap.DocksCompleted && snap.Status == TrainingScenarioStatus.Running)
                {
                    padColor = snap.InDockTolerance
                        ? new Color(0.18f, 0.98f, 0.48f)
                        : new Color(0.12f, 0.80f, 1.0f);
                    emission = (snap.InDockTolerance ? 0.95f : 0.65f) * pulse;
                    progressScaleX = Mathf.Max(0.02f, (float)snap.DockHoldProgress * 0.96f);
                }
                else
                {
                    padColor = new Color(0.32f, 0.42f, 0.56f);
                    emission = 0.12f;
                }

                if (m_dockRenderers[i].Length > 0 && m_dockRenderers[i][0] != null)
                {
                    ApplyColorToRenderer(m_dockRenderers[i][0], padColor, emission);
                }

                if (i < m_dockProgressBars.Count && m_dockProgressBars[i] != null)
                {
                    Vector3 s = m_dockProgressBars[i].localScale;
                    m_dockProgressBars[i].localScale = new Vector3(progressScaleX, s.y, s.z);
                }
            }

            // Highlight scored Notes in Cycle Rush
            for (int i = 0; i < m_targetPieceRenderers.Count && i < snap.ScoredPieceFlags.Count; i++)
            {
                if (m_targetPieceRenderers[i] != null)
                {
                    if (snap.ScoredPieceFlags[i])
                    {
                        ApplyColorToRenderer(m_targetPieceRenderers[i], new Color(0.12f, 0.96f, 0.50f), 0.75f);
                    }
                    else
                    {
                        ApplyColorToRenderer(m_targetPieceRenderers[i], new Color(1.0f, 0.46f, 0.06f), 0.45f);
                    }
                }
            }
        }

        // --- Telemetry & Persistence Helpers ---

        private RobotTelemetrySample ReadRobotTelemetry(float dtSeconds)
        {
            var nt = NetworkTablesReader.Instance;
            if (nt != null && nt.IsConnected())
            {
                return RobotTelemetrySample.FromVelocity(
                    nt.GetRobotX(),
                    nt.GetRobotY(),
                    nt.GetRobotHeadingDeg(),
                    nt.GetRobotVx(),
                    nt.GetRobotVy());
            }

            // Offline fallback: derive WPILib pose & speed from local RobotVisual/Proxy
            Transform src = robotPoseBridge != null
                ? (robotPoseBridge.usePhysicsMode && robotPoseBridge.robotProxy != null
                    ? robotPoseBridge.robotProxy
                    : robotPoseBridge.robotVisual)
                : null;

            if (src == null)
            {
                WpiPose2D fallback = m_engine.ActiveScenario?.StartPose ?? new WpiPose2D(2.0, 4.115, 0.0);
                return new RobotTelemetrySample(fallback.Wx, fallback.Wy, fallback.HeadingDeg, 0.0);
            }

            var (wx, wy, _) = AxisConverter.UnityToWpi(src.position);
            double headingDeg = AxisConverterCore.UnityHeadingToWpi(src.eulerAngles.y);
            double speed = 0.0;

            if (m_hasOfflinePos && dtSeconds > 1e-5f)
            {
                Vector3 delta = src.position - m_lastOfflinePos;
                delta.y = 0f;
                speed = delta.magnitude / dtSeconds;
            }
            m_lastOfflinePos = src.position;
            m_hasOfflinePos = true;

            return new RobotTelemetrySample(wx, wy, headingDeg, speed);
        }

        private IReadOnlyList<WpiPoint2D> CollectTargetPiecePositions()
        {
            if (m_targetPieceObjects.Count == 0)
            {
                return null;
            }

            m_pieceWpiBuffer.Clear();
            for (int i = 0; i < m_targetPieceObjects.Count; i++)
            {
                GameObject go = m_targetPieceObjects[i];
                if (go != null)
                {
                    var (wx, wy, _) = AxisConverter.UnityToWpi(go.transform.position);
                    m_pieceWpiBuffer.Add(new WpiPoint2D(wx, wy));
                }
                else
                {
                    m_pieceWpiBuffer.Add(new WpiPoint2D(0.0, 0.0));
                }
            }
            return m_pieceWpiBuffer;
        }

        private void LoadPersonalBestsFromPrefs()
        {
            IReadOnlyList<TrainingScenarioDef> all = TrainingScenarioCatalog.All;
            for (int i = 0; i < all.Count; i++)
            {
                string key = PlayerPrefsPbPrefix + all[i].Id;
                if (PlayerPrefs.HasKey(key))
                {
                    float pb = PlayerPrefs.GetFloat(key, 0f);
                    if (pb > 0f)
                    {
                        m_engine.SetPersonalBest(all[i].Id, pb);
                    }
                }
            }
        }

        private static void SavePersonalBestToPrefs(string scenarioId, double bestSec)
        {
            PlayerPrefs.SetFloat(PlayerPrefsPbPrefix + scenarioId, (float)bestSec);
            PlayerPrefs.Save();
        }

        // --- Procedural On-Screen Training Overlay ---

        private void ResolveSceneReferences()
        {
            if (robotPoseBridge == null) robotPoseBridge = FindObjectOfType<RobotPoseBridge>();
            if (cameraRigController == null) cameraRigController = FindObjectOfType<CameraRigController>();
            if (modeToggle == null) modeToggle = FindObjectOfType<ModeToggle>();
            if (hudCanvas == null)
            {
                var canvasGo = GameObject.Find("SimHudCanvas");
                if (canvasGo != null) hudCanvas = canvasGo.GetComponent<Canvas>();
                if (hudCanvas == null) hudCanvas = FindObjectOfType<Canvas>();
            }
        }

        private void EnsureOverlayUi()
        {
            if (m_overlayPanel != null || hudCanvas == null) return;

            m_overlayPanel = new GameObject("TrainingOverlayPanel");
            m_overlayPanel.transform.SetParent(hudCanvas.transform, false);
            m_overlayBackground = m_overlayPanel.AddComponent<Image>();
            m_overlayBackground.color = new Color(0.05f, 0.08f, 0.14f, 0.84f);

            var rt = m_overlayPanel.GetComponent<RectTransform>();
            rt.anchorMin = new Vector2(0.5f, 1f);
            rt.anchorMax = new Vector2(0.5f, 1f);
            rt.pivot = new Vector2(0.5f, 1f);
            rt.anchoredPosition = new Vector2(0f, -72f);
            rt.sizeDelta = new Vector2(680f, 92f);

            m_overlayTitleText = CreateOverlayText(m_overlayPanel.transform, "TitleText", 14, FontStyle.Bold,
                new Color(0.32f, 0.88f, 1.0f), new Vector2(14f, -8f), new Vector2(-210f, -30f));

            m_overlayMetricsText = CreateOverlayText(m_overlayPanel.transform, "MetricsText", 14, FontStyle.Normal,
                Color.white, new Vector2(14f, -32f), new Vector2(-210f, -56f));

            m_overlayCoachingText = CreateOverlayText(m_overlayPanel.transform, "CoachingText", 12, FontStyle.Italic,
                new Color(0.84f, 0.90f, 0.96f), new Vector2(14f, -58f), new Vector2(-14f, -84f));

            m_cycleButton = CreateOverlayButton(m_overlayPanel.transform, "CycleDrillBtn", "Drill [T]",
                new Vector2(-120f, -12f), new Vector2(72f, 28f), new Color(0.16f, 0.48f, 0.86f), CycleNextScenario);

            m_restartButton = CreateOverlayButton(m_overlayPanel.transform, "RestartDrillBtn", "Retry",
                new Vector2(-56f, -12f), new Vector2(58f, 28f), new Color(0.22f, 0.56f, 0.36f), RestartScenario);

            m_exitButton = CreateOverlayButton(m_overlayPanel.transform, "ExitDrillBtn", "Esc",
                new Vector2(-10f, -12f), new Vector2(42f, 28f), new Color(0.55f, 0.22f, 0.24f), StopScenario);
        }

        private void RefreshOverlayUi()
        {
            if (m_overlayPanel == null) return;

            TrainingSnapshot snap = CurrentSnapshot;
            bool isActive = snap.Status != TrainingScenarioStatus.Idle;

            if (m_overlayBackground != null)
            {
                if (m_penaltyFlashTimer > 0f)
                {
                    m_overlayBackground.color = new Color(0.52f, 0.10f, 0.12f, 0.90f);
                }
                else if (snap.Status == TrainingScenarioStatus.Completed)
                {
                    m_overlayBackground.color = new Color(0.06f, 0.24f, 0.16f, 0.90f);
                }
                else
                {
                    m_overlayBackground.color = new Color(0.05f, 0.08f, 0.14f, 0.84f);
                }
            }

            if (!isActive)
            {
                m_overlayTitleText.text = "DRIVER TRAINING: Free Practice (6 Built-In Drills Available)";
                m_overlayMetricsText.text = "Press [T] to Cycle Drills  |  [Enter] Restart  |  [Esc] Free Practice";
                m_overlayCoachingText.text = snap.CoachingHint;
                if (m_restartButton != null) m_restartButton.gameObject.SetActive(false);
                if (m_exitButton != null) m_exitButton.gameObject.SetActive(false);
                return;
            }

            if (m_restartButton != null) m_restartButton.gameObject.SetActive(true);
            if (m_exitButton != null) m_exitButton.gameObject.SetActive(true);

            string diff = m_engine.ActiveScenario != null ? m_engine.ActiveScenario.Difficulty.ToString().ToUpperInvariant() : "";
            string pbStr = snap.PersonalBestSec.HasValue ? $" | PB: {snap.PersonalBestSec.Value:F2}s" : "";
            string medalStr = snap.Status == TrainingScenarioStatus.Completed ? $" [{snap.Medal.ToString().ToUpperInvariant()}]" : "";
            m_overlayTitleText.text = $"DRILL: {snap.ScenarioName} ({diff}){medalStr}{pbStr}";

            string progressLabel = BuildProgressSummary(snap);
            string penStr = snap.PenaltySec > 0.0 ? $"  Penalty: +{snap.PenaltySec:F1}s ({snap.PenaltyCount})" : "  Penalty: +0.0s";
            m_overlayMetricsText.text = $"Time: {snap.TotalSec:F2}s{penStr}  |  {progressLabel}";
            m_overlayCoachingText.text = snap.CoachingHint;
        }

        private string BuildProgressSummary(TrainingSnapshot snap)
        {
            if (snap.TotalTargetPieces > 0)
            {
                return $"Scored: {snap.ScoredPieces}/{snap.TotalTargetPieces} Notes";
            }

            string baseProgress = $"Progress: {snap.ProgressIndex}/{snap.ProgressTotal}";
            if (snap.RequiredSpinDeg > 0.0)
            {
                return $"{baseProgress} | Spin: {snap.CumulativeSpinDeg:F0}/{snap.RequiredSpinDeg:F0} deg";
            }

            if (snap.DockHoldProgress > 0.0)
            {
                return $"{baseProgress} | Dock Hold: {(snap.DockHoldProgress * 100.0):F0}%";
            }

            return baseProgress;
        }

        // --- Visual / UI Utility Helpers ---

        private GameObject CreateGlowPrimitive(
            PrimitiveType type,
            string name,
            Transform parent,
            Vector3 localPos,
            Vector3 localScale,
            Color color,
            bool removeCollider)
        {
            var go = GameObject.CreatePrimitive(type);
            go.name = name;
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localScale = localScale;
            if (removeCollider)
            {
                Collider col = go.GetComponent<Collider>();
                if (col != null) Destroy(col);
            }
            ApplyGlowMaterial(go, color, emissionIntensity: 0.55f);
            return go;
        }

        private void ApplyGlowMaterial(GameObject go, Color color, float emissionIntensity)
        {
            Renderer r = go.GetComponent<Renderer>();
            if (r != null)
            {
                ApplyColorToRenderer(r, color, emissionIntensity);
            }
        }

        private void SetRendererGroupColor(Renderer[] renderers, Color color, float emissionIntensity)
        {
            if (renderers == null) return;
            for (int i = 0; i < renderers.Length; i++)
            {
                if (renderers[i] != null)
                {
                    ApplyColorToRenderer(renderers[i], color, emissionIntensity);
                }
            }
        }

        private void ApplyColorToRenderer(Renderer renderer, Color color, float emissionIntensity)
        {
            if (renderer == null || renderer.material == null) return;
            Material mat = renderer.material;
            m_propMaterials.Add(mat);
            mat.color = color;
            mat.EnableKeyword("_EMISSION");
            mat.SetColor("_EmissionColor", color * emissionIntensity);
        }

        private static Text CreateOverlayText(
            Transform parent,
            string name,
            int fontSize,
            FontStyle style,
            Color color,
            Vector2 topLeftOffset,
            Vector2 bottomRightOffset)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            var txt = go.AddComponent<Text>();
            txt.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            txt.fontSize = fontSize;
            txt.fontStyle = style;
            txt.color = color;
            txt.alignment = TextAnchor.MiddleLeft;

            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = new Vector2(0f, 1f);
            rt.anchorMax = new Vector2(1f, 1f);
            rt.pivot = new Vector2(0.5f, 1f);
            rt.offsetMin = new Vector2(topLeftOffset.x, bottomRightOffset.y);
            rt.offsetMax = new Vector2(bottomRightOffset.x, topLeftOffset.y);
            return txt;
        }

        private static Button CreateOverlayButton(
            Transform parent,
            string name,
            string label,
            Vector2 anchoredPos,
            Vector2 size,
            Color bgColor,
            UnityEngine.Events.UnityAction onClick)
        {
            var btnGo = new GameObject(name);
            btnGo.transform.SetParent(parent, false);
            var img = btnGo.AddComponent<Image>();
            img.color = bgColor;
            var btn = btnGo.AddComponent<Button>();
            btn.onClick.AddListener(onClick);

            var rt = btnGo.GetComponent<RectTransform>();
            rt.anchorMin = new Vector2(1f, 1f);
            rt.anchorMax = new Vector2(1f, 1f);
            rt.pivot = new Vector2(1f, 1f);
            rt.anchoredPosition = anchoredPos;
            rt.sizeDelta = size;

            var lblGo = new GameObject("Label");
            lblGo.transform.SetParent(btnGo.transform, false);
            var lbl = lblGo.AddComponent<Text>();
            lbl.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            lbl.fontSize = 11;
            lbl.color = Color.white;
            lbl.alignment = TextAnchor.MiddleCenter;
            lbl.text = label;

            var lblRt = lblGo.GetComponent<RectTransform>();
            lblRt.anchorMin = Vector2.zero;
            lblRt.anchorMax = Vector2.one;
            lblRt.offsetMin = Vector2.zero;
            lblRt.offsetMax = Vector2.zero;
            return btn;
        }
    }
}
