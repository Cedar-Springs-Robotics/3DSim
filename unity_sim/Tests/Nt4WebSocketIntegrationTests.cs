using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using FrcSim.Core;
using Xunit;

namespace FrcSim.Tests
{
    /// <summary>
    /// End-to-end live loopback integration and hardening tests verifying Nt4WebSocketClient against
    /// TestNt4WebSocketServer: 50 Hz telemetry, fragmented >16 KB frames, max-payload guard,
    /// concurrent Publish+Dispose stress, atomic FIFO batch ordering, unannounce/reconnect cache clearing,
    /// and RTT timestamp sync.
    /// </summary>
    public class Nt4WebSocketIntegrationTests
    {
        [Fact]
        public async Task LiveLoopbackNt4Server_Streams50HzTelemetryAndReceivesClientControls()
        {
            using (var server = new TestNt4WebSocketServer(async (conn, ct) =>
            {
                await Task.Delay(25, ct).ConfigureAwait(false);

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

                await conn.SendTextAsync(announceJson, ct).ConfigureAwait(false);

                int tick = 0;
                while (!ct.IsCancellationRequested && conn.Tcp.Connected)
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

                        await conn.SendBinaryAsync(batch.ToArray(), ct).ConfigureAwait(false);
                    }

                    await Task.Delay(20, ct).ConfigureAwait(false);
                }
            }))
            {
                server.Start();

                using (INt4Client client = new Nt4WebSocketClient(server.BuildUri("frc-unity-sim-test"), new[] { Nt4Topics.SimPrefix }, periodicSeconds: 0.02))
                {
                    client.Start();

                    bool connected = await TestNt4WebSocketServer.WaitUntilAsync(() => client.IsConnected && client.TotalFramesReceived >= 140, 4000);
                    Assert.True(connected, $"Client failed to connect/receive telemetry. LastError={client.LastError}");
                    Assert.True(server.ReceivedSubscribeMessage, "Server did not receive NT4 subscribe text frame.");
                    Assert.Equal(Nt4Protocol.SubprotocolV41, server.NegotiatedSubprotocol);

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

                    await client.PublishDoubleAsync(Nt4Topics.InputVx, 2.5);
                    await client.PublishDoubleAsync(Nt4Topics.InputVy, -1.25);
                    await client.PublishDoubleAsync(Nt4Topics.InputOmega, 0.75);
                    await client.PublishBoolAsync(Nt4Topics.InputFieldRelative, true);
                    await client.PublishStringAsync(Nt4Topics.ControlMode, "physics");

                    bool receivedControls = await TestNt4WebSocketServer.WaitUntilAsync(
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
                    // Unsynced client publishes 0 (NT4 server-now) instead of local elapsed microseconds
                    Assert.Equal(0L, server.ClientPublishedValues[Nt4Topics.ControlMode].TimestampUs);

                    await client.StopAsync();
                    Assert.False(client.IsConnected);
                }
            }
        }

        [Fact]
        public async Task FragmentedWebSocketPayload_Exceeding16KB_ReassemblesCleanly()
        {
            string largeValue = new string('X', 24 * 1024); // 24 KB string payload > 16 KB receive buffer chunk

            using (var server = new TestNt4WebSocketServer(async (conn, ct) =>
            {
                await Task.Delay(25, ct).ConfigureAwait(false);
                string announce = "[{\"method\":\"announce\",\"params\":{\"name\":\"/sim/match/autonStep\",\"id\":42,\"type\":\"string\",\"properties\":{}}}]";
                await conn.SendTextAsync(announce, ct).ConfigureAwait(false);

                byte[] frame = Nt4Protocol.EncodeValueFrame(42, 50000L, Nt4TypeCode.String, largeValue);
                // Split across 4 KB RFC 6455 continuation frames
                await conn.SendFragmentedAsync(opcode: 0x2, frame, chunkSize: 4096, ct).ConfigureAwait(false);

                await Task.Delay(Timeout.Infinite, ct).ConfigureAwait(false);
            }))
            {
                server.Start();
                using (var client = new Nt4WebSocketClient(server.BuildUri("frag-test"), reconnectMinMs: 100, reconnectMaxMs: 250))
                {
                    client.Start();
                    bool received = await TestNt4WebSocketServer.WaitUntilAsync(
                        () => client.GetString(Nt4Topics.MatchAutonStep).Length == largeValue.Length,
                        3000);

                    Assert.True(received, $"Did not receive fragmented >16 KB payload. LastError={client.LastError}");
                    Assert.Equal(largeValue, client.GetString(Nt4Topics.MatchAutonStep));
                    await client.StopAsync();
                }
            }
        }

        [Fact]
        public async Task OversizedPayload_ExceedingMaxCap_IsRejectedAndTriggersCleanReconnect()
        {
            const int testCapBytes = 8 * 1024; // 8 KB cap for fast deterministic test (default production cap is 1 MB)
            Assert.Equal(1024 * 1024, Nt4WebSocketClient.MaxReceivePayloadBytes);

            using (var server = new TestNt4WebSocketServer(async (conn, ct) =>
            {
                await Task.Delay(25, ct).ConfigureAwait(false);
                string announce = "[{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/mode\",\"id\":7,\"type\":\"string\",\"properties\":{}}}]";
                await conn.SendTextAsync(announce, ct).ConfigureAwait(false);

                if (conn.ConnectionNumber == 1)
                {
                    // Send oversized 20 KB payload exceeding 8 KB cap
                    byte[] hugePayload = Nt4Protocol.EncodeValueFrame(7, 1000L, Nt4TypeCode.String, new string('Z', 20 * 1024));
                    await conn.SendFragmentedAsync(opcode: 0x2, hugePayload, chunkSize: 4096, ct).ConfigureAwait(false);
                    await Task.Delay(5000, ct).ConfigureAwait(false);
                }
                else
                {
                    // On reconnect, send valid small frame
                    byte[] okFrame = Nt4Protocol.EncodeValueFrame(7, 2000L, Nt4TypeCode.String, "recovered");
                    await conn.SendBinaryAsync(okFrame, ct).ConfigureAwait(false);
                    await Task.Delay(Timeout.Infinite, ct).ConfigureAwait(false);
                }
            }))
            {
                server.Start();
                using (var client = new Nt4WebSocketClient(
                    server.BuildUri("max-payload-test"),
                    reconnectMinMs: 80,
                    reconnectMaxMs: 200,
                    maxReceivePayloadBytes: testCapBytes))
                {
                    client.Start();

                    bool recovered = await TestNt4WebSocketServer.WaitUntilAsync(
                        () => server.ConnectionCount >= 2 && client.GetString(Nt4Topics.RobotMode) == "recovered",
                        4000);

                    Assert.True(recovered, $"Client failed to reject oversized payload and reconnect. Conns={server.ConnectionCount}, LastError={client.LastError}");
                    await client.StopAsync();
                }
            }
        }

        [Fact]
        public async Task AtomicPublishBatch_PreservesStrictFifoOrderForCommandSeqAndReset()
        {
            using (var server = new TestNt4WebSocketServer(async (conn, ct) =>
            {
                await Task.Delay(Timeout.Infinite, ct).ConfigureAwait(false);
            }))
            {
                server.Start();
                using (var client = new Nt4WebSocketClient(server.BuildUri("batch-order-test")))
                {
                    client.Start();
                    Assert.True(await TestNt4WebSocketServer.WaitUntilAsync(() => client.IsConnected, 3000));

                    const int iterations = 20;
                    for (int i = 1; i <= iterations; i++)
                    {
                        client.PublishBatch(
                            Nt4PublishItem.String(Nt4Topics.MatchCommand, $"cmd-{i}"),
                            Nt4PublishItem.Double(Nt4Topics.MatchCommandSeq, i));

                        client.PublishBatch(
                            Nt4PublishItem.Double(Nt4Topics.ControlResetX, i + 0.1),
                            Nt4PublishItem.Double(Nt4Topics.ControlResetY, i + 0.2),
                            Nt4PublishItem.Double(Nt4Topics.ControlResetHeading, i * 5.0),
                            Nt4PublishItem.Double(Nt4Topics.ControlReset, i));
                    }

                    // 6 frames per iteration = 120 frames total
                    int expectedTotal = iterations * 6;
                    bool allReceived = await TestNt4WebSocketServer.WaitUntilAsync(
                        () => server.ClientPublishedLog.Count >= expectedTotal,
                        4000);

                    Assert.True(allReceived, $"Expected {expectedTotal} logged frames, got {server.ClientPublishedLog.Count}");

                    var log = new List<(string TopicName, Nt4ValueFrame Frame)>();
                    while (server.ClientPublishedLog.TryDequeue(out var entry))
                    {
                        log.Add(entry);
                    }

                    Assert.Equal(expectedTotal, log.Count);
                    for (int i = 0; i < iterations; i++)
                    {
                        int baseIdx = i * 6;
                        int seq = i + 1;
                        Assert.Equal(Nt4Topics.MatchCommand, log[baseIdx + 0].TopicName);
                        Assert.Equal($"cmd-{seq}", log[baseIdx + 0].Frame.AsString());
                        Assert.Equal(Nt4Topics.MatchCommandSeq, log[baseIdx + 1].TopicName);
                        Assert.Equal(seq, log[baseIdx + 1].Frame.AsDouble(), 6);

                        Assert.Equal(Nt4Topics.ControlResetX, log[baseIdx + 2].TopicName);
                        Assert.Equal(Nt4Topics.ControlResetY, log[baseIdx + 3].TopicName);
                        Assert.Equal(Nt4Topics.ControlResetHeading, log[baseIdx + 4].TopicName);
                        Assert.Equal(Nt4Topics.ControlReset, log[baseIdx + 5].TopicName);
                        Assert.Equal(seq, log[baseIdx + 5].Frame.AsDouble(), 6);
                    }

                    await client.StopAsync();
                }
            }
        }

        [Fact]
        public async Task ConcurrentPublishAndDispose_NeverDeadlocksOrThrowsObjectDisposed()
        {
            using (var server = new TestNt4WebSocketServer(async (conn, ct) =>
            {
                await Task.Delay(Timeout.Infinite, ct).ConfigureAwait(false);
            }))
            {
                server.Start();
                var client = new Nt4WebSocketClient(server.BuildUri("stress-test"), reconnectMinMs: 50, reconnectMaxMs: 100);
                client.Start();
                Assert.True(await TestNt4WebSocketServer.WaitUntilAsync(() => client.IsConnected, 3000));

                var stopPublishers = new CancellationTokenSource();
                var publisherTasks = new List<Task>();
                for (int t = 0; t < 6; t++)
                {
                    int workerId = t;
                    publisherTasks.Add(Task.Run(async () =>
                    {
                        for (int i = 0; i < 200 && !stopPublishers.IsCancellationRequested; i++)
                        {
                            client.PublishDouble(Nt4Topics.InputVx, workerId + i * 0.01);
                            client.PublishBatch(
                                Nt4PublishItem.Double(Nt4Topics.InputVy, i * 0.01),
                                Nt4PublishItem.Double(Nt4Topics.InputOmega, -i * 0.01));
                            await client.PublishStringAsync(Nt4Topics.ControlMode, i % 2 == 0 ? "visual" : "physics");
                        }
                    }));
                }

                await Task.Delay(30);

                // Dispose mid-flight while 6 threads are actively publishing; must complete promptly without deadlocking
                Task disposeTask = Task.Run(() => client.Dispose());
                Task completedDispose = await Task.WhenAny(disposeTask, Task.Delay(3000));
                Assert.Same(disposeTask, completedDispose);
                await disposeTask;

                stopPublishers.Cancel();
                Task allPubs = Task.WhenAll(publisherTasks);
                Task completedPubs = await Task.WhenAny(allPubs, Task.Delay(3000));
                Assert.Same(allPubs, completedPubs);
                await allPubs;

                Assert.False(client.IsConnected);
            }
        }

        [Fact]
        public async Task UnannounceAndRttSync_ClearsStaleValuesAndSyncsServerClock()
        {
            using (var server = new TestNt4WebSocketServer(async (conn, ct) =>
            {
                await Task.Delay(25, ct).ConfigureAwait(false);
                await conn.SendTextAsync(
                    "[{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/x\",\"id\":5,\"type\":\"double\"}}]",
                    ct).ConfigureAwait(false);
                await conn.SendBinaryAsync(Nt4Protocol.EncodeValueFrame(5, 1000L, Nt4TypeCode.Double, 9.5), ct).ConfigureAwait(false);

                await Task.Delay(120, ct).ConfigureAwait(false);
                await conn.SendTextAsync(
                    "[{\"method\":\"unannounce\",\"params\":{\"name\":\"/sim/robot/x\",\"id\":5}}]",
                    ct).ConfigureAwait(false);

                await Task.Delay(Timeout.Infinite, ct).ConfigureAwait(false);
            }, respondToRttSync: true))
            {
                server.Start();
                using (var client = new Nt4WebSocketClient(server.BuildUri("unannounce-rtt-test")))
                {
                    client.Start();

                    Assert.True(await TestNt4WebSocketServer.WaitUntilAsync(
                        () => client.TryGetFrame(Nt4Topics.RobotX, out var f) && Math.Abs(f.AsDouble() - 9.5) < 1e-3,
                        3000));

                    Assert.True(await TestNt4WebSocketServer.WaitUntilAsync(() => client.HasServerTimeSync, 3000));

                    // After unannounce, _latestValues must no longer return stale 9.5
                    Assert.True(await TestNt4WebSocketServer.WaitUntilAsync(
                        () => !client.TryGetFrame(Nt4Topics.RobotX, out _),
                        3000));
                    Assert.Equal(-1.0, client.GetDouble(Nt4Topics.RobotX, -1.0), 4);

                    // Publishing after RTT sync uses a positive synced server timestamp
                    await client.PublishDoubleAsync(Nt4Topics.InputVx, 1.25);
                    Assert.True(await TestNt4WebSocketServer.WaitUntilAsync(
                        () => server.ClientPublishedValues.ContainsKey(Nt4Topics.InputVx),
                        2000));
                    Assert.True(server.ClientPublishedValues[Nt4Topics.InputVx].TimestampUs > 0L);

                    await client.StopAsync();
                }
            }
        }
    }
}
