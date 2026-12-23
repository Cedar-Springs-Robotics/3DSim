using System;
using System.Collections.Generic;
using FrcSim.Core;
using UnityEngine;
using UnityEngine.UI;

namespace FrcSim
{
    /// <summary>
    /// Unity MonoBehaviour integrating Multi-Drive Modes, Autonomous Routines, Match Scoreboard HUD,
    /// procedural 3D Blue/Red Speaker hoods & Amp scoring pockets, carried Note visual on the robot,
    /// and parabolic flying-Note shot feedback.
    ///
    /// Hotkeys:
    /// - G: Cycle Drive Mode (Swerve Field -> Swerve Robot -> Arcade -> Tank)
    /// - M: Toggle Match & Auton control overlay
    /// - Z: Intake Note
    /// - X: Shoot Speaker
    /// - C: Score Amp
    /// - Space: Smart action (Intake if empty -> Score Amp if <= 2.0 m of Amp -> Shoot Speaker)
    /// </summary>
    public class MatchAutonController : MonoBehaviour
    {
        [Header("Scene References")]
        public RobotPoseBridge robotPoseBridge;
        public Canvas hudCanvas;

        [Header("Hotkeys")]
        public KeyCode cycleDriveModeKey = KeyCode.G;
        public KeyCode toggleOverlayKey = KeyCode.M;
        public KeyCode intakeKey = KeyCode.Z;
        public KeyCode shootSpeakerKey = KeyCode.X;
        public KeyCode scoreAmpKey = KeyCode.C;
        public KeyCode smartActionKey = KeyCode.Space;

        [Header("Visual & HUD Options")]
        public bool buildScoringStructures = true;
        public bool buildMatchHud = true;
        public float shotFlightDurationSec = 0.45f;
        public float eventToastDurationSec = 2.4f;

        private readonly MatchScoringEvaluator m_offlineEvaluator = new MatchScoringEvaluator();
        private MatchScoringState m_currentState = new MatchScoringState();
        private readonly HashSet<Material> m_ownedMaterials = new HashSet<Material>();
        private readonly List<Button> m_createdButtons = new List<Button>();

        // 3D scene props
        private GameObject m_structuresRoot;
        private GameObject m_carriedNoteObj;
        private GameObject m_flyingNoteObj;
        private Renderer m_blueSpeakerGlow;
        private Renderer m_redSpeakerGlow;
        private Renderer m_blueAmpGlow;
        private Renderer m_redAmpGlow;

        // Shot arc animation state
        private bool m_shotActive;
        private float m_shotElapsed;
        private Vector3 m_shotStartPos;
        private Vector3 m_shotEndPos;
        private float m_shotPeakHeight;
        private float m_goalFlashTimer;
        private Renderer m_flashingGoalRenderer;
        private Color m_flashingGoalBaseColor;

        // HUD state
        private bool m_overlayOpen;
        private long m_lastSeenEventSeq;
        private float m_toastTimer;
        private string m_toastText = string.Empty;

        // Procedural UI references
        private GameObject m_scoreboardBar;
        private Text m_scoreboardPhaseText;
        private Text m_scoreboardScoreText;
        private Text m_scoreboardAutonText;
        private GameObject m_controlOverlayPanel;
        private Text m_overlayConfigText;
        private Text m_overlayAutonDetailText;
        private Text m_overlayToastText;

        public MatchScoringState CurrentState => m_currentState;
        public bool IsOverlayOpen => m_overlayOpen;

        private void Start()
        {
            ResolveSceneReferences();

            if (buildScoringStructures)
            {
                BuildScoringStructures();
            }

            EnsureCarriedNoteVisual();
            EnsureFlyingNoteVisual();

            if (buildMatchHud)
            {
                EnsureMatchHudUi();
            }

            RefreshStateAndVisuals(0f);
        }

        private void Update()
        {
            HandleHotkeys();
            RefreshStateAndVisuals(Time.deltaTime);
            UpdateShotArcAnimation(Time.deltaTime);
            UpdateGoalFlash(Time.deltaTime);
            RefreshHudUi();
        }

        private void OnDestroy()
        {
            for (int i = 0; i < m_createdButtons.Count; i++)
            {
                if (m_createdButtons[i] != null)
                {
                    m_createdButtons[i].onClick.RemoveAllListeners();
                }
            }
            m_createdButtons.Clear();

            if (m_structuresRoot != null)
            {
                Destroy(m_structuresRoot);
                m_structuresRoot = null;
            }
            if (m_carriedNoteObj != null)
            {
                Destroy(m_carriedNoteObj);
                m_carriedNoteObj = null;
            }
            if (m_flyingNoteObj != null)
            {
                Destroy(m_flyingNoteObj);
                m_flyingNoteObj = null;
            }
            if (m_scoreboardBar != null)
            {
                Destroy(m_scoreboardBar);
                m_scoreboardBar = null;
            }
            if (m_controlOverlayPanel != null)
            {
                Destroy(m_controlOverlayPanel);
                m_controlOverlayPanel = null;
            }

            foreach (Material mat in m_ownedMaterials)
            {
                if (mat != null)
                {
                    Destroy(mat);
                }
            }
            m_ownedMaterials.Clear();
        }

        // --- Public Control API ---

        public void CycleDriveMode()
        {
            DriveMode next = DriveModeUtil.CycleNext(m_currentState.DriveMode);
            SetDriveMode(next);
        }

        public void SetDriveMode(DriveMode mode)
        {
            m_offlineEvaluator.SetDriveMode(mode);
            m_currentState.DriveMode = mode;
            NetworkTablesReader.Instance?.PublishDriveMode(mode);
            ShowToast($"DRIVE MODE: {DriveModeUtil.GetDisplayName(mode)}");
        }

        public void CycleSpeedProfile()
        {
            SpeedProfile next = SpeedProfileUtil.CycleNext(m_currentState.SpeedProfile);
            SetSpeedProfile(next);
        }

        public void SetSpeedProfile(SpeedProfile profile)
        {
            m_offlineEvaluator.SetSpeedProfile(profile);
            m_currentState.SpeedProfile = profile;
            NetworkTablesReader.Instance?.PublishSpeedProfile(profile);
            SpeedProfileSpec spec = SpeedProfileUtil.GetSpec(profile);
            ShowToast($"SPEED PROFILE: {spec.DisplayName}");
        }

        public void CycleAutonRoutine()
        {
            AutonRoutineDef next = AutonCatalog.GetNext(m_currentState.AutonSelected);
            SelectAutonRoutine(next.Id);
        }

        public void SelectAutonRoutine(string autonId)
        {
            AutonRoutineDef routine = AutonCatalog.GetByIdOrDefault(autonId);
            m_offlineEvaluator.SelectAuton(routine.Id);
            m_currentState.AutonSelected = routine.Id;
            NetworkTablesReader.Instance?.PublishAutonSelected(routine.Id);
            ShowToast($"AUTON: {routine.Name} ({routine.ExpectedPoints} pts)");
        }

        public void ToggleOverlay()
        {
            SetOverlayOpen(!m_overlayOpen);
        }

        public void SetOverlayOpen(bool open)
        {
            m_overlayOpen = open;
            if (m_controlOverlayPanel != null)
            {
                m_controlOverlayPanel.SetActive(m_overlayOpen);
            }
        }

        public void SendMatchCommand(string command)
        {
            var nt = NetworkTablesReader.Instance;
            if (nt != null && nt.IsConnected())
            {
                nt.PublishMatchCommand(command);
            }
            else
            {
                m_offlineEvaluator.ExecuteMatchCommand(command);
                m_currentState = m_offlineEvaluator.GetState();
            }
        }

        public void TriggerIntake()
        {
            SendScoringCommand(ScoringCommands.Intake);
        }

        public void TriggerShootSpeaker()
        {
            SendScoringCommand(ScoringCommands.ShootSpeaker);
        }

        public void TriggerScoreAmp()
        {
            SendScoringCommand(ScoringCommands.ScoreAmp);
        }

        public void TriggerSmartAction()
        {
            var (wx, wy) = GetCurrentRobotWpiPosition();
            string cmd = ScoringFieldGeometry.ChooseSmartScoringCommand(m_currentState.HasGamePiece, wx, wy);
            SendScoringCommand(cmd);
        }

        private void SendScoringCommand(string command)
        {
            var nt = NetworkTablesReader.Instance;
            if (nt != null && nt.IsConnected())
            {
                nt.PublishScoringCommand(command);
            }
            else
            {
                var (wx, wy) = GetCurrentRobotWpiPosition();
                m_offlineEvaluator.ExecuteScoringCommand(command, wx, wy);
                m_currentState = m_offlineEvaluator.GetState();
                // Shot arc & goal flash are triggered once by RefreshStateAndVisuals via LastEventSeq.
            }
        }

        // --- Hotkeys & State Synchronization ---

        private void HandleHotkeys()
        {
            if (Input.GetKeyDown(cycleDriveModeKey))
            {
                CycleDriveMode();
            }
            if (Input.GetKeyDown(toggleOverlayKey))
            {
                ToggleOverlay();
            }
            if (Input.GetKeyDown(intakeKey))
            {
                TriggerIntake();
            }
            if (Input.GetKeyDown(shootSpeakerKey))
            {
                TriggerShootSpeaker();
            }
            if (Input.GetKeyDown(scoreAmpKey))
            {
                TriggerScoreAmp();
            }
            if (Input.GetKeyDown(smartActionKey))
            {
                TriggerSmartAction();
            }
        }

        private void RefreshStateAndVisuals(float dt)
        {
            var nt = NetworkTablesReader.Instance;
            if (nt != null && nt.IsConnected())
            {
                m_currentState = nt.GetMatchScoringState();
            }
            else
            {
                var (wx, wy) = GetCurrentRobotWpiPosition();
                m_currentState = m_offlineEvaluator.Step(dt, wx, wy);
            }

            // Detect new scoring events to drive toast & 3D shot arc (only on actual scoring events!)
            if (m_currentState.LastEventSeq > m_lastSeenEventSeq)
            {
                m_lastSeenEventSeq = m_currentState.LastEventSeq;
                if (!string.IsNullOrEmpty(m_currentState.LastEvent))
                {
                    ShowToast(m_currentState.LastEvent);
                    if (ScoringFieldGeometry.TryClassifyScoringVisualEvent(m_currentState.LastEvent, out string scoreCmd))
                    {
                        var (wx, wy) = GetCurrentRobotWpiPosition();
                        TriggerScoreVisualForCommand(scoreCmd, wx, wy);
                    }
                }
            }

            if (m_toastTimer > 0f)
            {
                m_toastTimer = Mathf.Max(0f, m_toastTimer - dt);
            }

            if (m_carriedNoteObj == null)
            {
                EnsureCarriedNoteVisual();
            }
            if (m_carriedNoteObj != null && m_carriedNoteObj.activeSelf != m_currentState.HasGamePiece)
            {
                m_carriedNoteObj.SetActive(m_currentState.HasGamePiece);
            }
        }

        private (double wx, double wy) GetCurrentRobotWpiPosition()
        {
            var nt = NetworkTablesReader.Instance;
            if (nt != null && nt.IsConnected())
            {
                return (nt.GetRobotX(), nt.GetRobotY());
            }

            Transform src = robotPoseBridge != null
                ? (robotPoseBridge.robotVisual != null ? robotPoseBridge.robotVisual : robotPoseBridge.robotProxy)
                : null;
            if (src != null)
            {
                var (wx, wy, _) = AxisConverter.UnityToWpi(src.position);
                return (wx, wy);
            }

            return (2.0, 4.115);
        }

        // --- 3D Procedural Scoring Structures & Carried Note ---

        private void BuildScoringStructures()
        {
            if (GameObject.Find("ScoringStructures_Root") != null) return;

            m_structuresRoot = new GameObject("ScoringStructures_Root");

            // Blue Speaker at wx = 0.0..0.95, wy = 4.115 (facing +X / Unity +Z)
            m_blueSpeakerGlow = BuildSpeakerHood(
                m_structuresRoot.transform,
                "BlueSpeaker",
                wxBase: 0.45,
                wy: 4.115,
                facingUnityYawDeg: 0f,
                allianceColor: new Color(0.12f, 0.48f, 0.96f),
                glowColor: new Color(0.15f, 0.88f, 1.0f));

            // Red Speaker mirrored at wx = 15.51..16.46, wy = 4.115 (facing -X / Unity -Z)
            m_redSpeakerGlow = BuildSpeakerHood(
                m_structuresRoot.transform,
                "RedSpeaker",
                wxBase: 16.01,
                wy: 4.115,
                facingUnityYawDeg: 180f,
                allianceColor: new Color(0.90f, 0.16f, 0.16f),
                glowColor: new Color(1.0f, 0.42f, 0.18f));

            // Blue Amp wall pocket at wx = 2.4, wy = 8.15
            m_blueAmpGlow = BuildAmpPocket(
                m_structuresRoot.transform,
                "BlueAmp",
                wx: 2.4,
                wy: 8.15,
                allianceColor: new Color(0.14f, 0.48f, 0.96f),
                glowColor: new Color(0.98f, 0.78f, 0.18f));

            // Red Amp wall pocket mirrored at wx = 14.06, wy = 8.15
            m_redAmpGlow = BuildAmpPocket(
                m_structuresRoot.transform,
                "RedAmp",
                wx: 14.06,
                wy: 8.15,
                allianceColor: new Color(0.90f, 0.16f, 0.16f),
                glowColor: new Color(0.98f, 0.78f, 0.18f));
        }

        private Renderer BuildSpeakerHood(
            Transform parent,
            string name,
            double wxBase,
            double wy,
            float facingUnityYawDeg,
            Color allianceColor,
            Color glowColor)
        {
            var root = new GameObject(name);
            root.transform.SetParent(parent, false);
            root.transform.position = AxisConverter.WpiToUnity(wxBase, wy, 0.0);
            root.transform.rotation = Quaternion.Euler(0f, facingUnityYawDeg, 0f);

            // Subwoofer base
            CreateStructurePart(PrimitiveType.Cube, "SubwooferBase", root.transform,
                new Vector3(0f, 0.18f, 0.25f), Quaternion.identity,
                new Vector3(1.45f, 0.36f, 0.90f), new Color(0.18f, 0.20f, 0.24f));

            // Left & right structural uprights
            CreateStructurePart(PrimitiveType.Cube, "LeftUpright", root.transform,
                new Vector3(-0.68f, 1.15f, -0.15f), Quaternion.identity,
                new Vector3(0.12f, 2.30f, 0.45f), new Color(0.22f, 0.25f, 0.30f));

            CreateStructurePart(PrimitiveType.Cube, "RightUpright", root.transform,
                new Vector3(0.68f, 1.15f, -0.15f), Quaternion.identity,
                new Vector3(0.12f, 2.30f, 0.45f), new Color(0.22f, 0.25f, 0.30f));

            // Angled aluminum hood canopy over target opening (~1.9 m height)
            CreateStructurePart(PrimitiveType.Cube, "HoodCanopy", root.transform,
                new Vector3(0f, 2.28f, 0.22f), Quaternion.Euler(-16f, 0f, 0f),
                new Vector3(1.52f, 0.14f, 1.05f), new Color(0.26f, 0.29f, 0.34f));

            // Alliance trim header
            CreateStructurePart(PrimitiveType.Cube, "AllianceHeader", root.transform,
                new Vector3(0f, 2.38f, 0.68f), Quaternion.identity,
                new Vector3(1.52f, 0.16f, 0.12f), allianceColor, emission: 0.35f);

            // Glowing Speaker target opening at height ~1.9 m
            GameObject opening = CreateStructurePart(PrimitiveType.Cube, "TargetOpening", root.transform,
                new Vector3(0f, 1.90f, 0.08f), Quaternion.identity,
                new Vector3(1.12f, 0.46f, 0.14f), glowColor, emission: 0.75f);

            return opening.GetComponent<Renderer>();
        }

        private Renderer BuildAmpPocket(
            Transform parent,
            string name,
            double wx,
            double wy,
            Color allianceColor,
            Color glowColor)
        {
            var root = new GameObject(name);
            root.transform.SetParent(parent, false);
            root.transform.position = AxisConverter.WpiToUnity(wx, wy, 0.0);

            // Back frame flush along left/north guardrail (Unity -X wall)
            CreateStructurePart(PrimitiveType.Cube, "AmpBackplate", root.transform,
                new Vector3(-0.04f, 0.78f, 0f), Quaternion.identity,
                new Vector3(0.10f, 1.56f, 0.92f), allianceColor, emission: 0.25f);

            // Side guide walls
            CreateStructurePart(PrimitiveType.Cube, "AmpLeftGuide", root.transform,
                new Vector3(0.14f, 0.78f, -0.42f), Quaternion.identity,
                new Vector3(0.32f, 1.35f, 0.08f), new Color(0.22f, 0.25f, 0.30f));

            CreateStructurePart(PrimitiveType.Cube, "AmpRightGuide", root.transform,
                new Vector3(0.14f, 0.78f, 0.42f), Quaternion.identity,
                new Vector3(0.32f, 1.35f, 0.08f), new Color(0.22f, 0.25f, 0.30f));

            // Glowing Amp scoring pocket slot
            GameObject slot = CreateStructurePart(PrimitiveType.Cube, "AmpScoringPocket", root.transform,
                new Vector3(0.06f, 0.88f, 0f), Quaternion.identity,
                new Vector3(0.14f, 0.48f, 0.68f), glowColor, emission: 0.70f);

            return slot.GetComponent<Renderer>();
        }

        private void EnsureCarriedNoteVisual()
        {
            if (m_carriedNoteObj != null) return;
            if (robotPoseBridge == null || robotPoseBridge.robotVisual == null) return;

            Transform existing = robotPoseBridge.robotVisual.Find("CarriedNote_Mesh");
            if (existing != null)
            {
                m_carriedNoteObj = existing.gameObject;
                return;
            }

            m_carriedNoteObj = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            m_carriedNoteObj.name = "CarriedNote_Mesh";
            m_carriedNoteObj.transform.SetParent(robotPoseBridge.robotVisual, false);
            m_carriedNoteObj.transform.localPosition = new Vector3(0f, 0.30f, 0.14f);
            m_carriedNoteObj.transform.localRotation = Quaternion.Euler(14f, 0f, 0f);
            m_carriedNoteObj.transform.localScale = new Vector3(0.36f, 0.055f, 0.36f);
            Destroy(m_carriedNoteObj.GetComponent<Collider>());
            ApplyColor(m_carriedNoteObj.GetComponent<Renderer>(), new Color(1.0f, 0.45f, 0.05f), 0.65f);
            m_carriedNoteObj.SetActive(m_currentState.HasGamePiece);
        }

        private void EnsureFlyingNoteVisual()
        {
            if (m_flyingNoteObj != null) return;

            m_flyingNoteObj = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            m_flyingNoteObj.name = "FlyingNote_Mesh";
            m_flyingNoteObj.transform.localScale = new Vector3(0.36f, 0.055f, 0.36f);
            Destroy(m_flyingNoteObj.GetComponent<Collider>());
            ApplyColor(m_flyingNoteObj.GetComponent<Renderer>(), new Color(1.0f, 0.48f, 0.06f), 0.85f);
            m_flyingNoteObj.SetActive(false);
        }

        private void TriggerScoreVisualForCommand(string command, double wx, double wy)
        {
            EnsureFlyingNoteVisual();
            if (m_flyingNoteObj == null) return;

            m_shotStartPos = AxisConverter.WpiToUnity(wx, wy, 0.36);

            if (string.Equals(command, ScoringCommands.ScoreAmp, StringComparison.OrdinalIgnoreCase))
            {
                WpiPoint2D amp = ScoringFieldGeometry.GetNearestAmpTarget(wx, wy);
                m_shotEndPos = AxisConverter.WpiToUnity(amp.Wx, Math.Min(amp.Wy, 8.12), 0.90);
                m_shotPeakHeight = 1.25f;
                StartGoalFlash(amp.Wx < 8.23 ? m_blueAmpGlow : m_redAmpGlow, new Color(0.98f, 0.78f, 0.18f));
            }
            else
            {
                WpiPoint2D spk = ScoringFieldGeometry.GetNearestSpeakerTarget(wx, wy);
                m_shotEndPos = AxisConverter.WpiToUnity(spk.Wx, spk.Wy, 1.90);
                m_shotPeakHeight = 2.45f;
                bool isBlue = spk.Wx < 8.23;
                StartGoalFlash(
                    isBlue ? m_blueSpeakerGlow : m_redSpeakerGlow,
                    isBlue ? new Color(0.15f, 0.88f, 1.0f) : new Color(1.0f, 0.42f, 0.18f));
            }

            m_shotElapsed = 0f;
            m_shotActive = true;
            m_flyingNoteObj.transform.position = m_shotStartPos;
            m_flyingNoteObj.SetActive(true);
        }

        private void UpdateShotArcAnimation(float dt)
        {
            if (!m_shotActive || m_flyingNoteObj == null) return;

            m_shotElapsed += dt;
            float duration = Mathf.Max(0.1f, shotFlightDurationSec);
            float t = Mathf.Clamp01(m_shotElapsed / duration);

            Vector3 linear = Vector3.Lerp(m_shotStartPos, m_shotEndPos, t);
            float arcBoost = 4f * t * (1f - t) * Mathf.Max(0.2f, m_shotPeakHeight - Mathf.Max(m_shotStartPos.y, m_shotEndPos.y));
            linear.y += arcBoost;

            m_flyingNoteObj.transform.position = linear;
            m_flyingNoteObj.transform.Rotate(0f, 540f * dt, 0f, Space.Self);

            if (t >= 1f)
            {
                m_shotActive = false;
                m_flyingNoteObj.SetActive(false);
            }
        }

        private void StartGoalFlash(Renderer goalRenderer, Color baseColor)
        {
            if (goalRenderer == null) return;
            // Restore previous goal's base color before switching flash target so overlapping flashes never stick green
            if (m_flashingGoalRenderer != null && m_flashingGoalRenderer != goalRenderer)
            {
                ApplyColor(m_flashingGoalRenderer, m_flashingGoalBaseColor, 0.72f);
            }
            m_flashingGoalRenderer = goalRenderer;
            m_flashingGoalBaseColor = baseColor;
            m_goalFlashTimer = 0.65f;
            ApplyColor(goalRenderer, new Color(0.25f, 1.0f, 0.55f), 1.25f);
        }

        private void UpdateGoalFlash(float dt)
        {
            if (m_goalFlashTimer <= 0f || m_flashingGoalRenderer == null) return;
            m_goalFlashTimer = Mathf.Max(0f, m_goalFlashTimer - dt);
            if (m_goalFlashTimer <= 0f)
            {
                ApplyColor(m_flashingGoalRenderer, m_flashingGoalBaseColor, 0.72f);
                m_flashingGoalRenderer = null;
            }
        }

        // --- Procedural Match Scoreboard & Auton Control HUD ---

        private void ResolveSceneReferences()
        {
            if (robotPoseBridge == null) robotPoseBridge = FindObjectOfType<RobotPoseBridge>();
            if (hudCanvas == null)
            {
                var canvasGo = GameObject.Find("SimHudCanvas");
                if (canvasGo != null) hudCanvas = canvasGo.GetComponent<Canvas>();
                if (hudCanvas == null) hudCanvas = FindObjectOfType<Canvas>();
            }
        }

        private void EnsureMatchHudUi()
        {
            if (m_scoreboardBar != null || hudCanvas == null) return;

            // Compact live Match Scoreboard anchored bottom-left (never collides with top HudPanel or TrainingOverlay)
            m_scoreboardBar = new GameObject("MatchScoreboardPanel");
            m_scoreboardBar.transform.SetParent(hudCanvas.transform, false);
            var barImg = m_scoreboardBar.AddComponent<Image>();
            barImg.color = new Color(0.05f, 0.08f, 0.14f, 0.86f);

            var barRt = m_scoreboardBar.GetComponent<RectTransform>();
            barRt.anchorMin = new Vector2(0f, 0f);
            barRt.anchorMax = new Vector2(0f, 0f);
            barRt.pivot = new Vector2(0f, 0f);
            barRt.anchoredPosition = new Vector2(14f, 14f);
            barRt.sizeDelta = new Vector2(540f, 78f);

            m_scoreboardPhaseText = CreateUiText(m_scoreboardBar.transform, "PhaseText", 13, FontStyle.Bold,
                new Color(0.32f, 0.88f, 1.0f), new Vector2(12f, -6f), new Vector2(-12f, -26f));

            m_scoreboardScoreText = CreateUiText(m_scoreboardBar.transform, "ScoreText", 13, FontStyle.Bold,
                Color.white, new Vector2(12f, -28f), new Vector2(-12f, -48f));

            m_scoreboardAutonText = CreateUiText(m_scoreboardBar.transform, "AutonStatusText", 11, FontStyle.Normal,
                new Color(0.84f, 0.90f, 0.96f), new Vector2(12f, -50f), new Vector2(-12f, -72f));

            // Collapsible Match & Auton Overlay Panel (toggled with M)
            m_controlOverlayPanel = new GameObject("MatchAutonOverlayPanel");
            m_controlOverlayPanel.transform.SetParent(hudCanvas.transform, false);
            var panelImg = m_controlOverlayPanel.AddComponent<Image>();
            panelImg.color = new Color(0.06f, 0.09f, 0.16f, 0.92f);

            var panelRt = m_controlOverlayPanel.GetComponent<RectTransform>();
            panelRt.anchorMin = new Vector2(1f, 0f);
            panelRt.anchorMax = new Vector2(1f, 0f);
            panelRt.pivot = new Vector2(1f, 0f);
            panelRt.anchoredPosition = new Vector2(-14f, 14f);
            panelRt.sizeDelta = new Vector2(430f, 212f);

            CreateUiText(m_controlOverlayPanel.transform, "OverlayHeader", 14, FontStyle.Bold,
                new Color(0.32f, 0.88f, 1.0f), new Vector2(12f, -8f), new Vector2(-12f, -28f))
                .text = "MATCH, AUTON & MULTI-DRIVE CONTROLS [M]";

            m_overlayConfigText = CreateUiText(m_controlOverlayPanel.transform, "ConfigText", 12, FontStyle.Normal,
                Color.white, new Vector2(12f, -30f), new Vector2(-12f, -52f));

            m_overlayAutonDetailText = CreateUiText(m_controlOverlayPanel.transform, "AutonDetailText", 11, FontStyle.Italic,
                new Color(0.82f, 0.89f, 0.96f), new Vector2(12f, -52f), new Vector2(-12f, -76f));

            // Row 1: Drive Mode, Speed Profile, Auton Selector
            CreateUiButton(m_controlOverlayPanel.transform, "DriveModeBtn", "Drive [G]",
                new Vector2(12f, -84f), new Vector2(128f, 28f), new Color(0.16f, 0.48f, 0.86f), CycleDriveMode);
            CreateUiButton(m_controlOverlayPanel.transform, "SpeedProfileBtn", "Speed Profile",
                new Vector2(150f, -84f), new Vector2(128f, 28f), new Color(0.20f, 0.50f, 0.72f), CycleSpeedProfile);
            CreateUiButton(m_controlOverlayPanel.transform, "AutonCycleBtn", "Next Auton",
                new Vector2(288f, -84f), new Vector2(130f, 28f), new Color(0.34f, 0.44f, 0.82f), CycleAutonRoutine);

            // Row 2: Match Controls
            CreateUiButton(m_controlOverlayPanel.transform, "RunAutonBtn", "Run Auton",
                new Vector2(12f, -120f), new Vector2(96f, 28f), new Color(0.16f, 0.62f, 0.36f),
                () => SendMatchCommand(MatchCommands.StartAuton));
            CreateUiButton(m_controlOverlayPanel.transform, "StartMatchBtn", "Full Match",
                new Vector2(116f, -120f), new Vector2(96f, 28f), new Color(0.14f, 0.54f, 0.78f),
                () => SendMatchCommand(MatchCommands.StartMatch));
            CreateUiButton(m_controlOverlayPanel.transform, "TeleopBtn", "Teleop",
                new Vector2(220f, -120f), new Vector2(92f, 28f), new Color(0.68f, 0.46f, 0.14f),
                () => SendMatchCommand(MatchCommands.StartTeleop));
            CreateUiButton(m_controlOverlayPanel.transform, "ResetMatchBtn", "Reset",
                new Vector2(320f, -120f), new Vector2(98f, 28f), new Color(0.58f, 0.22f, 0.24f),
                () => SendMatchCommand(MatchCommands.Reset));

            // Row 3: Scoring Actions
            CreateUiButton(m_controlOverlayPanel.transform, "IntakeBtn", "Intake [Z]",
                new Vector2(12f, -156f), new Vector2(128f, 28f), new Color(0.84f, 0.42f, 0.10f), TriggerIntake);
            CreateUiButton(m_controlOverlayPanel.transform, "SpeakerBtn", "Speaker [X]",
                new Vector2(150f, -156f), new Vector2(128f, 28f), new Color(0.16f, 0.60f, 0.82f), TriggerShootSpeaker);
            CreateUiButton(m_controlOverlayPanel.transform, "AmpBtn", "Amp [C]",
                new Vector2(288f, -156f), new Vector2(130f, 28f), new Color(0.72f, 0.56f, 0.12f), TriggerScoreAmp);

            m_overlayToastText = CreateUiText(m_controlOverlayPanel.transform, "ToastText", 12, FontStyle.Bold,
                new Color(0.28f, 0.96f, 0.56f), new Vector2(12f, -188f), new Vector2(-12f, -208f));

            m_controlOverlayPanel.SetActive(m_overlayOpen);
        }

        private void RefreshHudUi()
        {
            if (m_scoreboardBar == null) return;

            MatchScoringState s = m_currentState;
            string phaseStr = MatchPhaseUtil.ToNtString(s.Phase);
            string clockStr = FormatClock(s.TimeRemainingSec);
            string pieceChip = s.HasGamePiece ? "NOTE: CARRYING" : "NOTE: EMPTY";
            string leaveChip = s.LeaveBonusAwarded ? "YES (+2)" : "NO";

            m_scoreboardPhaseText.text =
                $"MATCH: {phaseStr} ({clockStr}) | {pieceChip} | Drive [G]: {DriveModeUtil.GetDisplayName(s.DriveMode)}";

            m_scoreboardScoreText.text =
                $"TOTAL: {s.TotalScore} pts  (Auto: {s.AutoScore}  Teleop: {s.TeleopScore}) | Spk: {s.SpeakerCount}  Amp: {s.AmpCount}  Leave: {leaveChip}";

            AutonRoutineDef routine = AutonCatalog.GetByIdOrDefault(s.AutonSelected);
            string stepInfo = string.IsNullOrEmpty(s.AutonStep) ? routine.Name : $"{routine.Id}: {s.AutonStep}";
            string toastSuffix = m_toastTimer > 0f && !string.IsNullOrEmpty(m_toastText) ? $"  >> {m_toastText}" : "";
            m_scoreboardAutonText.text = $"Auton: {stepInfo} | [M] Overlay  [Z] Intake  [X] Spk  [C] Amp  [Space] Smart{toastSuffix}";

            if (m_controlOverlayPanel != null && m_controlOverlayPanel.activeSelf)
            {
                SpeedProfileSpec speedSpec = SpeedProfileUtil.GetSpec(s.SpeedProfile);
                m_overlayConfigText.text =
                    $"Mode: {DriveModeUtil.GetDisplayName(s.DriveMode)} | Speed: {speedSpec.DisplayName}";
                m_overlayAutonDetailText.text =
                    $"Auton: {routine.Name} ({routine.ExpectedPoints} pts) — {DriveModeUtil.GetControlsLegend(s.DriveMode)}";
                m_overlayToastText.text = m_toastTimer > 0f ? m_toastText : s.LastEvent;
            }
        }

        private void ShowToast(string message)
        {
            m_toastText = message ?? string.Empty;
            m_toastTimer = eventToastDurationSec;
        }

        private static string FormatClock(double seconds)
        {
            double clamped = Math.Max(0.0, seconds);
            int mins = (int)(clamped / 60.0);
            double secs = clamped - (mins * 60.0);
            return mins > 0 ? $"{mins}:{secs:00.0}" : $"{secs:0.0}s";
        }

        private GameObject CreateStructurePart(
            PrimitiveType primitive,
            string name,
            Transform parent,
            Vector3 localPos,
            Quaternion localRot,
            Vector3 localScale,
            Color color,
            float emission = 0f)
        {
            var go = GameObject.CreatePrimitive(primitive);
            go.name = name;
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localRotation = localRot;
            go.transform.localScale = localScale;
            Destroy(go.GetComponent<Collider>());
            ApplyColor(go.GetComponent<Renderer>(), color, emission);
            return go;
        }

        private void ApplyColor(Renderer renderer, Color color, float emissionIntensity)
        {
            if (renderer == null || renderer.material == null) return;
            Material mat = renderer.material;
            m_ownedMaterials.Add(mat);
            mat.color = color;
            if (emissionIntensity > 0f && mat.HasProperty("_EmissionColor"))
            {
                mat.EnableKeyword("_EMISSION");
                mat.SetColor("_EmissionColor", color * emissionIntensity);
            }
        }

        private static Text CreateUiText(
            Transform parent,
            string name,
            int fontSize,
            FontStyle style,
            Color color,
            Vector2 offsetMin,
            Vector2 offsetMax)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            var text = go.AddComponent<Text>();
            text.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            text.fontSize = fontSize;
            text.fontStyle = style;
            text.color = color;
            text.alignment = TextAnchor.MiddleLeft;

            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = new Vector2(0f, 1f);
            rt.anchorMax = new Vector2(1f, 1f);
            rt.pivot = new Vector2(0.5f, 1f);
            rt.offsetMin = new Vector2(offsetMin.x, offsetMax.y);
            rt.offsetMax = new Vector2(offsetMax.x, offsetMin.y);
            return text;
        }

        private Button CreateUiButton(
            Transform parent,
            string name,
            string label,
            Vector2 anchoredPos,
            Vector2 size,
            Color bgColor,
            UnityEngine.Events.UnityAction onClick)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            var img = go.AddComponent<Image>();
            img.color = bgColor;
            var btn = go.AddComponent<Button>();
            btn.onClick.AddListener(onClick);
            m_createdButtons.Add(btn);

            var rt = go.GetComponent<RectTransform>();
            rt.anchorMin = new Vector2(0f, 1f);
            rt.anchorMax = new Vector2(0f, 1f);
            rt.pivot = new Vector2(0f, 1f);
            rt.anchoredPosition = anchoredPos;
            rt.sizeDelta = size;

            var lblGo = new GameObject("Label");
            lblGo.transform.SetParent(go.transform, false);
            var lbl = lblGo.AddComponent<Text>();
            lbl.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            lbl.fontSize = 11;
            lbl.fontStyle = FontStyle.Bold;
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
