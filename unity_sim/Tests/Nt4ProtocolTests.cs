using System;
using System.Collections.Generic;
using FrcSim.Core;
using Xunit;

namespace FrcSim.Tests
{
    public class Nt4ProtocolTests
    {
        [Fact]
        public void BuildSubscribeMessage_ProducesValidNt4Json()
        {
            string json = Nt4Protocol.BuildSubscribeMessage(1, new[] { "/sim/" }, prefix: true, periodicSeconds: 0.02);
            Assert.Contains("\"method\":\"subscribe\"", json);
            Assert.Contains("\"topics\":[\"/sim/\"]", json);
            Assert.Contains("\"subuid\":1", json);
            Assert.Contains("\"prefix\":true", json);
            Assert.Contains("\"periodic\":0.02", json);
        }

        [Fact]
        public void BuildPublishMessage_ProducesValidNt4Json()
        {
            string json = Nt4Protocol.BuildPublishMessage("/sim/input/vx", 1001, Nt4TypeCode.Double);
            Assert.Contains("\"method\":\"publish\"", json);
            Assert.Contains("\"name\":\"/sim/input/vx\"", json);
            Assert.Contains("\"pubuid\":1001", json);
            Assert.Contains("\"type\":\"double\"", json);
        }

        [Fact]
        public void ParseServerTextMessage_HandlesAnnounceAndUnannounceWithNestedProperties()
        {
            string serverJson =
                "[{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/x\",\"id\":7,\"type\":\"double\",\"pubuid\":-1,\"properties\":{\"persistent\":false,\"cached\":true}}}," +
                "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/mode\",\"id\":8,\"type\":\"string\",\"properties\":{}}}," +
                "{\"method\":\"unannounce\",\"params\":{\"name\":\"/sim/robot/x\",\"id\":7}}]";

            List<Nt4ServerMessage> msgs = Nt4Protocol.ParseServerTextMessage(serverJson);
            Assert.Equal(3, msgs.Count);

            Assert.Equal("announce", msgs[0].Method);
            Assert.Equal("/sim/robot/x", msgs[0].Name);
            Assert.Equal(7, msgs[0].Id);
            Assert.Equal("double", msgs[0].Type);

            Assert.Equal("announce", msgs[1].Method);
            Assert.Equal("/sim/robot/mode", msgs[1].Name);
            Assert.Equal(8, msgs[1].Id);
            Assert.Equal("string", msgs[1].Type);

            Assert.Equal("unannounce", msgs[2].Method);
            Assert.Equal(7, msgs[2].Id);
        }

        [Fact]
        public void ValueFrame_EncodeAndDecode_AllNt4PrimitiveTypes()
        {
            byte[] bDouble = Nt4Protocol.EncodeValueFrame(10, 1234567L, Nt4TypeCode.Double, 8.23);
            byte[] bBool = Nt4Protocol.EncodeValueFrame(11, 1234568L, Nt4TypeCode.Boolean, true);
            byte[] bInt = Nt4Protocol.EncodeValueFrame(12, 1234569L, Nt4TypeCode.Int, -42L);
            byte[] bFloat = Nt4Protocol.EncodeValueFrame(13, 1234570L, Nt4TypeCode.Float, 1.5f);
            byte[] bString = Nt4Protocol.EncodeValueFrame(14, 1234571L, Nt4TypeCode.String, "physics");

            var fDouble = Nt4Protocol.DecodeValueFrames(bDouble, 0, bDouble.Length)[0];
            Assert.Equal(10, fDouble.TopicId);
            Assert.Equal(1234567L, fDouble.TimestampUs);
            Assert.Equal(Nt4TypeCode.Double, fDouble.TypeCode);
            Assert.Equal(8.23, fDouble.AsDouble(), 6);

            var fBool = Nt4Protocol.DecodeValueFrames(bBool, 0, bBool.Length)[0];
            Assert.Equal(Nt4TypeCode.Boolean, fBool.TypeCode);
            Assert.True(fBool.AsBool());

            var fInt = Nt4Protocol.DecodeValueFrames(bInt, 0, bInt.Length)[0];
            Assert.Equal(Nt4TypeCode.Int, fInt.TypeCode);
            Assert.Equal(-42L, fInt.AsLong());

            var fFloat = Nt4Protocol.DecodeValueFrames(bFloat, 0, bFloat.Length)[0];
            Assert.Equal(Nt4TypeCode.Float, fFloat.TypeCode);
            Assert.Equal(1.5, fFloat.AsDouble(), 4);

            var fString = Nt4Protocol.DecodeValueFrames(bString, 0, bString.Length)[0];
            Assert.Equal(Nt4TypeCode.String, fString.TypeCode);
            Assert.Equal("physics", fString.AsString());
        }

        [Fact]
        public void BuildWebSocketUri_HonorsDefaultsAndEnvOverrides()
        {
            Uri defUri = Nt4Protocol.BuildWebSocketUri(envLookup: _ => null);
            Assert.Equal("ws://127.0.0.1:5810/nt/frc-unity-sim", defUri.ToString());

            Uri envHostPort = Nt4Protocol.BuildWebSocketUri(envLookup: key =>
                key == "NT4_HOST" ? "localhost" :
                key == "NT4_PORT" ? "5811" : null);
            Assert.Equal("ws://localhost:5811/nt/frc-unity-sim", envHostPort.ToString());

            Uri envUrl = Nt4Protocol.BuildWebSocketUri(envLookup: key =>
                key == "NT4_URL" ? "ws://127.0.0.1:5899/nt/custom" : null);
            Assert.Equal("ws://127.0.0.1:5899/nt/custom", envUrl.ToString());

            Uri wssUrl = Nt4Protocol.BuildWebSocketUri(urlOverride: "wss://sim.example.org:8443/nt/secure", envLookup: _ => null);
            Assert.Equal("wss://sim.example.org:8443/nt/secure", wssUrl.ToString());
        }

        [Theory]
        [InlineData("http://127.0.0.1:5810/nt/bad")]
        [InlineData("javascript:alert(1)")]
        [InlineData("not a valid uri at all")]
        [InlineData("ws://127.0.0.1:0/nt/bad")]
        [InlineData("ws://127.0.0.1:99999/nt/bad")]
        public void BuildWebSocketUri_InvalidUrlOrScheme_ReturnsCleanFallbackWithoutThrowing(string invalidUrl)
        {
            Assert.False(Nt4Protocol.TryBuildWebSocketUri(out Uri failed, out string error, urlOverride: invalidUrl, envLookup: _ => null));
            Assert.Null(failed);
            Assert.False(string.IsNullOrWhiteSpace(error));

            Uri fallback = Nt4Protocol.BuildWebSocketUri(urlOverride: invalidUrl, envLookup: _ => null);
            Assert.Equal("ws://127.0.0.1:5810/nt/frc-unity-sim", fallback.ToString());
        }

        [Theory]
        [InlineData(-1)]
        [InlineData(65536)]
        [InlineData(999999)]
        public void BuildWebSocketUri_InvalidPort_ReturnsCleanFallback(int badPort)
        {
            Assert.False(Nt4Protocol.TryBuildWebSocketUri(out _, out string error, host: "127.0.0.1", port: badPort, envLookup: _ => null));
            Assert.False(string.IsNullOrWhiteSpace(error));

            Uri fallback = Nt4Protocol.BuildWebSocketUri(host: "127.0.0.1", port: badPort, envLookup: _ => null);
            Assert.Equal("ws://127.0.0.1:5810/nt/frc-unity-sim", fallback.ToString());
        }

        [Fact]
        public void ValueFrame_AsDoubleAndAsLong_RejectNaNAndInfinity()
        {
            Assert.Equal(4.2, new Nt4ValueFrame(1, 0, Nt4TypeCode.Double, double.NaN).AsDouble(4.2), 6);
            Assert.Equal(4.2, new Nt4ValueFrame(1, 0, Nt4TypeCode.Double, double.PositiveInfinity).AsDouble(4.2), 6);
            Assert.Equal(4.2, new Nt4ValueFrame(1, 0, Nt4TypeCode.Double, double.NegativeInfinity).AsDouble(4.2), 6);
            Assert.Equal(4.2, new Nt4ValueFrame(1, 0, Nt4TypeCode.Float, float.NaN).AsDouble(4.2), 6);
            Assert.Equal(4.2, new Nt4ValueFrame(1, 0, Nt4TypeCode.Float, float.PositiveInfinity).AsDouble(4.2), 6);
            Assert.Equal(4.2, new Nt4ValueFrame(1, 0, Nt4TypeCode.String, "NaN").AsDouble(4.2), 6);
            Assert.Equal(4.2, new Nt4ValueFrame(1, 0, Nt4TypeCode.String, "Infinity").AsDouble(4.2), 6);

            Assert.Equal(7L, new Nt4ValueFrame(1, 0, Nt4TypeCode.Double, double.NaN).AsLong(7L));
            Assert.Equal(7L, new Nt4ValueFrame(1, 0, Nt4TypeCode.Double, double.PositiveInfinity).AsLong(7L));
            Assert.Equal(7L, new Nt4ValueFrame(1, 0, Nt4TypeCode.Float, float.NaN).AsLong(7L));
            Assert.True(new Nt4ValueFrame(1, 0, Nt4TypeCode.Double, double.NaN).AsBool(true));
        }

        [Theory]
        [InlineData(double.NaN)]
        [InlineData(double.PositiveInfinity)]
        [InlineData(double.NegativeInfinity)]
        [InlineData(0.0)]
        [InlineData(-0.5)]
        public void BuildSubscribeMessage_NonFiniteOrNonPositivePeriodic_FallsBackToDefault(double badPeriodic)
        {
            string json = Nt4Protocol.BuildSubscribeMessage(1, new[] { "/sim/" }, periodicSeconds: badPeriodic);
            Assert.Contains("\"periodic\":0.02", json);
            Assert.DoesNotContain("NaN", json);
            Assert.DoesNotContain("Infinity", json);
        }

        [Fact]
        public void DecodeValueFrames_MalformedItemInBatch_DoesNotAbortValidFrames()
        {
            byte[] valid1 = Nt4Protocol.EncodeValueFrame(10, 100L, Nt4TypeCode.Double, 3.25);
            byte[] malformed = MiniMsgPack.Encode(new object[] { "not-an-int", 200L, 1, 9.99 });
            byte[] valid2 = Nt4Protocol.EncodeValueFrame(11, 300L, Nt4TypeCode.String, "ok");

            byte[] combined = new byte[valid1.Length + malformed.Length + valid2.Length];
            Buffer.BlockCopy(valid1, 0, combined, 0, valid1.Length);
            Buffer.BlockCopy(malformed, 0, combined, valid1.Length, malformed.Length);
            Buffer.BlockCopy(valid2, 0, combined, valid1.Length + malformed.Length, valid2.Length);

            List<Nt4ValueFrame> frames = Nt4Protocol.DecodeValueFrames(combined, 0, combined.Length);
            Assert.Equal(2, frames.Count);
            Assert.Equal(10, frames[0].TopicId);
            Assert.Equal(3.25, frames[0].AsDouble(), 4);
            Assert.Equal(11, frames[1].TopicId);
            Assert.Equal("ok", frames[1].AsString());
        }

        [Fact]
        public void ParseServerTextMessage_MalformedEntryInBatch_DoesNotAbortValidMessages()
        {
            string json =
                "[{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/x\",\"id\":1,\"type\":\"double\"}}," +
                "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/bad\",\"id\":\"not-an-int\",\"type\":\"double\"}}," +
                "{\"method\":\"announce\",\"params\":{\"name\":\"/sim/robot/y\",\"id\":2,\"type\":\"double\"}}]";

            List<Nt4ServerMessage> msgs = Nt4Protocol.ParseServerTextMessage(json);
            Assert.Equal(2, msgs.Count);
            Assert.Equal("/sim/robot/x", msgs[0].Name);
            Assert.Equal(1, msgs[0].Id);
            Assert.Equal("/sim/robot/y", msgs[1].Name);
            Assert.Equal(2, msgs[1].Id);
        }

        [Fact]
        public void ParseServerTextMessage_DeeplyNestedJson_ThrowsFormatException()
        {
            int depth = Nt4Protocol.MaxJsonRecursionDepth + 10;
            string deepJson = new string('[', depth) + "1" + new string(']', depth);
            Assert.Throws<FormatException>(() => Nt4Protocol.ParseServerTextMessage(deepJson));
        }
    }
}
