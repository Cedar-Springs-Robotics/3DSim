using System;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;

namespace FrcSim
{
    public enum CadUnitScale
    {
        Meters = 0,
        Millimeters = 1,
        Inches = 2
    }

    /// <summary>
    /// Loads .glb / .gltf CAD exports from Fusion 360 or Onshape at runtime (using glTFast when installed)
    /// with configurable unit scale presets (m / mm / in) and Z-up -> Y-up orientation fix.
    /// Preserves the parent Robot_Visual transform, Robot_Proxy colliders, and SwerveVisualizer modules.
    /// </summary>
    public class RuntimeGlbLoader : MonoBehaviour
    {
        [Header("CAD Model Source")]
        [Tooltip("Relative to Assets/ or absolute path/URL to a .glb/.gltf file.")]
        public string modelPath = "Models/CAD/RobotVisual.glb";
        public Transform visualContainer;
        public bool loadOnStart = false;

        [Header("CAD Import Presets")]
        public CadUnitScale unitScale = CadUnitScale.Meters;
        [Tooltip("Enable if CAD was exported with Z-up (common in Fusion 360 / SolidWorks).")]
        public bool convertZUpToYUp = false;
        public float extraYawDegrees = 0f;
        public Vector3 positionOffset = Vector3.zero;

        private GameObject m_loadedInstance;
#if GLTFAST
        private GLTFast.GltfImport m_gltfImport;
#endif

        public static float GetScaleFactor(CadUnitScale preset)
        {
            switch (preset)
            {
                case CadUnitScale.Millimeters: return 0.001f;
                case CadUnitScale.Inches: return 0.0254f;
                default: return 1.0f;
            }
        }

        private async void Start()
        {
            if (!loadOnStart) return;
            try
            {
                await LoadModelAsync(ResolveModelUri(modelPath));
            }
            catch (Exception ex)
            {
                Debug.LogException(ex, this);
            }
        }

        private void OnDestroy()
        {
            ClearLoadedModel();
        }

        public string ResolveModelUri(string pathOrUrl)
        {
            if (string.IsNullOrWhiteSpace(pathOrUrl)) return string.Empty;
            if (pathOrUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                pathOrUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                pathOrUrl.StartsWith("file://", StringComparison.OrdinalIgnoreCase))
            {
                return pathOrUrl;
            }

            string fullPath = Path.IsPathRooted(pathOrUrl)
                ? pathOrUrl
                : Path.Combine(Application.dataPath, pathOrUrl);
            return new Uri(fullPath).AbsoluteUri;
        }

        public async Task<bool> LoadModelAsync(string uri)
        {
            if (string.IsNullOrWhiteSpace(uri))
            {
                Debug.LogWarning("[RuntimeGlbLoader] Empty model URI.");
                return false;
            }

#if GLTFAST
            var gltf = new GLTFast.GltfImport();
            bool loaded = await gltf.Load(uri);
            if (this == null)
            {
                gltf.Dispose();
                return false;
            }
            if (!loaded)
            {
                gltf.Dispose();
                Debug.LogError($"[RuntimeGlbLoader] Failed to load glTF/GLB from {uri}");
                return false;
            }

            ClearLoadedModel();
            Transform activeContainer = visualContainer != null ? visualContainer : transform;
            if (activeContainer == null)
            {
                gltf.Dispose();
                return false;
            }

            var instance = new GameObject("CAD_Model_Instance");
            instance.transform.SetParent(activeContainer, false);
            bool instantiated = await gltf.InstantiateMainSceneAsync(instance.transform);
            if (this == null)
            {
                if (instance != null) Destroy(instance);
                gltf.Dispose();
                return false;
            }
            if (!instantiated)
            {
                if (instance != null) Destroy(instance);
                gltf.Dispose();
                return false;
            }

            m_gltfImport = gltf;
            m_loadedInstance = instance;
            ApplyTransformPreset(m_loadedInstance.transform);
            Debug.Log($"[RuntimeGlbLoader] Loaded CAD model from {uri} (scale={GetScaleFactor(unitScale)}, zUpFix={convertZUpToYUp})");
            return true;
#else
            await Task.CompletedTask;
            Debug.Log($"[RuntimeGlbLoader] glTFast package (com.unity.cloud.gltfast) imports '{uri}' automatically in Unity Editor. Add scripting define GLTFAST for runtime URL loading.");
            return false;
#endif
        }

        public void ApplyTransformPreset(Transform target)
        {
            if (target == null) return;
            float s = GetScaleFactor(unitScale);
            target.localScale = new Vector3(s, s, s);
            float pitchX = convertZUpToYUp ? -90f : 0f;
            target.localRotation = Quaternion.Euler(pitchX, extraYawDegrees, 0f);
            target.localPosition = positionOffset;
        }

        public void ClearLoadedModel()
        {
            if (m_loadedInstance != null)
            {
                Destroy(m_loadedInstance);
                m_loadedInstance = null;
            }
#if GLTFAST
            if (m_gltfImport != null)
            {
                m_gltfImport.Dispose();
                m_gltfImport = null;
            }
#endif
        }
    }
}
