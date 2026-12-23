using FrcSim.Core;
using UnityEngine;
using UnityEngine.UI;

namespace FrcSim
{
    /// <summary>
    /// UI Button + 'P' hotkey toggle between Visual-Only and Physics-Interaction modes.
    /// Updates RobotPoseBridge (Rigidbody.isKinematic + colliders) and publishes /sim/control/mode to NT4.
    /// </summary>
    public class ModeToggle : MonoBehaviour
    {
        [Header("References")]
        public RobotPoseBridge robotPoseBridge;
        public Button toggleButton;
        public TMPro.TextMeshProUGUI statusText;
        public Text fallbackUiText;

        [Header("Hotkey")]
        public KeyCode toggleKey = KeyCode.P;

        private void Start()
        {
            if (toggleButton != null)
            {
                toggleButton.onClick.AddListener(Toggle);
            }
            if (robotPoseBridge != null)
            {
                robotPoseBridge.PhysicsModeChanged += OnPhysicsModeChanged;
            }
            UpdateText();
        }

        private void OnDestroy()
        {
            if (toggleButton != null)
            {
                toggleButton.onClick.RemoveListener(Toggle);
            }
            if (robotPoseBridge != null)
            {
                robotPoseBridge.PhysicsModeChanged -= OnPhysicsModeChanged;
            }
        }

        private void OnPhysicsModeChanged(bool _)
        {
            UpdateText();
        }

        private void Update()
        {
            if (Input.GetKeyDown(toggleKey))
            {
                Toggle();
            }
        }

        public void Toggle()
        {
            if (robotPoseBridge == null) return;

            bool nextPhysics = !robotPoseBridge.usePhysicsMode;
            robotPoseBridge.SetPhysicsMode(nextPhysics);

            string ntMode = PoseBridgeMath.ToNtModeString(robotPoseBridge.CurrentMode);
            NetworkTablesReader.Instance?.PublishMode(ntMode);

            UpdateText();
        }

        public void UpdateText()
        {
            if (robotPoseBridge == null) return;

            string label = robotPoseBridge.usePhysicsMode
                ? "Mode [P]: PHYSICS (Collides & Pushes Game Pieces)"
                : "Mode [P]: VISUAL ONLY (No Collision)";

            if (statusText != null) statusText.text = label;
            if (fallbackUiText != null) fallbackUiText.text = label;
            Debug.Log("[Sim Mode] " + label);
        }
    }
}
