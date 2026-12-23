using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace FrcSim.Core
{
    /// <summary>
    /// Pure-C# async WPILib NetworkTables v4.1 WebSocket client.
    /// No native DLLs — runs identically on macOS (Apple Silicon / Metal), Windows, and Linux.
    /// Features auto-reconnect, thread-safe topic cache, publish support, and live Hz telemetry tracking.
    /// </summary>
    public sealed class Nt4WebSocketClient : IDisposable
    {
        private sealed class PublishedTopic
        {
            public string Name;
            public int PubUid;
            public Nt4TypeCode TypeCode;
            public object LastValue;
            public bool HasValue;
            public bool AnnouncedOnCurrentSocket;
        }

        private readonly Uri _serverUri;
        private readonly string[] _subscribePrefixes;
        private readonly double _periodicSeconds;
        private readonly int _reconnectMinMs;
        private readonly int _reconnectMaxMs;

        private readonly ConcurrentDictionary<int, string> _idToTopic = new ConcurrentDictionary<int, string>();
        private readonly ConcurrentDictionary<string, int> _topicToId = new ConcurrentDictionary<string, int>(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, Nt4ValueFrame> _latestValues = new ConcurrentDictionary<string, Nt4ValueFrame>(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, PublishedTopic> _publishedTopics = new ConcurrentDictionary<string, PublishedTopic>(StringComparer.Ordinal);

        private readonly SemaphoreSlim _sendLock = new SemaphoreSlim(1, 1);
        private readonly object _hzLock = new object();
        private readonly Queue<long> _recentFrameTicks = new Queue<long>();
        private readonly Stopwatch _clock = Stopwatch.StartNew();

        private CancellationTokenSource _cts;
        private Task _workerTask;
        private volatile ClientWebSocket _activeSocket;
        private volatile bool _isConnected;
        private volatile string _lastError;
        private int _nextPubUid = 1000;
        private long _totalFramesReceived;
        private bool _disposed;

        public Uri ServerUri => _serverUri;
        public bool IsConnected => _isConnected;
        public string LastError => _lastError;
        public long TotalFramesReceived => Interlocked.Read(ref _totalFramesReceived);

        public event Action<bool> ConnectionStateChanged;
        public event Action<string, Nt4ValueFrame> ValueReceived;

        public Nt4WebSocketClient(
            Uri serverUri,
            string[] subscribePrefixes = null,
            double periodicSeconds = 0.02,
            int reconnectMinMs = 250,
            int reconnectMaxMs = 2000)
        {
            _serverUri = serverUri ?? throw new ArgumentNullException(nameof(serverUri));
            _subscribePrefixes = (subscribePrefixes != null && subscribePrefixes.Length > 0)
                ? subscribePrefixes
                : new[] { Nt4Topics.SimPrefix };
            _periodicSeconds = periodicSeconds;
            _reconnectMinMs = Math.Max(50, reconnectMinMs);
            _reconnectMaxMs = Math.Max(_reconnectMinMs, reconnectMaxMs);
        }

        public void Start()
        {
            if (_disposed) throw new ObjectDisposedException(nameof(Nt4WebSocketClient));
            if (_workerTask != null) return;

            _cts = new CancellationTokenSource();
            _workerTask = Task.Run(() => RunLoopAsync(_cts.Token));
        }

        public async Task StopAsync()
        {
            if (_cts == null) return;

            try { _cts.Cancel(); } catch { }

            var sock = _activeSocket;
            if (sock != null && sock.State == WebSocketState.Open)
            {
                try
                {
                    using (var closeCts = new CancellationTokenSource(500))
                    {
                        await sock.CloseAsync(WebSocketCloseStatus.NormalClosure, "shutdown", closeCts.Token).ConfigureAwait(false);
                    }
                }
                catch { }
            }

            if (_workerTask != null)
            {
                try { await _workerTask.ConfigureAwait(false); } catch { }
                _workerTask = null;
            }

            SetConnected(false);
            _cts.Dispose();
            _cts = null;
        }

        public double GetUpdatesPerSecond()
        {
            long now = _clock.ElapsedTicks;
            long windowTicks = Stopwatch.Frequency; // 1 second window
            lock (_hzLock)
            {
                while (_recentFrameTicks.Count > 0 && (now - _recentFrameTicks.Peek()) > windowTicks)
                {
                    _recentFrameTicks.Dequeue();
                }

                int count = _recentFrameTicks.Count;
                if (count == 0) return 0.0;
                if (count == 1) return 1.0;

                long oldest = _recentFrameTicks.Peek();
                double spanSec = (double)(now - oldest) / Stopwatch.Frequency;
                if (spanSec >= 0.95)
                {
                    return count;
                }
                // During the first second after connecting, estimate instantaneous rate from observed span
                return spanSec > 0.01 ? (count - 1) / spanSec : count;
            }
        }

        public bool TryGetFrame(string topicName, out Nt4ValueFrame frame)
        {
            return _latestValues.TryGetValue(topicName, out frame);
        }

        public double GetDouble(string topicName, double defaultValue = 0.0)
        {
            return _latestValues.TryGetValue(topicName, out var frame) ? frame.AsDouble(defaultValue) : defaultValue;
        }

        public bool GetBool(string topicName, bool defaultValue = false)
        {
            return _latestValues.TryGetValue(topicName, out var frame) ? frame.AsBool(defaultValue) : defaultValue;
        }

        public long GetLong(string topicName, long defaultValue = 0)
        {
            return _latestValues.TryGetValue(topicName, out var frame) ? frame.AsLong(defaultValue) : defaultValue;
        }

        public string GetString(string topicName, string defaultValue = "")
        {
            return _latestValues.TryGetValue(topicName, out var frame) ? frame.AsString(defaultValue) : defaultValue;
        }

        public Task PublishDoubleAsync(string topicName, double value, CancellationToken ct = default)
            => PublishValueAsync(topicName, Nt4TypeCode.Double, value, ct);

        public Task PublishBoolAsync(string topicName, bool value, CancellationToken ct = default)
            => PublishValueAsync(topicName, Nt4TypeCode.Boolean, value, ct);

        public Task PublishStringAsync(string topicName, string value, CancellationToken ct = default)
            => PublishValueAsync(topicName, Nt4TypeCode.String, value ?? string.Empty, ct);

        public void PublishDouble(string topicName, double value)
            => _ = PublishDoubleAsync(topicName, value);

        public void PublishBool(string topicName, bool value)
            => _ = PublishBoolAsync(topicName, value);

        public void PublishString(string topicName, string value)
            => _ = PublishStringAsync(topicName, value);

        public async Task PublishValueAsync(string topicName, Nt4TypeCode typeCode, object value, CancellationToken ct = default)
        {
            if (string.IsNullOrWhiteSpace(topicName)) throw new ArgumentException("Topic name cannot be empty.", nameof(topicName));

            var pub = _publishedTopics.GetOrAdd(topicName, name => new PublishedTopic
            {
                Name = name,
                PubUid = Interlocked.Increment(ref _nextPubUid),
                TypeCode = typeCode,
                AnnouncedOnCurrentSocket = false
            });

            pub.TypeCode = typeCode;
            pub.LastValue = value;
            pub.HasValue = true;

            var socket = _activeSocket;
            if (!_isConnected || socket == null || socket.State != WebSocketState.Open)
            {
                return;
            }

            await _sendLock.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                socket = _activeSocket;
                if (!_isConnected || socket == null || socket.State != WebSocketState.Open)
                {
                    return;
                }

                if (!pub.AnnouncedOnCurrentSocket)
                {
                    string pubJson = Nt4Protocol.BuildPublishMessage(pub.Name, pub.PubUid, pub.TypeCode);
                    byte[] jsonBytes = Encoding.UTF8.GetBytes(pubJson);
                    await socket.SendAsync(new ArraySegment<byte>(jsonBytes), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
                    pub.AnnouncedOnCurrentSocket = true;
                }

                long tsUs = GetLocalTimestampUs();
                byte[] frameBytes = Nt4Protocol.EncodeValueFrame(pub.PubUid, tsUs, pub.TypeCode, value);
                await socket.SendAsync(new ArraySegment<byte>(frameBytes), WebSocketMessageType.Binary, true, ct).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _lastError = ex.Message;
            }
            finally
            {
                _sendLock.Release();
            }
        }

        private async Task RunLoopAsync(CancellationToken ct)
        {
            int backoffMs = _reconnectMinMs;

            while (!ct.IsCancellationRequested)
            {
                ClientWebSocket socket = null;
                try
                {
                    socket = await ConnectWithFallbackAsync(ct).ConfigureAwait(false);
                    _activeSocket = socket;
                    _idToTopic.Clear();
                    _topicToId.Clear();
                    ResetPublishedAnnouncementFlags();
                    _lastError = null;
                    backoffMs = _reconnectMinMs;

                    await SendSubscribeAndPendingPublishesAsync(socket, ct).ConfigureAwait(false);
                    SetConnected(true);

                    await ReceiveLoopAsync(socket, ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _lastError = ex.Message;
                }
                finally
                {
                    _activeSocket = null;
                    SetConnected(false);
                    if (socket != null)
                    {
                        try { socket.Dispose(); } catch { }
                    }
                }

                if (!ct.IsCancellationRequested)
                {
                    try
                    {
                        await Task.Delay(backoffMs, ct).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        break;
                    }
                    backoffMs = Math.Min(_reconnectMaxMs, backoffMs * 2);
                }
            }
        }

        private async Task<ClientWebSocket> ConnectWithFallbackAsync(CancellationToken ct)
        {
            // First try NT4 v4.1 subprotocol, falling back to v4.0 if the server rejects v4.1.
            var socket = new ClientWebSocket();
            socket.Options.AddSubProtocol(Nt4Protocol.SubprotocolV41);
            socket.Options.AddSubProtocol(Nt4Protocol.SubprotocolV40);
            socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(10);

            try
            {
                await socket.ConnectAsync(_serverUri, ct).ConfigureAwait(false);
                return socket;
            }
            catch (WebSocketException) when (!ct.IsCancellationRequested)
            {
                socket.Dispose();
                var fallback = new ClientWebSocket();
                fallback.Options.AddSubProtocol(Nt4Protocol.SubprotocolV40);
                fallback.Options.KeepAliveInterval = TimeSpan.FromSeconds(10);
                await fallback.ConnectAsync(_serverUri, ct).ConfigureAwait(false);
                return fallback;
            }
        }

        private async Task SendSubscribeAndPendingPublishesAsync(ClientWebSocket socket, CancellationToken ct)
        {
            await _sendLock.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                string subJson = Nt4Protocol.BuildSubscribeMessage(
                    subUid: 1,
                    topics: _subscribePrefixes,
                    prefix: true,
                    periodicSeconds: _periodicSeconds);
                byte[] subBytes = Encoding.UTF8.GetBytes(subJson);
                await socket.SendAsync(new ArraySegment<byte>(subBytes), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);

                foreach (var kv in _publishedTopics)
                {
                    var pub = kv.Value;
                    string pubJson = Nt4Protocol.BuildPublishMessage(pub.Name, pub.PubUid, pub.TypeCode);
                    byte[] pubBytes = Encoding.UTF8.GetBytes(pubJson);
                    await socket.SendAsync(new ArraySegment<byte>(pubBytes), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
                    pub.AnnouncedOnCurrentSocket = true;

                    if (pub.HasValue)
                    {
                        byte[] valBytes = Nt4Protocol.EncodeValueFrame(pub.PubUid, GetLocalTimestampUs(), pub.TypeCode, pub.LastValue);
                        await socket.SendAsync(new ArraySegment<byte>(valBytes), WebSocketMessageType.Binary, true, ct).ConfigureAwait(false);
                    }
                }
            }
            finally
            {
                _sendLock.Release();
            }
        }

        private async Task ReceiveLoopAsync(ClientWebSocket socket, CancellationToken ct)
        {
            byte[] chunk = new byte[16 * 1024];
            using (var ms = new MemoryStream(16 * 1024))
            {
                while (!ct.IsCancellationRequested && socket.State == WebSocketState.Open)
                {
                    ms.SetLength(0);
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await socket.ReceiveAsync(new ArraySegment<byte>(chunk), ct).ConfigureAwait(false);
                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            return;
                        }
                        if (result.Count > 0)
                        {
                            ms.Write(chunk, 0, result.Count);
                        }
                    }
                    while (!result.EndOfMessage);

                    byte[] payload = ms.GetBuffer();
                    int length = (int)ms.Length;

                    if (result.MessageType == WebSocketMessageType.Text)
                    {
                        string json = Encoding.UTF8.GetString(payload, 0, length);
                        HandleTextMessage(json);
                    }
                    else if (result.MessageType == WebSocketMessageType.Binary)
                    {
                        HandleBinaryMessage(payload, 0, length);
                    }
                }
            }
        }

        private void HandleTextMessage(string json)
        {
            try
            {
                var messages = Nt4Protocol.ParseServerTextMessage(json);
                for (int i = 0; i < messages.Count; i++)
                {
                    var msg = messages[i];
                    if (string.Equals(msg.Method, "announce", StringComparison.Ordinal))
                    {
                        if (!string.IsNullOrEmpty(msg.Name))
                        {
                            _idToTopic[msg.Id] = msg.Name;
                            _topicToId[msg.Name] = msg.Id;
                        }
                    }
                    else if (string.Equals(msg.Method, "unannounce", StringComparison.Ordinal))
                    {
                        if (_idToTopic.TryRemove(msg.Id, out string removedName))
                        {
                            _topicToId.TryRemove(removedName, out _);
                        }
                        else if (!string.IsNullOrEmpty(msg.Name))
                        {
                            _topicToId.TryRemove(msg.Name, out _);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _lastError = $"NT4 JSON parse error: {ex.Message}";
            }
        }

        private void HandleBinaryMessage(byte[] buffer, int offset, int count)
        {
            try
            {
                var frames = Nt4Protocol.DecodeValueFrames(buffer, offset, count);
                bool recordedUpdate = false;

                for (int i = 0; i < frames.Count; i++)
                {
                    var frame = frames[i];
                    if (frame.TopicId < 0)
                    {
                        // Timestamp sync response (-1)
                        continue;
                    }

                    if (_idToTopic.TryGetValue(frame.TopicId, out string topicName))
                    {
                        _latestValues[topicName] = frame;
                        Interlocked.Increment(ref _totalFramesReceived);

                        // Track Hz primarily on robot pose/heartbeat ticks (or any frame if robot/x hasn't arrived yet)
                        if (string.Equals(topicName, Nt4Topics.RobotHeartbeat, StringComparison.Ordinal) ||
                            string.Equals(topicName, Nt4Topics.RobotX, StringComparison.Ordinal))
                        {
                            recordedUpdate = true;
                        }

                        ValueReceived?.Invoke(topicName, frame);
                    }
                }

                if (recordedUpdate)
                {
                    long now = _clock.ElapsedTicks;
                    long windowTicks = Stopwatch.Frequency;
                    lock (_hzLock)
                    {
                        _recentFrameTicks.Enqueue(now);
                        while (_recentFrameTicks.Count > 0 && (now - _recentFrameTicks.Peek()) > windowTicks)
                        {
                            _recentFrameTicks.Dequeue();
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _lastError = $"NT4 binary decode error: {ex.Message}";
            }
        }

        private void ResetPublishedAnnouncementFlags()
        {
            foreach (var kv in _publishedTopics)
            {
                kv.Value.AnnouncedOnCurrentSocket = false;
            }
        }

        private void SetConnected(bool connected)
        {
            if (_isConnected == connected) return;
            _isConnected = connected;
            ConnectionStateChanged?.Invoke(connected);
        }

        private long GetLocalTimestampUs()
        {
            return (long)(_clock.Elapsed.TotalMilliseconds * 1000.0);
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            try
            {
                StopAsync().GetAwaiter().GetResult();
            }
            catch { }
            _sendLock.Dispose();
        }
    }
}
