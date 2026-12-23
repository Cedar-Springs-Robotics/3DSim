using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;

namespace FrcSim.Core
{
    public enum Nt4TypeCode
    {
        Boolean = 0,
        Double = 1,
        Int = 2,
        Float = 3,
        String = 4,
        Raw = 5,
        BooleanArray = 16,
        DoubleArray = 17,
        IntArray = 18,
        FloatArray = 19,
        StringArray = 20
    }

    public static class Nt4Topics
    {
        public const string SimPrefix = "/sim/";

        public const string RobotX = "/sim/robot/x";
        public const string RobotY = "/sim/robot/y";
        public const string RobotHeading = "/sim/robot/heading";
        public const string RobotVx = "/sim/robot/vx";
        public const string RobotVy = "/sim/robot/vy";
        public const string RobotOmega = "/sim/robot/omega";
        public const string RobotFieldRelative = "/sim/robot/fieldRelative";
        public const string RobotMode = "/sim/robot/mode";
        public const string RobotHeartbeat = "/sim/robot/heartbeat";
        public const string RobotDriveMode = "/sim/robot/driveMode";
        public const string RobotSpeedProfile = "/sim/robot/speedProfile";

        public static string ModuleAngle(int index) => $"/sim/modules/{index}/angle";
        public static string ModuleSpeed(int index) => $"/sim/modules/{index}/speed";

        public const string MatchPhase = "/sim/match/phase";
        public const string MatchTimeRemaining = "/sim/match/timeRemaining";
        public const string MatchAutonSelected = "/sim/match/autonSelected";
        public const string MatchAutonStep = "/sim/match/autonStep";

        public const string ScoringHasGamePiece = "/sim/scoring/hasGamePiece";
        public const string ScoringTotalScore = "/sim/scoring/totalScore";
        public const string ScoringAutoScore = "/sim/scoring/autoScore";
        public const string ScoringTeleopScore = "/sim/scoring/teleopScore";
        public const string ScoringSpeakerCount = "/sim/scoring/speakerCount";
        public const string ScoringAmpCount = "/sim/scoring/ampCount";
        public const string ScoringLeaveBonus = "/sim/scoring/leaveBonus";
        public const string ScoringLastEvent = "/sim/scoring/lastEvent";
        public const string ScoringLastEventSeq = "/sim/scoring/lastEventSeq";

        public const string InputVx = "/sim/input/vx";
        public const string InputVy = "/sim/input/vy";
        public const string InputOmega = "/sim/input/omega";
        public const string InputFieldRelative = "/sim/input/fieldRelative";
        public const string InputLeftTrack = "/sim/input/leftTrack";
        public const string InputRightTrack = "/sim/input/rightTrack";
        public const string InputThrottle = "/sim/input/throttle";
        public const string InputTurn = "/sim/input/turn";

        public const string ControlReset = "/sim/control/reset";
        public const string ControlResetX = "/sim/control/resetX";
        public const string ControlResetY = "/sim/control/resetY";
        public const string ControlResetHeading = "/sim/control/resetHeading";
        public const string ControlMode = "/sim/control/mode";
        public const string ControlDriveMode = "/sim/control/driveMode";
        public const string ControlSpeedProfile = "/sim/control/speedProfile";

        public const string AutonSelected = "/sim/auton/selected";
        public const string MatchCommand = "/sim/match/command";
        public const string MatchCommandSeq = "/sim/match/commandSeq";
        public const string ScoringCommand = "/sim/scoring/command";
        public const string ScoringCommandSeq = "/sim/scoring/commandSeq";
    }

    public sealed class Nt4ServerMessage
    {
        public string Method { get; set; }
        public string Name { get; set; }
        public int Id { get; set; }
        public string Type { get; set; }
        public int PubUid { get; set; } = -1;
    }

    public readonly struct Nt4ValueFrame
    {
        public int TopicId { get; }
        public long TimestampUs { get; }
        public Nt4TypeCode TypeCode { get; }
        public object Value { get; }

        public Nt4ValueFrame(int topicId, long timestampUs, Nt4TypeCode typeCode, object value)
        {
            TopicId = topicId;
            TimestampUs = timestampUs;
            TypeCode = typeCode;
            Value = value;
        }

        public double AsDouble(double defaultValue = 0.0)
        {
            if (Value == null) return defaultValue;
            double result;
            switch (Value)
            {
                case double d:
                    result = d;
                    break;
                case float f:
                    result = f;
                    break;
                case long l:
                    return l;
                case int i:
                    return i;
                case ulong ul:
                    return ul;
                case bool b:
                    return b ? 1.0 : 0.0;
                default:
                    if (!double.TryParse(Value.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out result))
                    {
                        return defaultValue;
                    }
                    break;
            }

            return (double.IsNaN(result) || double.IsInfinity(result)) ? defaultValue : result;
        }

        public bool AsBool(bool defaultValue = false)
        {
            if (Value == null) return defaultValue;
            switch (Value)
            {
                case bool b: return b;
                case long l: return l != 0;
                case int i: return i != 0;
                case double d:
                    return (double.IsNaN(d) || double.IsInfinity(d)) ? defaultValue : Math.Abs(d) > 1e-12;
                case string s:
                    return bool.TryParse(s, out bool parsed) ? parsed : defaultValue;
                default:
                    return defaultValue;
            }
        }

        public long AsLong(long defaultValue = 0)
        {
            if (Value == null) return defaultValue;
            switch (Value)
            {
                case long l: return l;
                case int i: return i;
                case ulong ul: return unchecked((long)ul);
                case double d:
                    if (double.IsNaN(d) || double.IsInfinity(d) || d < long.MinValue || d > long.MaxValue)
                        return defaultValue;
                    return (long)d;
                case float f:
                    if (float.IsNaN(f) || float.IsInfinity(f) || f < long.MinValue || f > long.MaxValue)
                        return defaultValue;
                    return (long)f;
                case bool b: return b ? 1 : 0;
                default:
                    return long.TryParse(Value.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out long parsed)
                        ? parsed
                        : defaultValue;
            }
        }

        public string AsString(string defaultValue = "")
        {
            return Value?.ToString() ?? defaultValue;
        }
    }

    /// <summary>
    /// Official WPILib NetworkTables v4.1 WebSocket protocol message builders and parsers.
    /// Zero external JSON dependencies so it works identically in Unity 2022.3 LTS and .NET 8+.
    /// </summary>
    public static class Nt4Protocol
    {
        public const string SubprotocolV41 = "v4.1.networktables.first.wpi.edu";
        public const string SubprotocolV40 = "networktables.first.wpi.edu";

        public const string DefaultHost = "127.0.0.1";
        public const int DefaultPort = 5810;
        public const string DefaultClientName = "frc-unity-sim";

        public static string ToTypeString(Nt4TypeCode typeCode)
        {
            switch (typeCode)
            {
                case Nt4TypeCode.Boolean: return "boolean";
                case Nt4TypeCode.Double: return "double";
                case Nt4TypeCode.Int: return "int";
                case Nt4TypeCode.Float: return "float";
                case Nt4TypeCode.String: return "string";
                case Nt4TypeCode.Raw: return "raw";
                case Nt4TypeCode.BooleanArray: return "boolean[]";
                case Nt4TypeCode.DoubleArray: return "double[]";
                case Nt4TypeCode.IntArray: return "int[]";
                case Nt4TypeCode.FloatArray: return "float[]";
                case Nt4TypeCode.StringArray: return "string[]";
                default: return "raw";
            }
        }

        public static Nt4TypeCode ParseTypeString(string typeName)
        {
            switch (typeName)
            {
                case "boolean": return Nt4TypeCode.Boolean;
                case "double": return Nt4TypeCode.Double;
                case "int": return Nt4TypeCode.Int;
                case "float": return Nt4TypeCode.Float;
                case "string": return Nt4TypeCode.String;
                case "boolean[]": return Nt4TypeCode.BooleanArray;
                case "double[]": return Nt4TypeCode.DoubleArray;
                case "int[]": return Nt4TypeCode.IntArray;
                case "float[]": return Nt4TypeCode.FloatArray;
                case "string[]": return Nt4TypeCode.StringArray;
                default: return Nt4TypeCode.Raw;
            }
        }

        public const int MaxJsonRecursionDepth = 64;
        public const double DefaultPeriodicSeconds = 0.02;

        /// <summary>
        /// Validates and builds an NT4 WebSocket URI, enforcing ws/wss scheme and port 1..65535.
        /// Returns false with a descriptive error instead of throwing UriFormatException.
        /// </summary>
        public static bool TryBuildWebSocketUri(
            out Uri uri,
            out string error,
            string urlOverride = null,
            string host = null,
            int port = 0,
            string clientName = null,
            Func<string, string> envLookup = null)
        {
            Func<string, string> getEnv = envLookup ?? Environment.GetEnvironmentVariable;
            string resolvedClient = !string.IsNullOrWhiteSpace(clientName) ? clientName.Trim() : DefaultClientName;

            string resolvedUrl = !string.IsNullOrWhiteSpace(urlOverride)
                ? urlOverride.Trim()
                : getEnv("NT4_URL")?.Trim();

            if (!string.IsNullOrWhiteSpace(resolvedUrl))
            {
                if (TryValidateWebSocketUri(resolvedUrl, out uri, out error))
                {
                    return true;
                }
                return false;
            }

            string envHost = getEnv("NT4_HOST")?.Trim();
            string resolvedHost = !string.IsNullOrWhiteSpace(envHost)
                ? envHost
                : (!string.IsNullOrWhiteSpace(host) ? host.Trim() : DefaultHost);

            int resolvedPort = DefaultPort;
            if (port != 0)
            {
                if (port < 1 || port > 65535)
                {
                    uri = null;
                    error = $"Invalid NT4 port {port}; port must be in 1..65535.";
                    return false;
                }
                resolvedPort = port;
            }

            string envPort = getEnv("NT4_PORT")?.Trim();
            if (!string.IsNullOrWhiteSpace(envPort))
            {
                if (!int.TryParse(envPort, NumberStyles.Integer, CultureInfo.InvariantCulture, out int parsedPort) ||
                    parsedPort < 1 || parsedPort > 65535)
                {
                    uri = null;
                    error = $"Invalid NT4_PORT '{envPort}'; port must be an integer in 1..65535.";
                    return false;
                }
                resolvedPort = parsedPort;
            }

            string formattedHost = resolvedHost.Contains(":") && !resolvedHost.StartsWith("[", StringComparison.Ordinal)
                ? $"[{resolvedHost}]"
                : resolvedHost;
            string candidate = $"ws://{formattedHost}:{resolvedPort}/nt/{Uri.EscapeDataString(resolvedClient)}";
            return TryValidateWebSocketUri(candidate, out uri, out error);
        }

        /// <summary>
        /// Resolves NT4 WebSocket URI honoring env vars NT4_URL, NT4_HOST, NT4_PORT, and Inspector overrides.
        /// Validates ws/wss scheme and port 1..65535, falling back cleanly to ws://127.0.0.1:5810/nt/&lt;client&gt;
        /// instead of throwing an unhandled UriFormatException.
        /// </summary>
        public static Uri BuildWebSocketUri(
            string urlOverride = null,
            string host = null,
            int port = 0,
            string clientName = null,
            Func<string, string> envLookup = null)
        {
            if (TryBuildWebSocketUri(out Uri validUri, out _, urlOverride, host, port, clientName, envLookup))
            {
                return validUri;
            }

            string resolvedClient = !string.IsNullOrWhiteSpace(clientName) ? clientName.Trim() : DefaultClientName;
            return new Uri($"ws://{DefaultHost}:{DefaultPort}/nt/{Uri.EscapeDataString(resolvedClient)}");
        }

        private static bool TryValidateWebSocketUri(string candidate, out Uri uri, out string error)
        {
            uri = null;
            if (string.IsNullOrWhiteSpace(candidate) || !Uri.TryCreate(candidate, UriKind.Absolute, out Uri parsed))
            {
                error = $"Invalid NT4 WebSocket URI '{candidate}'.";
                return false;
            }

            bool validScheme = string.Equals(parsed.Scheme, "ws", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(parsed.Scheme, "wss", StringComparison.OrdinalIgnoreCase);
            if (!validScheme)
            {
                error = $"Unsupported NT4 URI scheme '{parsed.Scheme}'; expected 'ws' or 'wss'.";
                return false;
            }

            if (string.IsNullOrWhiteSpace(parsed.Host))
            {
                error = $"NT4 WebSocket URI '{candidate}' is missing a host.";
                return false;
            }

            if (parsed.Port < 1 || parsed.Port > 65535)
            {
                error = $"NT4 WebSocket URI port {parsed.Port} must be in 1..65535.";
                return false;
            }

            uri = parsed;
            error = null;
            return true;
        }

        public static string BuildSubscribeMessage(
            int subUid,
            string[] topics,
            bool prefix = true,
            double periodicSeconds = 0.02,
            bool all = false,
            bool topicsOnly = false)
        {
            if (topics == null || topics.Length == 0)
            {
                topics = new[] { Nt4Topics.SimPrefix };
            }

            double safePeriodic = (double.IsNaN(periodicSeconds) || double.IsInfinity(periodicSeconds) || periodicSeconds <= 0.0)
                ? DefaultPeriodicSeconds
                : periodicSeconds;

            var sb = new StringBuilder(160);
            sb.Append("[{\"method\":\"subscribe\",\"params\":{\"topics\":[");
            for (int i = 0; i < topics.Length; i++)
            {
                if (i > 0) sb.Append(',');
                AppendJsonString(sb, topics[i]);
            }
            sb.Append("],\"subuid\":");
            sb.Append(subUid.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"options\":{\"periodic\":");
            sb.Append(safePeriodic.ToString("0.####", CultureInfo.InvariantCulture));
            sb.Append(",\"all\":");
            sb.Append(all ? "true" : "false");
            sb.Append(",\"topicsonly\":");
            sb.Append(topicsOnly ? "true" : "false");
            sb.Append(",\"prefix\":");
            sb.Append(prefix ? "true" : "false");
            sb.Append("}}}]");
            return sb.ToString();
        }

        public static string BuildUnsubscribeMessage(int subUid)
        {
            return $"[{{\"method\":\"unsubscribe\",\"params\":{{\"subuid\":{subUid.ToString(CultureInfo.InvariantCulture)}}}}}]";
        }

        public static string BuildPublishMessage(string topicName, int pubUid, Nt4TypeCode typeCode)
        {
            var sb = new StringBuilder(128);
            sb.Append("[{\"method\":\"publish\",\"params\":{\"name\":");
            AppendJsonString(sb, topicName);
            sb.Append(",\"pubuid\":");
            sb.Append(pubUid.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"type\":");
            AppendJsonString(sb, ToTypeString(typeCode));
            sb.Append(",\"properties\":{}}}]");
            return sb.ToString();
        }

        public static string BuildUnpublishMessage(int pubUid)
        {
            return $"[{{\"method\":\"unpublish\",\"params\":{{\"pubuid\":{pubUid.ToString(CultureInfo.InvariantCulture)}}}}}]";
        }

        /// <summary>
        /// Encodes an NT4 binary value update frame: MessagePack 4-element array [topicId, timestampUs, typeCode, value].
        /// </summary>
        public static byte[] EncodeValueFrame(int topicId, long timestampUs, Nt4TypeCode typeCode, object value)
        {
            object normalizedValue = NormalizeForTypeCode(typeCode, value);
            using (var ms = new MemoryStream(32))
            {
                MiniMsgPack.WriteArrayHeader(ms, 4);
                MiniMsgPack.WriteInt64(ms, topicId);
                MiniMsgPack.WriteInt64(ms, timestampUs);
                MiniMsgPack.WriteInt64(ms, (int)typeCode);
                WriteTypedValue(ms, typeCode, normalizedValue);
                return ms.ToArray();
            }
        }

        /// <summary>
        /// Decodes one or more NT4 binary value frames from a WebSocket binary payload.
        /// Skips individual malformed items without aborting valid frames in the same batch.
        /// </summary>
        public static List<Nt4ValueFrame> DecodeValueFrames(byte[] buffer, int offset, int count)
        {
            var rawItems = MiniMsgPack.DecodeAll(buffer, offset, count);
            var frames = new List<Nt4ValueFrame>(rawItems.Count);
            for (int i = 0; i < rawItems.Count; i++)
            {
                if (rawItems[i] is object[] arr && arr.Length >= 4)
                {
                    if (!TryConvertToInt32(arr[0], out int topicId)) continue;
                    if (!TryConvertToInt64(arr[1], out long timestampUs)) continue;
                    if (!TryConvertToInt32(arr[2], out int rawTypeCode)) continue;
                    frames.Add(new Nt4ValueFrame(topicId, timestampUs, (Nt4TypeCode)rawTypeCode, arr[3]));
                }
            }
            return frames;
        }

        /// <summary>
        /// Parses NT4 server JSON text messages (array of { "method": "...", "params": { ... } }).
        /// Skips individual malformed entries without aborting valid messages in the same batch.
        /// </summary>
        public static List<Nt4ServerMessage> ParseServerTextMessage(string json)
        {
            var result = new List<Nt4ServerMessage>();
            if (string.IsNullOrWhiteSpace(json)) return result;

            var reader = new MiniJsonReader(json);
            object root = reader.ReadValue();
            if (root is List<object> list)
            {
                for (int i = 0; i < list.Count; i++)
                {
                    if (list[i] is Dictionary<string, object> obj)
                    {
                        var msg = ParseMessageObject(obj);
                        if (msg != null) result.Add(msg);
                    }
                }
            }
            else if (root is Dictionary<string, object> singleObj)
            {
                var msg = ParseMessageObject(singleObj);
                if (msg != null) result.Add(msg);
            }

            return result;
        }

        private static Nt4ServerMessage ParseMessageObject(Dictionary<string, object> obj)
        {
            if (!obj.TryGetValue("method", out object methodObj) || !(methodObj is string method) || string.IsNullOrWhiteSpace(method))
            {
                return null;
            }

            var msg = new Nt4ServerMessage { Method = method };
            if (obj.TryGetValue("params", out object paramsObj) && paramsObj is Dictionary<string, object> p)
            {
                if (p.TryGetValue("name", out object nameObj) && nameObj is string name)
                    msg.Name = name;
                if (p.TryGetValue("id", out object idObj) && idObj != null)
                {
                    if (!TryConvertToInt32(idObj, out int parsedId))
                        return null;
                    msg.Id = parsedId;
                }
                if (p.TryGetValue("type", out object typeObj) && typeObj is string type)
                    msg.Type = type;
                if (p.TryGetValue("pubuid", out object pubObj) && pubObj != null)
                {
                    if (!TryConvertToInt32(pubObj, out int parsedPubUid))
                        return null;
                    msg.PubUid = parsedPubUid;
                }
            }
            return msg;
        }

        private static bool TryConvertToInt32(object value, out int result)
        {
            result = 0;
            if (value == null) return false;
            try
            {
                switch (value)
                {
                    case int i:
                        result = i;
                        return true;
                    case long l:
                        if (l < int.MinValue || l > int.MaxValue) return false;
                        result = (int)l;
                        return true;
                    case ulong ul:
                        if (ul > int.MaxValue) return false;
                        result = (int)ul;
                        return true;
                    case double d:
                        if (double.IsNaN(d) || double.IsInfinity(d) || d < int.MinValue || d > int.MaxValue) return false;
                        result = (int)d;
                        return true;
                    case float f:
                        if (float.IsNaN(f) || float.IsInfinity(f) || f < int.MinValue || f > int.MaxValue) return false;
                        result = (int)f;
                        return true;
                    default:
                        return int.TryParse(value.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out result);
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool TryConvertToInt64(object value, out long result)
        {
            result = 0;
            if (value == null) return false;
            try
            {
                switch (value)
                {
                    case long l:
                        result = l;
                        return true;
                    case int i:
                        result = i;
                        return true;
                    case ulong ul:
                        result = unchecked((long)ul);
                        return true;
                    case double d:
                        if (double.IsNaN(d) || double.IsInfinity(d) || d < long.MinValue || d > long.MaxValue) return false;
                        result = (long)d;
                        return true;
                    case float f:
                        if (float.IsNaN(f) || float.IsInfinity(f) || f < long.MinValue || f > long.MaxValue) return false;
                        result = (long)f;
                        return true;
                    default:
                        return long.TryParse(value.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out result);
                }
            }
            catch
            {
                return false;
            }
        }

        private static object NormalizeForTypeCode(Nt4TypeCode typeCode, object value)
        {
            switch (typeCode)
            {
                case Nt4TypeCode.Boolean:
                    return Convert.ToBoolean(value, CultureInfo.InvariantCulture);
                case Nt4TypeCode.Double:
                    return Convert.ToDouble(value, CultureInfo.InvariantCulture);
                case Nt4TypeCode.Int:
                    return Convert.ToInt64(value, CultureInfo.InvariantCulture);
                case Nt4TypeCode.Float:
                    return Convert.ToSingle(value, CultureInfo.InvariantCulture);
                case Nt4TypeCode.String:
                    return value?.ToString() ?? string.Empty;
                default:
                    return value;
            }
        }

        private static void WriteTypedValue(Stream ms, Nt4TypeCode typeCode, object value)
        {
            switch (typeCode)
            {
                case Nt4TypeCode.Boolean:
                    MiniMsgPack.WriteValue(ms, (bool)value);
                    return;
                case Nt4TypeCode.Double:
                    MiniMsgPack.WriteFloat64(ms, (double)value);
                    return;
                case Nt4TypeCode.Int:
                    MiniMsgPack.WriteInt64(ms, (long)value);
                    return;
                case Nt4TypeCode.Float:
                    MiniMsgPack.WriteFloat32(ms, (float)value);
                    return;
                case Nt4TypeCode.String:
                    MiniMsgPack.WriteString(ms, (string)value);
                    return;
                default:
                    MiniMsgPack.WriteValue(ms, value);
                    return;
            }
        }

        private static void AppendJsonString(StringBuilder sb, string text)
        {
            sb.Append('"');
            if (!string.IsNullOrEmpty(text))
            {
                for (int i = 0; i < text.Length; i++)
                {
                    char c = text[i];
                    switch (c)
                    {
                        case '"': sb.Append("\\\""); break;
                        case '\\': sb.Append("\\\\"); break;
                        case '\b': sb.Append("\\b"); break;
                        case '\f': sb.Append("\\f"); break;
                        case '\n': sb.Append("\\n"); break;
                        case '\r': sb.Append("\\r"); break;
                        case '\t': sb.Append("\\t"); break;
                        default:
                            if (c < 0x20)
                            {
                                sb.Append("\\u");
                                sb.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                            }
                            else
                            {
                                sb.Append(c);
                            }
                            break;
                    }
                }
            }
            sb.Append('"');
        }

        /// <summary>
        /// Minimal RFC 8259 compliant JSON reader for NT4 server JSON text messages.
        /// </summary>
        private sealed class MiniJsonReader
        {
            private readonly string _src;
            private int _pos;
            private int _depth;

            public MiniJsonReader(string src)
            {
                _src = src;
                _pos = 0;
                _depth = 0;
            }

            public object ReadValue()
            {
                SkipWhitespace();
                if (_pos >= _src.Length) return null;

                char c = _src[_pos];
                switch (c)
                {
                    case '{': return ReadObject();
                    case '[': return ReadArray();
                    case '"': return ReadString();
                    case 't': ConsumeLiteral("true"); return true;
                    case 'f': ConsumeLiteral("false"); return false;
                    case 'n': ConsumeLiteral("null"); return null;
                    default:
                        if (c == '-' || (c >= '0' && c <= '9'))
                            return ReadNumber();
                        throw new FormatException($"Unexpected JSON character '{c}' at index {_pos}.");
                }
            }

            private Dictionary<string, object> ReadObject()
            {
                if (++_depth > MaxJsonRecursionDepth)
                {
                    throw new FormatException($"Maximum JSON recursion depth ({MaxJsonRecursionDepth}) exceeded.");
                }

                try
                {
                    var dict = new Dictionary<string, object>();
                    _pos++; // '{'
                    SkipWhitespace();
                    if (_pos < _src.Length && _src[_pos] == '}')
                    {
                        _pos++;
                        return dict;
                    }

                    while (_pos < _src.Length)
                    {
                        SkipWhitespace();
                        string key = ReadString();
                        SkipWhitespace();
                        if (_pos >= _src.Length || _src[_pos] != ':')
                            throw new FormatException($"Expected ':' at index {_pos}.");
                        _pos++;
                        object val = ReadValue();
                        dict[key] = val;
                        SkipWhitespace();
                        if (_pos < _src.Length && _src[_pos] == ',')
                        {
                            _pos++;
                            continue;
                        }
                        if (_pos < _src.Length && _src[_pos] == '}')
                        {
                            _pos++;
                            return dict;
                        }
                        throw new FormatException($"Expected ',' or '}}' at index {_pos}.");
                    }
                    throw new FormatException("Unterminated JSON object.");
                }
                finally
                {
                    _depth--;
                }
            }

            private List<object> ReadArray()
            {
                if (++_depth > MaxJsonRecursionDepth)
                {
                    throw new FormatException($"Maximum JSON recursion depth ({MaxJsonRecursionDepth}) exceeded.");
                }

                try
                {
                    var list = new List<object>();
                    _pos++; // '['
                    SkipWhitespace();
                    if (_pos < _src.Length && _src[_pos] == ']')
                    {
                        _pos++;
                        return list;
                    }

                    while (_pos < _src.Length)
                    {
                        list.Add(ReadValue());
                        SkipWhitespace();
                        if (_pos < _src.Length && _src[_pos] == ',')
                        {
                            _pos++;
                            continue;
                        }
                        if (_pos < _src.Length && _src[_pos] == ']')
                        {
                            _pos++;
                            return list;
                        }
                        throw new FormatException($"Expected ',' or ']' at index {_pos}.");
                    }
                    throw new FormatException("Unterminated JSON array.");
                }
                finally
                {
                    _depth--;
                }
            }

            private string ReadString()
            {
                if (_pos >= _src.Length || _src[_pos] != '"')
                    throw new FormatException($"Expected '\"' at index {_pos}.");
                _pos++;

                var sb = new StringBuilder();
                while (_pos < _src.Length)
                {
                    char c = _src[_pos++];
                    if (c == '"') return sb.ToString();
                    if (c == '\\')
                    {
                        if (_pos >= _src.Length) throw new FormatException("Unterminated escape sequence.");
                        char esc = _src[_pos++];
                        switch (esc)
                        {
                            case '"': sb.Append('"'); break;
                            case '\\': sb.Append('\\'); break;
                            case '/': sb.Append('/'); break;
                            case 'b': sb.Append('\b'); break;
                            case 'f': sb.Append('\f'); break;
                            case 'n': sb.Append('\n'); break;
                            case 'r': sb.Append('\r'); break;
                            case 't': sb.Append('\t'); break;
                            case 'u':
                                if (_pos + 4 > _src.Length) throw new FormatException("Incomplete unicode escape.");
                                string hex = _src.Substring(_pos, 4);
                                _pos += 4;
                                sb.Append((char)Convert.ToInt32(hex, 16));
                                break;
                            default:
                                sb.Append(esc);
                                break;
                        }
                    }
                    else
                    {
                        sb.Append(c);
                    }
                }
                throw new FormatException("Unterminated JSON string.");
            }

            private object ReadNumber()
            {
                int start = _pos;
                bool isFloat = false;
                if (_src[_pos] == '-') _pos++;
                while (_pos < _src.Length)
                {
                    char c = _src[_pos];
                    if (c >= '0' && c <= '9')
                    {
                        _pos++;
                    }
                    else if (c == '.' || c == 'e' || c == 'E' || c == '+' || c == '-')
                    {
                        isFloat = true;
                        _pos++;
                    }
                    else
                    {
                        break;
                    }
                }

                string token = _src.Substring(start, _pos - start);
                if (!isFloat && long.TryParse(token, NumberStyles.Integer, CultureInfo.InvariantCulture, out long l))
                    return l;
                if (double.TryParse(token, NumberStyles.Float, CultureInfo.InvariantCulture, out double d))
                    return d;
                throw new FormatException($"Invalid JSON number '{token}'.");
            }

            private void ConsumeLiteral(string literal)
            {
                if (_pos + literal.Length > _src.Length ||
                    string.CompareOrdinal(_src, _pos, literal, 0, literal.Length) != 0)
                {
                    throw new FormatException($"Expected '{literal}' at index {_pos}.");
                }
                _pos += literal.Length;
            }

            private void SkipWhitespace()
            {
                while (_pos < _src.Length && char.IsWhiteSpace(_src[_pos]))
                {
                    _pos++;
                }
            }
        }
    }
}
