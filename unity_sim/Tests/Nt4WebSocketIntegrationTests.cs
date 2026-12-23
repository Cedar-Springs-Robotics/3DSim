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
using Xunit;

namespace FrcSim.Tests
{
    /// <summary>
    /// End-to-end live loopback integration test verifying Nt4WebSocketClient against a mock RFC 6455
    /// NT4 v4.1 WebSocket server streaming /sim/robot/* and /sim/modules/0..3/* at 50 Hz
    /// and receiving client-published /sim/input/* & /sim/control/* frames.
    /// </summary>
    public class Nt4WebSocketIntegrationTests
    {
        [Fact]
        public async Task LiveLoopbackNt4Server_Streams50HzTelemetryAndReceivesClientControls()
        {
            using (var server = new MockNt4WebSocketServer())
            {
                server.Start();
                var uri = new Uri($"ws://127.0.0.1:{server.Port}/nt/frc-unity-sim-test");

                using (var client = new Nt4WebSocketClient(uri, new[] { Nt4Topics.SimPrefix }, periodicSeconds: 0.02))
                {
                    client.Start();

                    // Wait up to 4 seconds for connection + ~10 ticks (~200 ms at 50 Hz, 14 topics/tick = 140 frames)
                    bool connected = await WaitUntilAsync(() => client.IsConnected && client.TotalFramesReceived >= 140, 4000);
                    Assert.True(connected, $"Client failed to connect/receive telemetry. LastError={client.LastError}");
                    Assert.True(server.ReceivedSubscribeMessage, "Server did not receive NT4 subscribe text frame.");
                    Assert.Equal(Nt4Protocol.SubprotocolV41, server.NegotiatedSubprotocol);

                    // Verify live robot pose & module telemetry
                    Assert.True(client.GetDouble(Nt4Topics.RobotX) > 2.0, "Expected robot X to advance from 2.0");
                    Assert.Equal(4.115, client.GetDouble(Nt4Topics.RobotY), 2);
                    Assert.True(client.GetDouble(Nt4Topics.RobotHeading) > 0.0, "Expected robot heading to advance");
                    Assert.Equal("visual", client.GetString(Nt4Topics.RobotMode));
                    Assert.True(client.GetBool(Nt4Topics.RobotFieldRelative));
                    Assert.True(client.GetDouble(Nt4Topics.RobotHeartbeat) > 0.0);

                    for (int m = 0; m < 4; m++)
                    {
                        Assert.Equal(15.0 + m * 5.0, client.GetDouble(Nt4Topics.ModuleAngle(m)), 2);
                        Assert.Equal(2.25, client.GetDouble(Nt4Topics.ModuleSpeed(m)), 2);
                    }

                    double hz = client.GetUpdatesPerSecond();
                    Assert.True(hz >= 20.0, $"Expected active ~50 Hz rate (>= 20 Hz), got {hz:F1} Hz");

                    // Now publish client drive & control topics back to the server
                    await client.PublishDoubleAsync(Nt4Topics.InputVx, 2.5);
                    await client.PublishDoubleAsync(Nt4Topics.InputVy, -1.25);
                    await client.PublishDoubleAsync(Nt4Topics.InputOmega, 0.75);
                    await client.PublishBoolAsync(Nt4Topics.InputFieldRelative, true);
                    await client.PublishStringAsync(Nt4Topics.ControlMode, "physics");

                    bool receivedControls = await WaitUntilAsync(
                        () => server.ClientPublishedValues.ContainsKey(Nt4Topics.InputVx) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.InputVy) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.InputOmega) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.InputFieldRelative) &&
                              server.ClientPublishedValues.ContainsKey(Nt4Topics.ControlMode),
                        3000);

                    Assert.True(receivedControls, "Server did not receive all published client control frames.");
                    Assert.Equal(2.5, server.ClientPublishedValues[Nt4Topics.InputVx].AsDouble(), 4);
                    Assert.Equal(-1.25, server.ClientPublishedValues[Nt4Topics.InputVy].AsDouble(), 4);
                    Assert.Equal(0.75, server.ClientPublishedValues[Nt4Topics.InputOmega].AsDouble(), 4);
                    Assert.True(server.ClientPublishedValues[Nt4Topics.InputFieldRelative].AsBool());
                    Assert.Equal("physics", server.ClientPublishedValues[Nt4Topics.ControlMode].AsString());

                    await client.StopAsync();
                    Assert.False(client.IsConnected);
                }
            }
        }

        private static async Task<bool> WaitUntilAsync(Func<bool> predicate, int timeoutMs)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                if (predicate()) return true;
                await Task.Delay(20).ConfigureAwait(false);
            }
            return predicate();
        }

        /// <summary>
        /// Minimal RFC 6455 loopback WebSocket server implementing NT4 v4.1 announce, 50 Hz telemetry streaming,
        /// and client publish parsing. Works reliably on macOS, Linux, and Windows without elevated privileges.
        /// </summary>
        private sealed class MockNt4WebSocketServer : IDisposable
        {
            private readonly TcpListener _listener;
            private readonly CancellationTokenSource _cts = new CancellationTokenSource();
            private Task _acceptTask;

            public int Port { get; private set; }
            public string NegotiatedSubprotocol { get; private set; }
            public volatile bool ReceivedSubscribeMessage;
            public ConcurrentDictionary<string, Nt4ValueFrame> ClientPublishedValues { get; } =
                new ConcurrentDictionary<string, Nt4ValueFrame>(StringComparer.Ordinal);

            private readonly ConcurrentDictionary<int, string> _clientPubUidToName =
                new ConcurrentDictionary<int, string>();

            public MockNt4WebSocketServer()
            {
                _listener = new TcpListener(IPAddress.Loopback, 0);
            }

            public void Start()
            {
                _listener.Start();
                Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
                _acceptTask = Task.Run(() => AcceptAndServeAsync(_cts.Token));
            }

            private async Task AcceptAndServeAsync(CancellationToken ct)
            {
                try
                {
                    using (TcpClient tcp = await _listener.AcceptTcpClientAsync().ConfigureAwait(false))
                    using (NetworkStream stream = tcp.GetStream())
                    {
                        if (!await PerformHandshakeAsync(stream, ct).ConfigureAwait(false))
                            return;

                        var writeLock = new SemaphoreSlim(1, 1);
                        Task readTask = ReadClientFramesAsync(stream, ct);

                        // Wait briefly for subscribe, then announce & stream at 50 Hz
                        await Task.Delay(30, ct).ConfigureAwait(false);

                        string announceJson = "[" +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/x\",\"id\":1,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/y\",\"id\":2,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/heading\",\"id\":3,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/fieldRelative\",\"id\":4,\"type\":\"boolean\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/mode\",\"id\":5,\"type\":\"string\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/heartbeat\",\"id\":6,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/0/angle\",\"id\":10,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/0/speed\",\"id\":11,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/1/angle\",\"id\":12,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/1/speed\",\"id\":13,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/2/angle\",\"id\":14,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/2/speed\",\"id\":15,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/3/angle\",\"id\":16,\"type\":\"double\",\"properties\":{}}}," +
                            "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/modules/3/speed\",\"id\":17,\"type\":\"double\",\"properties\":{}}}" +
                            "]";

                        await SendFrameAsync(stream, writeLock, opcode: 0x1, Encoding.UTF8.GetBytes(announceJson), ct).ConfigureAwait(false);

                        int tick = 0;
                        while (!ct.IsCancellationRequested && tcp.Connected)
                        {
                            tick++;
                            long ts = tick * 20000L;
                            double simTime = tick * 0.02;

                            using (var batch = new MemoryStream(256))
                            {
                                void Add(int id, Nt4TypeCode tc, object val)
                                {
                                    byte[] f = Nt4Protocol.EncodeValueFrame(id, ts, tc, val);
                                    batch.Write(f, 0, f.Length);
                                }

                                Add(1, Nt4TypeCode.Double, 2.0 + simTime * 1.5);
                                Add(2, Nt4TypeCode.Double, 4.115);
                                Add(3, Nt4TypeCode.Double, simTime * 30.0);
                                Add(4, Nt4TypeCode.Boolean, true);
                                Add(5, Nt4TypeCode.String, "visual");
                                Add(6, Nt4TypeCode.Double, simTime);
                                for (int m = 0; m < 4; m++)
                                {
                                    Add(10 + m * 2, Nt4TypeCode.Double, 15.0 + m * 5.0);
                                    Add(11 + m * 2, Nt4TypeCode.Double, 2.25);
                                }

                                await SendFrameAsync(stream, writeLock, opcode: 0x2, batch.ToArray(), ct).ConfigureAwait(false);
                            }

                            await Task.Delay(20, ct).ConfigureAwait(false);
                        }

                        await readTask.ConfigureAwait(false);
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

            private async Task ReadClientFramesAsync(NetworkStream stream, CancellationToken ct)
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
                            break;

                        if (masked && maskKey != null)
                        {
                            for (int i = 0; i < payload.Length; i++)
                                payload[i] ^= maskKey[i % 4];
                        }

                        if (opcode == 0x8) // Close
                            break;

                        if (opcode == 0x1) // Text JSON
                        {
                            string json = Encoding.UTF8.GetString(payload);
                            var msgs = Nt4Protocol.ParseServerTextMessage(json);
                            foreach (var m in msgs)
                            {
                                if (m.Method == "subscribe") ReceivedSubscribeMessage = true;
                                else if (m.Method == "publish" && !string.IsNullOrEmpty(m.Name))
                                    _clientPubUidToName[m.PubUid] = m.Name;
                            }
                        }
                        else if (opcode == 0x2) // Binary MessagePack
                        {
                            var frames = Nt4Protocol.DecodeValueFrames(payload, 0, payload.Length);
                            foreach (var f in frames)
                            {
                                if (_clientPubUidToName.TryGetValue(f.TopicId, out string name))
                                {
                                    ClientPublishedValues[name] = f;
                                }
                            }
                        }
                    }
                }
                catch { }
            }

            private static async Task SendFrameAsync(NetworkStream stream, SemaphoreSlim writeLock, byte opcode, byte[] payload, CancellationToken ct)
            {
                await writeLock.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    using (var ms = new MemoryStream(payload.Length + 10))
                    {
                        ms.WriteByte((byte)(0x80 | (opcode & 0x0f))); // FIN=1
                        if (payload.Length <= 125)
                        {
                            ms.WriteByte((byte)payload.Length);
                        }
                        else if (payload.Length <= ushort.MaxValue)
                        {
                            ms.WriteByte(126);
                            ms.WriteByte((byte)(payload.Length >> 8));
                            ms.WriteByte((byte)(payload.Length & 0xff));
                        }
                        else
                        {
                            ms.WriteByte(127);
                            ulong len = (ulong)payload.Length;
                            for (int i = 7; i >= 0; i--)
                                ms.WriteByte((byte)((len >> (i * 8)) & 0xff));
                        }
                        ms.Write(payload, 0, payload.Length);
                        byte[] frame = ms.ToArray();
                        await stream.WriteAsync(frame, 0, frame.Length, ct).ConfigureAwait(false);
                        await stream.FlushAsync(ct).ConfigureAwait(false);
                    }
                }
                finally
                {
                    writeLock.Release();
                }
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
}
