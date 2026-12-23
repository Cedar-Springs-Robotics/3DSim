using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FrcSim.Core;

namespace FrcSim.Tests
{
    /// <summary>
    /// Shared RFC 6455 loopback NT4 WebSocket test server fixture used across integration tests.
    /// Supports multi-connection reconnect tests, fragmented frames, oversized payload injection,
    /// RTT timestamp sync responses (-1), and strictly ordered recording of client publications.
    /// </summary>
    internal sealed class TestNt4WebSocketServer : IDisposable
    {
        public sealed class ConnectionContext
        {
            private readonly NetworkStream _stream;
            private readonly SemaphoreSlim _writeLock = new SemaphoreSlim(1, 1);

            public TcpClient Tcp { get; }
            public int ConnectionNumber { get; }

            public ConnectionContext(TcpClient tcp, NetworkStream stream, int connectionNumber)
            {
                Tcp = tcp;
                _stream = stream;
                ConnectionNumber = connectionNumber;
            }

            public Task SendTextAsync(string text, CancellationToken ct)
                => SendFrameAsync(0x1, Encoding.UTF8.GetBytes(text), ct);

            public Task SendBinaryAsync(byte[] payload, CancellationToken ct)
                => SendFrameAsync(0x2, payload, ct);

            /// <summary>
            /// Sends a single WebSocket message split across multiple RFC 6455 continuation frames.
            /// </summary>
            public async Task SendFragmentedAsync(byte opcode, byte[] payload, int chunkSize, CancellationToken ct)
            {
                await _writeLock.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    int offset = 0;
                    bool first = true;
                    while (offset < payload.Length || first)
                    {
                        int len = Math.Min(chunkSize, payload.Length - offset);
                        bool final = (offset + len) >= payload.Length;
                        byte frameOpcode = first ? (byte)(opcode & 0x0f) : (byte)0x0;
                        byte firstByte = (byte)((final ? 0x80 : 0x00) | frameOpcode);

                        await WriteRawFrameNoLockAsync(firstByte, payload, offset, len, ct).ConfigureAwait(false);
                        offset += len;
                        first = false;
                        if (payload.Length == 0) break;
                    }
                    await _stream.FlushAsync(ct).ConfigureAwait(false);
                }
                finally
                {
                    _writeLock.Release();
                }
            }

            public async Task SendFrameAsync(byte opcode, byte[] payload, CancellationToken ct)
            {
                await _writeLock.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    await WriteRawFrameNoLockAsync((byte)(0x80 | (opcode & 0x0f)), payload, 0, payload.Length, ct).ConfigureAwait(false);
                    await _stream.FlushAsync(ct).ConfigureAwait(false);
                }
                finally
                {
                    _writeLock.Release();
                }
            }

            private async Task WriteRawFrameNoLockAsync(byte firstByte, byte[] payload, int offset, int length, CancellationToken ct)
            {
                using (var ms = new MemoryStream(length + 10))
                {
                    ms.WriteByte(firstByte);
                    if (length <= 125)
                    {
                        ms.WriteByte((byte)length);
                    }
                    else if (length <= ushort.MaxValue)
                    {
                        ms.WriteByte(126);
                        ms.WriteByte((byte)(length >> 8));
                        ms.WriteByte((byte)(length & 0xff));
                    }
                    else
                    {
                        ms.WriteByte(127);
                        ulong ulen = (ulong)length;
                        for (int i = 7; i >= 0; i--)
                        {
                            ms.WriteByte((byte)((ulen >> (i * 8)) & 0xff));
                        }
                    }

                    if (length > 0)
                    {
                        ms.Write(payload, offset, length);
                    }

                    byte[] frame = ms.ToArray();
                    await _stream.WriteAsync(frame, 0, frame.Length, ct).ConfigureAwait(false);
                }
            }
        }

        private readonly TcpListener _listener;
        private readonly CancellationTokenSource _cts = new CancellationTokenSource();
        private readonly Func<ConnectionContext, CancellationToken, Task> _onConnected;
        private readonly bool _respondToRttSync;
        private Task _acceptTask;
        private int _connectionCount;

        public int Port { get; private set; }
        public int ConnectionCount => Volatile.Read(ref _connectionCount);
        public string NegotiatedSubprotocol { get; private set; }
        public volatile bool ReceivedSubscribeMessage;
        public ConcurrentDictionary<string, Nt4ValueFrame> ClientPublishedValues { get; } =
            new ConcurrentDictionary<string, Nt4ValueFrame>(StringComparer.Ordinal);
        public ConcurrentQueue<(string TopicName, Nt4ValueFrame Frame)> ClientPublishedLog { get; } =
            new ConcurrentQueue<(string TopicName, Nt4ValueFrame Frame)>();

        public TestNt4WebSocketServer(
            Func<ConnectionContext, CancellationToken, Task> onConnected = null,
            bool respondToRttSync = false)
        {
            _listener = new TcpListener(IPAddress.Loopback, 0);
            _onConnected = onConnected;
            _respondToRttSync = respondToRttSync;
        }

        public void Start()
        {
            _listener.Start();
            Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
            _acceptTask = Task.Run(() => AcceptLoopAsync(_cts.Token));
        }

        public Uri BuildUri(string clientName = "frc-unity-test")
            => new Uri($"ws://127.0.0.1:{Port}/nt/{Uri.EscapeDataString(clientName)}");

        public static async Task<bool> WaitUntilAsync(Func<bool> predicate, int timeoutMs)
        {
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                if (predicate()) return true;
                await Task.Delay(15).ConfigureAwait(false);
            }
            return predicate();
        }

        private async Task AcceptLoopAsync(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                TcpClient tcp;
                try
                {
                    tcp = await _listener.AcceptTcpClientAsync().ConfigureAwait(false);
                }
                catch
                {
                    break;
                }

                int connNum = Interlocked.Increment(ref _connectionCount);
                _ = Task.Run(() => ServeClientAsync(tcp, connNum, ct));
            }
        }

        private async Task ServeClientAsync(TcpClient tcp, int connNum, CancellationToken ct)
        {
            try
            {
                using (tcp)
                using (NetworkStream stream = tcp.GetStream())
                {
                    if (!await PerformHandshakeAsync(stream, ct).ConfigureAwait(false))
                    {
                        return;
                    }

                    var conn = new ConnectionContext(tcp, stream, connNum);
                    var pubUidToName = new ConcurrentDictionary<int, string>();

                    using (var connCts = CancellationTokenSource.CreateLinkedTokenSource(ct))
                    {
                        Task readTask = ReadClientFramesAsync(conn, stream, pubUidToName, connCts.Token);
                        Task appTask = _onConnected != null
                            ? _onConnected(conn, connCts.Token)
                            : readTask;

                        await Task.WhenAny(readTask, appTask).ConfigureAwait(false);
                        try { connCts.Cancel(); } catch { }
                        try { await readTask.ConfigureAwait(false); } catch { }
                        try { await appTask.ConfigureAwait(false); } catch { }
                    }
                }
            }
            catch { }
        }

        private async Task<bool> PerformHandshakeAsync(NetworkStream stream, CancellationToken ct)
        {
            var sb = new StringBuilder();
            byte[] buf = new byte[4096];
            while (!sb.ToString().Contains("\r\n\r\n"))
            {
                int read = await stream.ReadAsync(buf, 0, buf.Length, ct).ConfigureAwait(false);
                if (read <= 0) return false;
                sb.Append(Encoding.ASCII.GetString(buf, 0, read));
            }

            string req = sb.ToString();
            string wsKey = null;
            string protoHeader = null;
            foreach (string line in req.Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries))
            {
                if (line.StartsWith("Sec-WebSocket-Key:", StringComparison.OrdinalIgnoreCase))
                    wsKey = line.Substring("Sec-WebSocket-Key:".Length).Trim();
                else if (line.StartsWith("Sec-WebSocket-Protocol:", StringComparison.OrdinalIgnoreCase))
                    protoHeader = line.Substring("Sec-WebSocket-Protocol:".Length).Trim();
            }

            if (string.IsNullOrEmpty(wsKey)) return false;

            NegotiatedSubprotocol = (protoHeader != null && protoHeader.Contains(Nt4Protocol.SubprotocolV41))
                ? Nt4Protocol.SubprotocolV41
                : Nt4Protocol.SubprotocolV40;

            string acceptKey;
            using (var sha1 = SHA1.Create())
            {
                byte[] hash = sha1.ComputeHash(Encoding.ASCII.GetBytes(wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"));
                acceptKey = Convert.ToBase64String(hash);
            }

            string response =
                "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                $"Sec-WebSocket-Accept: {acceptKey}\r\n" +
                $"Sec-WebSocket-Protocol: {NegotiatedSubprotocol}\r\n\r\n";

            byte[] respBytes = Encoding.ASCII.GetBytes(response);
            await stream.WriteAsync(respBytes, 0, respBytes.Length, ct).ConfigureAwait(false);
            await stream.FlushAsync(ct).ConfigureAwait(false);
            return true;
        }

        private async Task ReadClientFramesAsync(
            ConnectionContext conn,
            NetworkStream stream,
            ConcurrentDictionary<int, string> pubUidToName,
            CancellationToken ct)
        {
            try
            {
                while (!ct.IsCancellationRequested)
                {
                    byte[] header = new byte[2];
                    if (!await ReadExactAsync(stream, header, 0, 2, ct).ConfigureAwait(false)) break;

                    int opcode = header[0] & 0x0f;
                    bool masked = (header[1] & 0x80) != 0;
                    long payloadLen = header[1] & 0x7f;

                    if (payloadLen == 126)
                    {
                        byte[] ext = new byte[2];
                        if (!await ReadExactAsync(stream, ext, 0, 2, ct).ConfigureAwait(false)) break;
                        payloadLen = (ext[0] << 8) | ext[1];
                    }
                    else if (payloadLen == 127)
                    {
                        byte[] ext = new byte[8];
                        if (!await ReadExactAsync(stream, ext, 0, 8, ct).ConfigureAwait(false)) break;
                        payloadLen = 0;
                        for (int i = 0; i < 8; i++) payloadLen = (payloadLen << 8) | ext[i];
                    }

                    byte[] maskKey = null;
                    if (masked)
                    {
                        maskKey = new byte[4];
                        if (!await ReadExactAsync(stream, maskKey, 0, 4, ct).ConfigureAwait(false)) break;
                    }

                    byte[] payload = new byte[payloadLen];
                    if (payloadLen > 0 && !await ReadExactAsync(stream, payload, 0, (int)payloadLen, ct).ConfigureAwait(false))
                    {
                        break;
                    }

                    if (masked && maskKey != null)
                    {
                        for (int i = 0; i < payload.Length; i++)
                        {
                            payload[i] ^= maskKey[i % 4];
                        }
                    }

                    if (opcode == 0x8) // Close
                    {
                        break;
                    }

                    if (opcode == 0x1) // Text JSON
                    {
                        string json = Encoding.UTF8.GetString(payload);
                        List<Nt4ServerMessage> msgs = Nt4Protocol.ParseServerTextMessage(json);
                        foreach (Nt4ServerMessage m in msgs)
                        {
                            if (m.Method == "subscribe")
                            {
                                ReceivedSubscribeMessage = true;
                            }
                            else if (m.Method == "publish" && !string.IsNullOrEmpty(m.Name))
                            {
                                pubUidToName[m.PubUid] = m.Name;
                            }
                        }
                    }
                    else if (opcode == 0x2) // Binary MessagePack
                    {
                        List<Nt4ValueFrame> frames = Nt4Protocol.DecodeValueFrames(payload, 0, payload.Length);
                        foreach (Nt4ValueFrame f in frames)
                        {
                            if (f.TopicId == -1 && _respondToRttSync)
                            {
                                long serverTimeUs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() * 1000L;
                                byte[] pong = Nt4Protocol.EncodeValueFrame(-1, serverTimeUs, Nt4TypeCode.Int, f.AsLong(0));
                                await conn.SendBinaryAsync(pong, ct).ConfigureAwait(false);
                                continue;
                            }

                            if (pubUidToName.TryGetValue(f.TopicId, out string name))
                            {
                                ClientPublishedValues[name] = f;
                                ClientPublishedLog.Enqueue((name, f));
                            }
                        }
                    }
                }
            }
            catch { }
        }

        private static async Task<bool> ReadExactAsync(Stream stream, byte[] buffer, int offset, int count, CancellationToken ct)
        {
            int total = 0;
            while (total < count)
            {
                int n = await stream.ReadAsync(buffer, offset + total, count - total, ct).ConfigureAwait(false);
                if (n <= 0) return false;
                total += n;
            }
            return true;
        }

        public void Dispose()
        {
            try { _cts.Cancel(); } catch { }
            try { _listener.Stop(); } catch { }
            try { _acceptTask?.Wait(500); } catch { }
            _cts.Dispose();
        }
    }
}
