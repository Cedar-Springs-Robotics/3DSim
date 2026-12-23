using System;
using FrcSim.Core;
using UnityEngine;

namespace FrcSim
{
    /// <summary>
    /// Singleton MonoBehaviour wrapping pure-C# Nt4WebSocketClient (official WPILib NT4 v4.1 WebSocket protocol).
    /// Zero native ntcore.dll dependency — runs identically on macOS (Apple Silicon / Metal), Windows, and Linux.
    /// </summary>
    public class NetworkTablesReader : MonoBehaviour
    {
        public static NetworkTablesReader Instance { get; private set; }

        [Header("NT4 Server Connection (env vars NT4_URL / NT4_HOST / NT4_PORT override)")]
        public string serverHost = Nt4Protocol.DefaultHost;
        public int serverPort = Nt4Protocol.DefaultPort;
        [Tooltip("Optional full WebSocket URL override, e.g. ws://127.0.0.1:5810/nt/frc-unity-sim")]
        public string urlOverride = "";
        public string clientName = Nt4Protocol.DefaultClientName;

        [Header("Optional Keyboard Teleop Publishing (WASD / QE / F / Backspace)")]
        public bool enableKeyboardDrive = true;
        public float maxDriveSpeedMetersPerSec = 4.8f;
        public float maxTurnRateRadPerSec = 5.5f;

        private Nt4WebSocketClient m_client;
        private double m_resetCounter = 0.0;
        private bool m_fieldRelative = true;
        private bool m_wasSendingDrive = false;
        private DriveMode m_driveMode = DriveMode.SwerveField;
        private SpeedProfile m_speedProfile = SpeedProfile.Standard;
        private readonly MonotonicSequenceCounter m_matchCommandSeq = new MonotonicSequenceCounter();
        private readonly MonotonicSequenceCounter m_scoringCommandSeq = new MonotonicSequenceCounter();

        public Uri ServerUri => m_client?.ServerUri;
        public double UpdatesPerSecond => m_client?.GetUpdatesPerSecond() ?? 0.0;
        public long TotalFramesReceived => m_client?.TotalFramesReceived ?? 0;
        public string LastError => m_client?.LastError;
        public DriveMode ActiveDriveMode => m_driveMode;
        public SpeedProfile ActiveSpeedProfile => m_speedProfile;

        private void Awake()
        {
            if (Instance != null && Instance != this)
            {
                Destroy(gameObject);
                return;
            }
            Instance = this;
            DontDestroyOnLoad(gameObject);
        }

        private void Start()
        {
            Uri uri = Nt4Protocol.BuildWebSocketUri(urlOverride, serverHost, serverPort, clientName);
            m_client = new Nt4WebSocketClient(uri, new[] { Nt4Topics.SimPrefix }, periodicSeconds: 0.02);
            m_client.ConnectionStateChanged += connected =>
            {
                Debug.Log($"[NT4] {(connected ? "Connected to" : "Disconnected from")} {uri}");
            };
            m_client.Start();
            Debug.Log($"[NT4] Connecting to {uri} (v4.1 WebSocket)");
        }

        private void Update()
        {
            if (m_client == null || !m_client.IsConnected)
            {
                return;
            }

            if (m_client.TryGetFrame(Nt4Topics.RobotDriveMode, out var driveModeFrame))
            {
                m_driveMode = DriveModeUtil.ParseNtString(driveModeFrame.AsString(), m_driveMode);
                if (m_driveMode == DriveMode.SwerveField) m_fieldRelative = true;
                else if (m_driveMode == DriveMode.SwerveRobot) m_fieldRelative = false;
            }

            if (m_client.TryGetFrame(Nt4Topics.RobotSpeedProfile, out var speedProfileFrame))
            {
                m_speedProfile = SpeedProfileUtil.ParseNtString(speedProfileFrame.AsString(), m_speedProfile);
            }

            if (!enableKeyboardDrive)
            {
                return;
            }

            if (Input.GetKeyDown(KeyCode.F))
            {
                m_fieldRelative = !m_fieldRelative;
                m_driveMode = m_fieldRelative ? DriveMode.SwerveField : DriveMode.SwerveRobot;
                m_client.PublishBool(Nt4Topics.InputFieldRelative, m_fieldRelative);
                m_client.PublishString(Nt4Topics.ControlDriveMode, DriveModeUtil.ToNtString(m_driveMode));
            }

            if (Input.GetKeyDown(KeyCode.Backspace))
            {
                PublishReset();
            }

            float precisionScale = Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift) ? 0.4f : 1.0f;

            if (m_driveMode == DriveMode.Tank)
            {
                float leftTrack = (Input.GetKey(KeyCode.W) ? 1f : 0f)
                                - (Input.GetKey(KeyCode.S) ? 1f : 0f);
                float rightTrack = (Input.GetKey(KeyCode.UpArrow) || Input.GetKey(KeyCode.I) ? 1f : 0f)
                                 - (Input.GetKey(KeyCode.DownArrow) || Input.GetKey(KeyCode.K) ? 1f : 0f);

                bool hasInput = Mathf.Abs(leftTrack) > 0.001f || Mathf.Abs(rightTrack) > 0.001f;
                if (hasInput || m_wasSendingDrive)
                {
                    PublishTankInput(leftTrack * precisionScale, rightTrack * precisionScale);
                    m_wasSendingDrive = hasInput;
                }
                return;
            }

            if (m_driveMode == DriveMode.Arcade)
            {
                float throttle = (Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1f : 0f)
                               - (Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1f : 0f);
                float turn = (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1f : 0f)
                           - (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1f : 0f);

                bool hasInput = Mathf.Abs(throttle) > 0.001f || Mathf.Abs(turn) > 0.001f;
                if (hasInput || m_wasSendingDrive)
                {
                    PublishArcadeInput(throttle * precisionScale, turn * precisionScale);
                    m_wasSendingDrive = hasInput;
                }
                return;
            }

            SpeedProfileSpec spec = SpeedProfileUtil.GetSpec(m_speedProfile);
            float maxLinear = (float)spec.MaxLinearSpeedMps;
            float maxAngular = (float)spec.MaxAngularSpeedRadPerSec;

            float fwd = (Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1f : 0f)
                      - (Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1f : 0f);
            float strafe = (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1f : 0f)
                         - (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1f : 0f);
            float omega = (Input.GetKey(KeyCode.Q) ? 1f : 0f)
                        - (Input.GetKey(KeyCode.E) ? 1f : 0f);

            bool hasSwerveInput = Mathf.Abs(fwd) > 0.001f || Mathf.Abs(strafe) > 0.001f || Mathf.Abs(omega) > 0.001f;

            if (hasSwerveInput || m_wasSendingDrive)
            {
                PublishDriveInput(
                    fwd * maxLinear * precisionScale,
                    strafe * maxLinear * precisionScale,
                    omega * maxAngular * precisionScale,
                    m_driveMode == DriveMode.SwerveField);
                m_wasSendingDrive = hasSwerveInput;
            }
        }

        private void OnDestroy()
        {
            if (Instance == this)
            {
                Instance = null;
            }
            m_client?.Dispose();
            m_client = null;
        }

        private void OnApplicationQuit()
        {
            m_client?.Dispose();
            m_client = null;
        }

        // --- 50 Hz Telemetry Getters ---

        public bool IsConnected() => m_client != null && m_client.IsConnected;

        public double GetRobotX() => m_client?.GetDouble(Nt4Topics.RobotX, 2.0) ?? 2.0;
        public double GetRobotY() => m_client?.GetDouble(Nt4Topics.RobotY, 4.115) ?? 4.115;
        public double GetRobotHeadingDeg() => m_client?.GetDouble(Nt4Topics.RobotHeading, 0.0) ?? 0.0;
        public double GetRobotVx() => m_client?.GetDouble(Nt4Topics.RobotVx, 0.0) ?? 0.0;
        public double GetRobotVy() => m_client?.GetDouble(Nt4Topics.RobotVy, 0.0) ?? 0.0;
        public double GetRobotOmegaDegPerSec() => m_client?.GetDouble(Nt4Topics.RobotOmega, 0.0) ?? 0.0;
        public bool GetFieldRelative() => m_client?.GetBool(Nt4Topics.RobotFieldRelative, true) ?? true;
        public string GetMode() => m_client?.GetString(Nt4Topics.RobotMode, "visual") ?? "visual";
        public double GetHeartbeat() => m_client?.GetDouble(Nt4Topics.RobotHeartbeat, 0.0) ?? 0.0;
        public string GetDriveMode() => m_client?.GetString(Nt4Topics.RobotDriveMode, DriveModeUtil.ToNtString(m_driveMode)) ?? DriveModeUtil.ToNtString(m_driveMode);
        public DriveMode GetDriveModeEnum() => DriveModeUtil.ParseNtString(GetDriveMode(), m_driveMode);
        public string GetSpeedProfile() => m_client?.GetString(Nt4Topics.RobotSpeedProfile, SpeedProfileUtil.ToNtString(m_speedProfile)) ?? SpeedProfileUtil.ToNtString(m_speedProfile);
        public SpeedProfile GetSpeedProfileEnum() => SpeedProfileUtil.ParseNtString(GetSpeedProfile(), m_speedProfile);

        public string GetMatchPhase() => m_client?.GetString(Nt4Topics.MatchPhase, MatchPhaseUtil.StandbyId) ?? MatchPhaseUtil.StandbyId;
        public MatchPhase GetMatchPhaseEnum() => MatchPhaseUtil.ParseNtString(GetMatchPhase(), MatchPhase.Standby);
        public double GetMatchTimeRemaining() => m_client?.GetDouble(Nt4Topics.MatchTimeRemaining, 0.0) ?? 0.0;
        public string GetMatchAutonSelected() => m_client?.GetString(Nt4Topics.MatchAutonSelected, AutonCatalog.TwoPieceCenterId) ?? AutonCatalog.TwoPieceCenterId;
        public string GetMatchAutonStep() => m_client?.GetString(Nt4Topics.MatchAutonStep, string.Empty) ?? string.Empty;

        public bool GetHasGamePiece() => m_client?.GetBool(Nt4Topics.ScoringHasGamePiece, false) ?? false;
        public double GetTotalScore() => m_client?.GetDouble(Nt4Topics.ScoringTotalScore, 0.0) ?? 0.0;
        public double GetAutoScore() => m_client?.GetDouble(Nt4Topics.ScoringAutoScore, 0.0) ?? 0.0;
        public double GetTeleopScore() => m_client?.GetDouble(Nt4Topics.ScoringTeleopScore, 0.0) ?? 0.0;
        public double GetSpeakerCount() => m_client?.GetDouble(Nt4Topics.ScoringSpeakerCount, 0.0) ?? 0.0;
        public double GetAmpCount() => m_client?.GetDouble(Nt4Topics.ScoringAmpCount, 0.0) ?? 0.0;
        public bool GetLeaveBonus() => m_client?.GetBool(Nt4Topics.ScoringLeaveBonus, false) ?? false;
        public string GetScoringLastEvent() => m_client?.GetString(Nt4Topics.ScoringLastEvent, string.Empty) ?? string.Empty;
        public double GetScoringLastEventSeq() => m_client?.GetDouble(Nt4Topics.ScoringLastEventSeq, 0.0) ?? 0.0;

        public MatchScoringState GetMatchScoringState()
        {
            return new MatchScoringState
            {
                DriveMode = GetDriveModeEnum(),
                SpeedProfile = GetSpeedProfileEnum(),
                Phase = GetMatchPhaseEnum(),
                TimeRemainingSec = GetMatchTimeRemaining(),
                AutonSelected = GetMatchAutonSelected(),
                AutonStep = GetMatchAutonStep(),
                HasGamePiece = GetHasGamePiece(),
                TotalScore = (int)Math.Round(GetTotalScore()),
                AutoScore = (int)Math.Round(GetAutoScore()),
                TeleopScore = (int)Math.Round(GetTeleopScore()),
                SpeakerCount = (int)Math.Round(GetSpeakerCount()),
                AmpCount = (int)Math.Round(GetAmpCount()),
                LeaveBonusAwarded = GetLeaveBonus(),
                LastEvent = GetScoringLastEvent(),
                LastEventSeq = (long)Math.Round(GetScoringLastEventSeq())
            };
        }

        public double GetModuleAngle(int index)
            => m_client?.GetDouble(Nt4Topics.ModuleAngle(index), 0.0) ?? 0.0;

        public double GetModuleSpeed(int index)
            => m_client?.GetDouble(Nt4Topics.ModuleSpeed(index), 0.0) ?? 0.0;

        // --- Control Publishers ---

        public void PublishDriveInput(double vx, double vy, double omega, bool fieldRelative)
        {
            if (m_client == null) return;
            m_client.PublishDouble(Nt4Topics.InputVx, vx);
            m_client.PublishDouble(Nt4Topics.InputVy, vy);
            m_client.PublishDouble(Nt4Topics.InputOmega, omega);
            m_client.PublishBool(Nt4Topics.InputFieldRelative, fieldRelative);
        }

        public void PublishTankInput(double leftTrack, double rightTrack)
        {
            if (m_client == null) return;
            m_client.PublishDouble(Nt4Topics.InputLeftTrack, leftTrack);
            m_client.PublishDouble(Nt4Topics.InputRightTrack, rightTrack);
        }

        public void PublishArcadeInput(double throttle, double turn)
        {
            if (m_client == null) return;
            m_client.PublishDouble(Nt4Topics.InputThrottle, throttle);
            m_client.PublishDouble(Nt4Topics.InputTurn, turn);
        }

        public void PublishDriveMode(DriveMode mode)
        {
            PublishDriveMode(DriveModeUtil.ToNtString(mode));
        }

        public void PublishDriveMode(string driveMode)
        {
            DriveMode parsed = DriveModeUtil.ParseNtString(driveMode, m_driveMode);
            m_driveMode = parsed;
            if (parsed == DriveMode.SwerveField) m_fieldRelative = true;
            else if (parsed == DriveMode.SwerveRobot) m_fieldRelative = false;

            if (m_client == null) return;
            m_client.PublishString(Nt4Topics.ControlDriveMode, DriveModeUtil.ToNtString(parsed));
            if (parsed == DriveMode.SwerveField || parsed == DriveMode.SwerveRobot)
            {
                m_client.PublishBool(Nt4Topics.InputFieldRelative, m_fieldRelative);
            }
        }

        public void PublishSpeedProfile(SpeedProfile profile)
        {
            PublishSpeedProfile(SpeedProfileUtil.ToNtString(profile));
        }

        public void PublishSpeedProfile(string speedProfile)
        {
            SpeedProfile parsed = SpeedProfileUtil.ParseNtString(speedProfile, m_speedProfile);
            m_speedProfile = parsed;
            if (m_client == null) return;
            m_client.PublishString(Nt4Topics.ControlSpeedProfile, SpeedProfileUtil.ToNtString(parsed));
        }

        public void PublishAutonSelected(string autonId)
        {
            AutonRoutineDef routine = AutonCatalog.GetByIdOrDefault(autonId);
            if (m_client == null) return;
            m_client.PublishString(Nt4Topics.AutonSelected, routine.Id);
        }

        public double PublishMatchCommand(string command)
        {
            double seq = m_matchCommandSeq.Next();
            if (m_client == null || string.IsNullOrWhiteSpace(command)) return seq;
            m_client.PublishString(Nt4Topics.MatchCommand, command.Trim());
            m_client.PublishDouble(Nt4Topics.MatchCommandSeq, seq);
            return seq;
        }

        public double PublishScoringCommand(string command)
        {
            double seq = m_scoringCommandSeq.Next();
            if (m_client == null || string.IsNullOrWhiteSpace(command)) return seq;
            m_client.PublishString(Nt4Topics.ScoringCommand, command.Trim());
            m_client.PublishDouble(Nt4Topics.ScoringCommandSeq, seq);
            return seq;
        }

        public void PublishReset(double resetX = 2.0, double resetY = 4.115, double resetHeadingDeg = 0.0)
        {
            if (m_client == null) return;
            m_resetCounter += 1.0;
            m_client.PublishDouble(Nt4Topics.ControlResetX, resetX);
            m_client.PublishDouble(Nt4Topics.ControlResetY, resetY);
            m_client.PublishDouble(Nt4Topics.ControlResetHeading, resetHeadingDeg);
            m_client.PublishDouble(Nt4Topics.ControlReset, m_resetCounter);
        }

        public void PublishMode(string mode)
        {
            if (m_client == null) return;
            string normalized = string.Equals(mode, "physics", StringComparison.OrdinalIgnoreCase) ? "physics" : "visual";
            m_client.PublishString(Nt4Topics.ControlMode, normalized);
        }

        public void SetFieldRelative(bool fieldRelative)
        {
            m_fieldRelative = fieldRelative;
            if (m_driveMode == DriveMode.SwerveField || m_driveMode == DriveMode.SwerveRobot)
            {
                m_driveMode = fieldRelative ? DriveMode.SwerveField : DriveMode.SwerveRobot;
            }
            if (m_client != null && m_client.IsConnected)
            {
                m_client.PublishBool(Nt4Topics.InputFieldRelative, m_fieldRelative);
                m_client.PublishString(Nt4Topics.ControlDriveMode, DriveModeUtil.ToNtString(m_driveMode));
            }
        }
    }
}
