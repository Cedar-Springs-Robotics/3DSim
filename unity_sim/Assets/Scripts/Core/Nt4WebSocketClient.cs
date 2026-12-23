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
    /// Features:
    /// - Single ordered FIFO async send queue with atomic multi-topic batches (PublishBatch / PublishBatchAsync)
    /// - Safe lifecycle locking and bounded non-deadlocking teardown (no blocking sync-context deadlock in Dispose)
    /// - Serialized CloseAsync that never races SendAsync
    /// - Exponential reconnect backoff (default 1s -> 2s -> 4s -> 8s -> max 15s)
    /// - 1 MB max receive payload guard
    /// - NT4 server-now (0) publishing with optional -1 RTT timestamp sync support
    /// </summary>
    public sealed class Nt4WebSocketClient : INt4Client
    {
        public const int DefaultReconnectMinMs = 1000;
        public const int DefaultReconnectMaxMs = 15000;
        public const int MaxReceivePayloadBytes = 1024 * 1024; // 1 MB cap
        public const int DefaultMaxQueuedBatches = 2048;

        private sealed class PublishedTopic
        {
            public readonly object Sync = new object();
            public string Name;
            public int PubUid;
            public Nt4TypeCode TypeCode;
            public object LastValue;
            public bool HasValue;
            public bool AnnouncedOnCurrentSocket;
        }

        private sealed class OutboundBatch
        {
            public Nt4PublishItem[] Items;
            public TaskCompletionSource<bool> Completion;
            public CancellationToken CancellationToken;
        }

        private readonly Uri _serverUri;
        private readonly string[] _subscribePrefixes;
        private readonly double _periodicSeconds;
        private readonly int _reconnectMinMs;
        private readonly int _reconnectMaxMs;
        private readonly int _maxReceivePayloadBytes;

        private readonly ConcurrentDictionary<int, string> _idToTopic = new ConcurrentDictionary<int, string>();
        private readonly ConcurrentDictionary<string, int> _topicToId = new ConcurrentDictionary<string, int>(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, Nt4ValueFrame> _latestValues = new ConcurrentDictionary<string, Nt4ValueFrame>(StringComparer.Ordinal);
        private readonly ConcurrentDictionary<string, PublishedTopic> _publishedTopics = new ConcurrentDictionary<string, PublishedTopic>(StringComparer.Ordinal);

        private readonly object _lifecycleLock = new object();
        private readonly object _queueLock = new object();
        private readonly Queue<OutboundBatch> _outboundQueue = new Queue<OutboundBatch>();
        private TaskCompletionSource<bool> _outboundSignal = CreateSignal();

        private readonly object _hzLock = new object();
        private readonly Queue<long> _recentFrameTicks = new Queue<long>();
        private readonly Stopwatch _clock = Stopwatch.StartNew();

        private CancellationTokenSource _cts;
        private Task _workerTask;
        private volatile ClientWebSocket _activeSocket;
        private volatile bool _isConnected;
        private volatile string _lastError;
        private volatile bool _disposed;
        private int _nextPubUid = 1000;
        private long _totalFramesReceived;
        private int _hasServerTimeSync;
        private long _serverTimeOffsetUs;

        public Uri ServerUri => _serverUri;
        public bool IsConnected => _isConnected;
        public string LastError => _lastError;
        public long TotalFramesReceived => Interlocked.Read(ref _totalFramesReceived);
        public bool HasServerTimeSync => Volatile.Read(ref _hasServerTimeSync) != 0;
        public long ServerTimeOffsetUs => Interlocked.Read(ref _serverTimeOffsetUs);

        public event Action<bool> ConnectionStateChanged;
        public event Action<string, Nt4ValueFrame> ValueReceived;

        public Nt4WebSocketClient(
            Uri serverUri,
            string[] subscribePrefixes = null,
            double periodicSeconds = 0.02,
            int reconnectMinMs = DefaultReconnectMinMs,
            int reconnectMaxMs = DefaultReconnectMaxMs,
            int maxReceivePayloadBytes = MaxReceivePayloadBytes)
        {
            _serverUri = serverUri ?? throw new ArgumentNullException(nameof(serverUri));
            _subscribePrefixes = (subscribePrefixes != null && subscribePrefixes.Length > 0)
                ? subscribePrefixes
                : new[] { Nt4Topics.SimPrefix };
            _periodicSeconds = (double.IsNaN(periodicSeconds) || double.IsInfinity(periodicSeconds) || periodicSeconds <= 0.0)
                ? Nt4Protocol.DefaultPeriodicSeconds
                : periodicSeconds;
            _reconnectMinMs = Math.Max(50, reconnectMinMs);
            _reconnectMaxMs = Math.Max(_reconnectMinMs, reconnectMaxMs);
            _maxReceivePayloadBytes = Math.Max(1024, maxReceivePayloadBytes);
        }

        public void Start()
        {
            lock (_lifecycleLock)
            {
                if (_disposed) throw new ObjectDisposedException(nameof(Nt4WebSocketClient));
                if (_workerTask != null) return;

                _cts = new CancellationTokenSource();
                CancellationToken token = _cts.Token;
                _workerTask = Task.Run(() => RunLoopAsync(token));
            }
        }

        public async Task StopAsync()
        {
            CancellationTokenSource cts;
            Task worker;

            lock (_lifecycleLock)
            {
                cts = _cts;
                worker = _workerTask;
                _cts = null;
                _workerTask = null;
            }

            if (cts != null)
            {
                try { cts.Cancel(); } catch { }
            }

            SignalOutboundQueue();

            if (worker != null)
            {
                try { await worker.ConfigureAwait(false); } catch { }
            }

            DrainAndCompletePendingBatches();
            SetConnected(false);

            if (cts != null)
            {
                try { cts.Dispose(); } catch { }
            }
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
                return spanSec > 0.01 ? (count - 1) / spanSec : count;
            }
        }

        public bool TryGetFrame(string topicName, out Nt4ValueFrame frame)
        {
            if (string.IsNullOrEmpty(topicName))
            {
                frame = default;
                return false;
            }
            return _latestValues.TryGetValue(topicName, out frame);
        }

        public double GetDouble(string topicName, double defaultValue = 0.0)
        {
            return TryGetFrame(topicName, out var frame) ? frame.AsDouble(defaultValue) : defaultValue;
        }

        public bool GetBool(string topicName, bool defaultValue = false)
        {
            return TryGetFrame(topicName, out var frame) ? frame.AsBool(defaultValue) : defaultValue;
        }

        public long GetLong(string topicName, long defaultValue = 0)
        {
            return TryGetFrame(topicName, out var frame) ? frame.AsLong(defaultValue) : defaultValue;
        }

        public string GetString(string topicName, string defaultValue = "")
        {
            return TryGetFrame(topicName, out var frame) ? frame.AsString(defaultValue) : defaultValue;
        }

        public Task PublishDoubleAsync(string topicName, double value, CancellationToken ct = default)
            => PublishValueAsync(topicName, Nt4TypeCode.Double, value, ct);

        public Task PublishBoolAsync(string topicName, bool value, CancellationToken ct = default)
            => PublishValueAsync(topicName, Nt4TypeCode.Boolean, value, ct);

        public Task PublishStringAsync(string topicName, string value, CancellationToken ct = default)
            => PublishValueAsync(topicName, Nt4TypeCode.String, value ?? string.Empty, ct);

        public void PublishDouble(string topicName, double value)
            => EnqueueBatchFireAndForget(new[] { new Nt4PublishItem(topicName, Nt4TypeCode.Double, value) });

        public void PublishBool(string topicName, bool value)
            => EnqueueBatchFireAndForget(new[] { new Nt4PublishItem(topicName, Nt4TypeCode.Boolean, value) });

        public void PublishString(string topicName, string value)
            => EnqueueBatchFireAndForget(new[] { new Nt4PublishItem(topicName, Nt4TypeCode.String, value ?? string.Empty) });

        public void PublishBatch(params Nt4PublishItem[] items)
        {
            if (items == null || items.Length == 0) return;
            var copy = new Nt4PublishItem[items.Length];
            Array.Copy(items, copy, items.Length);
            EnqueueBatchFireAndForget(copy);
        }

        public Task PublishValueAsync(string topicName, Nt4TypeCode typeCode, object value, CancellationToken ct = default)
        {
            if (string.IsNullOrWhiteSpace(topicName))
            {
                throw new ArgumentException("Topic name cannot be empty.", nameof(topicName));
            }

            return PublishBatchAsync(new[] { new Nt4PublishItem(topicName, typeCode, value) }, ct);
        }

        public Task PublishBatchAsync(IReadOnlyList<Nt4PublishItem> items, CancellationToken ct = default)
        {
            if (items == null || items.Count == 0)
            {
                return Task.CompletedTask;
            }

            var copy = new Nt4PublishItem[items.Count];
            for (int i = 0; i < items.Count; i++)
            {
                if (string.IsNullOrWhiteSpace(items[i].TopicName))
                {
                    throw new ArgumentException("Topic name cannot be empty.", nameof(items));
                }
                copy[i] = items[i];
            }

            RecordPublishedValues(copy);

            if (_disposed || ct.IsCancellationRequested || !_isConnected)
            {
                return Task.CompletedTask;
            }

            var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            var batch = new OutboundBatch
            {
                Items = copy,
                Completion = tcs,
                CancellationToken = ct
            };

            lock (_queueLock)
            {
                if (_disposed || !_isConnected)
                {
                    return Task.CompletedTask;
                }

                // Bound queue length so disconnected/stalled links cannot grow memory unboundedly.
                while (_outboundQueue.Count >= DefaultMaxQueuedBatches)
                {
                    var dropped = _outboundQueue.Dequeue();
                    dropped.Completion?.TrySetResult(false);
                }

                _outboundQueue.Enqueue(batch);
                _outboundSignal.TrySetResult(true);
            }

            if (ct.CanBeCanceled)
            {
                ct.Register(() => tcs.TrySetCanceled(ct));
            }

            return tcs.Task;
        }

        private void EnqueueBatchFireAndForget(Nt4PublishItem[] items)
        {
            if (items == null || items.Length == 0) return;
            RecordPublishedValues(items);

            if (_disposed || !_isConnected) return;

            var batch = new OutboundBatch
            {
                Items = items,
                Completion = null,
                CancellationToken = CancellationToken.None
            };

            lock (_queueLock)
            {
                if (_disposed || !_isConnected) return;

                while (_outboundQueue.Count >= DefaultMaxQueuedBatches)
                {
                    var dropped = _outboundQueue.Dequeue();
                    dropped.Completion?.TrySetResult(false);
                }

                _outboundQueue.Enqueue(batch);
                _outboundSignal.TrySetResult(true);
            }
        }

        private void RecordPublishedValues(Nt4PublishItem[] items)
        {
            for (int i = 0; i < items.Length; i++)
            {
                Nt4PublishItem item = items[i];
                var pub = _publishedTopics.GetOrAdd(item.TopicName, name => new PublishedTopic
                {
                    Name = name,
                    PubUid = Interlocked.Increment(ref _nextPubUid),
                    TypeCode = item.TypeCode,
                    AnnouncedOnCurrentSocket = false
                });

                lock (pub.Sync)
                {
                    pub.TypeCode = item.TypeCode;
                    pub.LastValue = item.Value;
                    pub.HasValue = true;
                }
            }
        }

        private async Task RunLoopAsync(CancellationToken ct)
        {
            int backoffMs = _reconnectMinMs;

            while (!ct.IsCancellationRequested && !_disposed)
            {
                ClientWebSocket socket = null;
                try
                {
                    socket = await ConnectWithFallbackAsync(ct).ConfigureAwait(false);
                    _activeSocket = socket;
                    _idToTopic.Clear();
                    _topicToId.Clear();
                    _latestValues.Clear();
                    Interlocked.Exchange(ref _hasServerTimeSync, 0);
                    Interlocked.Exchange(ref _serverTimeOffsetUs, 0);
                    ResetPublishedAnnouncementFlags();
                    DrainAndCompletePendingBatches();
                    _lastError = null;
                    backoffMs = _reconnectMinMs;

                    await SendSubscribeAndPendingPublishesAsync(socket, ct).ConfigureAwait(false);
                    SetConnected(true);

                    using (var connCts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                    {
                        Task sendTask = SendLoopAsync(socket, connCts.Token);
                        Task recvTask = ReceiveLoopAsync(socket, connCts.Token);

                        Task firstFinished = await Task.WhenAny(sendTask, recvTask).ConfigureAwait(false);
                        try { connCts.Cancel(); } catch { }
                        SignalOutboundQueue();

                        try { await sendTask.ConfigureAwait(false); } catch { }
                        try { await recvTask.ConfigureAwait(false); } catch { }

                        if (firstFinished.IsFaulted && firstFinished.Exception != null)
                        {
                            Exception inner = firstFinished.Exception.GetBaseException();
                            if (!(inner is OperationCanceledException && ct.IsCancellationRequested))
                            {
                                _lastError = inner.Message;
                            }
                        }
                    }

                    // SendLoopAsync has already exited, so CloseAsync is strictly serialized and never races SendAsync.
                    if (socket.State == WebSocketState.Open || socket.State == WebSocketState.CloseReceived)
                    {
                        try
                        {
                            using (var closeCts = new CancellationTokenSource(500))
                            {
                                await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "shutdown", closeCts.Token).ConfigureAwait(false);
                            }
                        }
                        catch { }
                    }
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested || _disposed)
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
                    DrainAndCompletePendingBatches();
                    try
                    {
                        SetConnected(false);
                    }
                    catch (Exception ex)
                    {
                        _lastError = ex.Message;
                    }
                    finally
                    {
                        if (socket != null)
                        {
                            try { socket.Dispose(); } catch { }
                        }
                    }
                }

                if (!ct.IsCancellationRequested && !_disposed)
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
                try { socket.Dispose(); } catch { }

                var fallback = new ClientWebSocket();
                fallback.Options.AddSubProtocol(Nt4Protocol.SubprotocolV40);
                fallback.Options.KeepAliveInterval = TimeSpan.FromSeconds(10);
                try
                {
                    await fallback.ConnectAsync(_serverUri, ct).ConfigureAwait(false);
                    return fallback;
                }
                catch
                {
                    try { fallback.Dispose(); } catch { }
                    throw;
                }
            }
            catch
            {
                try { socket.Dispose(); } catch { }
                throw;
            }
        }

        private async Task SendSubscribeAndPendingPublishesAsync(ClientWebSocket socket, CancellationToken ct)
        {
            string subJson = Nt4Protocol.BuildSubscribeMessage(
                subUid: 1,
                topics: _subscribePrefixes,
                prefix: true,
                periodicSeconds: _periodicSeconds);
            byte[] subBytes = Encoding.UTF8.GetBytes(subJson);
            await socket.SendAsync(new ArraySegment<byte>(subBytes), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);

            // Send initial NT4 RTT timestamp sync ping (-1)
            byte[] pingFrame = Nt4Protocol.EncodeValueFrame(-1, 0L, Nt4TypeCode.Int, GetLocalMonotonicUs());
            await socket.SendAsync(new ArraySegment<byte>(pingFrame), WebSocketMessageType.Binary, true, ct).ConfigureAwait(false);

            foreach (var kv in _publishedTopics)
            {
                var pub = kv.Value;
                Nt4TypeCode typeCode;
                bool hasValue;
                object lastValue;
                int pubUid;
                string name;

                lock (pub.Sync)
                {
                    name = pub.Name;
                    pubUid = pub.PubUid;
                    typeCode = pub.TypeCode;
                    hasValue = pub.HasValue;
                    lastValue = pub.LastValue;
                }

                string pubJson = Nt4Protocol.BuildPublishMessage(name, pubUid, typeCode);
                byte[] pubBytes = Encoding.UTF8.GetBytes(pubJson);
                await socket.SendAsync(new ArraySegment<byte>(pubBytes), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);

                lock (pub.Sync)
                {
                    pub.AnnouncedOnCurrentSocket = true;
                }

                if (hasValue)
                {
                    byte[] valBytes = Nt4Protocol.EncodeValueFrame(pubUid, GetPublishTimestampUs(), typeCode, lastValue);
                    await socket.SendAsync(new ArraySegment<byte>(valBytes), WebSocketMessageType.Binary, true, ct).ConfigureAwait(false);
                }
            }
        }

        private async Task SendLoopAsync(ClientWebSocket socket, CancellationToken ct)
        {
            using (var binaryBatchStream = new MemoryStream(256))
            {
                while (!ct.IsCancellationRequested && socket.State == WebSocketState.Open)
                {
                    OutboundBatch batch = null;
                    Task waitTask = null;

                    lock (_queueLock)
                    {
                        if (_outboundQueue.Count > 0)
                        {
                            batch = _outboundQueue.Dequeue();
                        }
                        else
                        {
                            if (_outboundSignal.Task.IsCompleted)
                            {
                                _outboundSignal = CreateSignal();
                            }
                            waitTask = _outboundSignal.Task;
                        }
                    }

                    if (batch == null)
                    {
                        using (ct.Register(s => ((TaskCompletionSource<bool>)s).TrySetResult(false), _outboundSignal))
                        {
                            await waitTask.ConfigureAwait(false);
                        }
                        continue;
                    }

                    if (batch.CancellationToken.IsCancellationRequested)
                    {
                        batch.Completion?.TrySetCanceled(batch.CancellationToken);
                        continue;
                    }

                    try
                    {
                        binaryBatchStream.SetLength(0);
                        long tsUs = GetPublishTimestampUs();

                        for (int i = 0; i < batch.Items.Length; i++)
                        {
                            Nt4PublishItem item = batch.Items[i];
                            var pub = _publishedTopics.GetOrAdd(item.TopicName, name => new PublishedTopic
                            {
                                Name = name,
                                PubUid = Interlocked.Increment(ref _nextPubUid),
                                TypeCode = item.TypeCode,
                                AnnouncedOnCurrentSocket = false
                            });

                            bool needsAnnounce;
                            int pubUid;
                            lock (pub.Sync)
                            {
                                needsAnnounce = !pub.AnnouncedOnCurrentSocket;
                                pubUid = pub.PubUid;
                            }

                            if (needsAnnounce)
                            {
                                string pubJson = Nt4Protocol.BuildPublishMessage(item.TopicName, pubUid, item.TypeCode);
                                byte[] jsonBytes = Encoding.UTF8.GetBytes(pubJson);
                                await socket.SendAsync(new ArraySegment<byte>(jsonBytes), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
                                lock (pub.Sync)
                                {
                                    pub.AnnouncedOnCurrentSocket = true;
                                }
                            }

                            byte[] frameBytes = Nt4Protocol.EncodeValueFrame(pubUid, tsUs, item.TypeCode, item.Value);
                            binaryBatchStream.Write(frameBytes, 0, frameBytes.Length);
                        }

                        if (binaryBatchStream.Length > 0)
                        {
                            await socket.SendAsync(
                                new ArraySegment<byte>(binaryBatchStream.GetBuffer(), 0, (int)binaryBatchStream.Length),
                                WebSocketMessageType.Binary,
                                true,
                                ct).ConfigureAwait(false);
                        }

                        batch.Completion?.TrySetResult(true);
                    }
                    catch (OperationCanceledException) when (ct.IsCancellationRequested)
                    {
                        batch.Completion?.TrySetResult(false);
                        break;
                    }
                    catch (Exception ex)
                    {
                        _lastError = ex.Message;
                        batch.Completion?.TrySetResult(false);
                        throw;
                    }
                }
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
                            if (ms.Length + result.Count > _maxReceivePayloadBytes)
                            {
                                string err = $"NT4 receive payload exceeded maximum allowed size ({_maxReceivePayloadBytes} bytes).";
                                _lastError = err;
                                throw new InvalidDataException(err);
                            }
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
                            _latestValues.TryRemove(removedName, out _);
                        }
                        else if (!string.IsNullOrEmpty(msg.Name))
                        {
                            _topicToId.TryRemove(msg.Name, out _);
                            _latestValues.TryRemove(msg.Name, out _);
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
                    if (frame.TopicId == -1)
                    {
                        // NT4 RTT timestamp sync response: [-1, serverTimeUs, int(2), clientSentTimeUs]
                        long clientSentUs = frame.AsLong(-1);
                        if (clientSentUs >= 0 && frame.TimestampUs > 0)
                        {
                            long nowClientUs = GetLocalMonotonicUs();
                            long rttUs = Math.Max(0L, nowClientUs - clientSentUs);
                            long estimatedServerNowUs = frame.TimestampUs + (rttUs / 2L);
                            long offsetUs = estimatedServerNowUs - nowClientUs;
                            Interlocked.Exchange(ref _serverTimeOffsetUs, offsetUs);
                            Interlocked.Exchange(ref _hasServerTimeSync, 1);
                        }
                        continue;
                    }

                    if (frame.TopicId < 0)
                    {
                        continue;
                    }

                    if (_idToTopic.TryGetValue(frame.TopicId, out string topicName))
                    {
                        _latestValues[topicName] = frame;
                        Interlocked.Increment(ref _totalFramesReceived);

                        if (string.Equals(topicName, Nt4Topics.RobotHeartbeat, StringComparison.Ordinal) ||
                            string.Equals(topicName, Nt4Topics.RobotX, StringComparison.Ordinal))
                        {
                            recordedUpdate = true;
                        }

                        try
                        {
                            ValueReceived?.Invoke(topicName, frame);
                        }
                        catch (Exception listenerEx)
                        {
                            _lastError = listenerEx.Message;
                        }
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
                lock (kv.Value.Sync)
                {
                    kv.Value.AnnouncedOnCurrentSocket = false;
                }
            }
        }

        private void SetConnected(bool connected)
        {
            if (_isConnected == connected) return;
            _isConnected = connected;
            ConnectionStateChanged?.Invoke(connected);
        }

        private long GetLocalMonotonicUs()
        {
            return (long)(_clock.Elapsed.TotalMilliseconds * 1000.0);
        }

        /// <summary>
        /// Returns synced NT4 server timestamp in microseconds when RTT sync has completed,
        /// or 0 (NT4 server-now) prior to sync so unsynced local elapsed clocks are never sent.
        /// </summary>
        private long GetPublishTimestampUs()
        {
            if (Volatile.Read(ref _hasServerTimeSync) == 0)
            {
                return 0L;
            }
            long synced = GetLocalMonotonicUs() + Interlocked.Read(ref _serverTimeOffsetUs);
            return synced > 0L ? synced : 0L;
        }

        private void SignalOutboundQueue()
        {
            lock (_queueLock)
            {
                _outboundSignal.TrySetResult(true);
            }
        }

        private void DrainAndCompletePendingBatches()
        {
            List<OutboundBatch> pending = null;
            lock (_queueLock)
            {
                if (_outboundQueue.Count > 0)
                {
                    pending = new List<OutboundBatch>(_outboundQueue.Count);
                    while (_outboundQueue.Count > 0)
                    {
                        pending.Add(_outboundQueue.Dequeue());
                    }
                }
                _outboundSignal.TrySetResult(false);
            }

            if (pending != null)
            {
                for (int i = 0; i < pending.Count; i++)
                {
                    pending[i].Completion?.TrySetResult(false);
                }
            }
        }

        private static TaskCompletionSource<bool> CreateSignal()
            => new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Dispose()
        {
            CancellationTokenSource cts;
            Task worker;
            ClientWebSocket activeSock;

            lock (_lifecycleLock)
            {
                if (_disposed) return;
                _disposed = true;

                cts = _cts;
                worker = _workerTask;
                _cts = null;
                _workerTask = null;
                activeSock = _activeSocket;
            }

            if (cts != null)
            {
                try { cts.Cancel(); } catch { }
            }

            DrainAndCompletePendingBatches();

            // Bounded non-deadlocking teardown: all async continuations inside RunLoopAsync use ConfigureAwait(false),
            // so waiting up to 500 ms never deadlocks Unity's main-thread SynchronizationContext.
            bool workerCompleted = true;
            if (worker != null && !worker.IsCompleted)
            {
                try
                {
                    workerCompleted = worker.Wait(500);
                }
                catch
                {
                    workerCompleted = true;
                }
            }

            if (!workerCompleted && activeSock != null)
            {
                try { activeSock.Abort(); } catch { }
            }

            if (workerCompleted && cts != null)
            {
                try { cts.Dispose(); } catch { }
            }

            _isConnected = false;
        }
    }
}
