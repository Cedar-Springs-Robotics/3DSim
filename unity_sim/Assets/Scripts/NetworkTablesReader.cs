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
        public float maxDriveSpeedMetersPerSec = 3.5f;
        public float maxTurnRateRadPerSec = 3.0f;

        private Nt4WebSocketClient m_client;
        private double m_resetCounter = 0.0;
        private bool m_fieldRelative = true;
        private bool m_wasSendingDrive = false;

        public Uri ServerUri => m_client?.ServerUri;
        public double UpdatesPerSecond => m_client?.GetUpdatesPerSecond() ?? 0.0;
        public long TotalFramesReceived => m_client?.TotalFramesReceived ?? 0;
        public string LastError => m_client?.LastError;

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
            if (!enableKeyboardDrive || m_client == null || !m_client.IsConnected)
            {
                return;
            }

            if (Input.GetKeyDown(KeyCode.F))
            {
                m_fieldRelative = !m_fieldRelative;
                m_client.PublishBool(Nt4Topics.InputFieldRelative, m_fieldRelative);
            }

            if (Input.GetKeyDown(KeyCode.Backspace))
            {
                PublishReset();
            }

            float fwd = (Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1f : 0f)
                      - (Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1f : 0f);
            float strafe = (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1f : 0f)
                         - (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1f : 0f);
            float omega = (Input.GetKey(KeyCode.Q) ? 1f : 0f)
                        - (Input.GetKey(KeyCode.E) ? 1f : 0f);

            float scale = Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift) ? 0.4f : 1.0f;
            bool hasInput = Mathf.Abs(fwd) > 0.001f || Mathf.Abs(strafe) > 0.001f || Mathf.Abs(omega) > 0.001f;

            if (hasInput || m_wasSendingDrive)
            {
                PublishDriveInput(
                    fwd * maxDriveSpeedMetersPerSec * scale,
                    strafe * maxDriveSpeedMetersPerSec * scale,
                    omega * maxTurnRateRadPerSec * scale,
                    m_fieldRelative);
                m_wasSendingDrive = hasInput;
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
            if (m_client != null && m_client.IsConnected)
            {
                m_client.PublishBool(Nt4Topics.InputFieldRelative, m_fieldRelative);
            }
        }
    }
}
