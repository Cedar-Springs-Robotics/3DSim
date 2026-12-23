using System;
using System.IO;
using FrcSim.Core;
using Xunit;

namespace FrcSim.Tests
{
    public class MiniMsgPackTests
    {
        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void Bool_RoundTrips(bool expected)
        {
            byte[] encoded = MiniMsgPack.Encode(expected);
            object decoded = MiniMsgPack.Decode(encoded);
            Assert.Equal(expected, decoded);
        }

        [Theory]
        [InlineData(0.0)]
        [InlineData(1.0)]
        [InlineData(-4.115)]
        [InlineData(16.46)]
        [InlineData(123456.789012)]
        public void Double_RoundTrips(double expected)
        {
            byte[] encoded = MiniMsgPack.Encode(expected);
            object decoded = MiniMsgPack.Decode(encoded);
            Assert.IsType<double>(decoded);
            Assert.Equal(expected, (double)decoded, 10);
        }

        [Theory]
        [InlineData(0f)]
        [InlineData(3.14159f)]
        [InlineData(-42.5f)]
        public void Float_RoundTrips(float expected)
        {
            byte[] encoded = MiniMsgPack.Encode(expected);
            object decoded = MiniMsgPack.Decode(encoded);
            Assert.IsType<float>(decoded);
            Assert.Equal(expected, (float)decoded, 5);
        }

        [Theory]
        [InlineData(0L)]
        [InlineData(42L)]
        [InlineData(127L)]
        [InlineData(128L)]
        [InlineData(255L)]
        [InlineData(1024L)]
        [InlineData(70000L)]
        [InlineData(5_000_000_000L)]
        [InlineData(-1L)]
        [InlineData(-32L)]
        [InlineData(-33L)]
        [InlineData(-128L)]
        [InlineData(-20000L)]
        [InlineData(-2_000_000_000L)]
        [InlineData(-9_000_000_000L)]
        public void Integers_RoundTripAcrossAllWidths(long expected)
        {
            byte[] encoded = MiniMsgPack.Encode(expected);
            object decoded = MiniMsgPack.Decode(encoded);
            Assert.Equal(expected, Convert.ToInt64(decoded));
        }

        [Theory]
        [InlineData("")]
        [InlineData("visual")]
        [InlineData("physics")]
        [InlineData("A longer UTF-8 string exceeding 31 bytes for str8 encoding test!")]
        public void Strings_RoundTrip(string expected)
        {
            byte[] encoded = MiniMsgPack.Encode(expected);
            object decoded = MiniMsgPack.Decode(encoded);
            Assert.Equal(expected, decoded);
        }

        [Fact]
        public void ConcatenatedFixArrays_DecodeAllExtractsEveryFrame()
        {
            byte[] frame1 = MiniMsgPack.Encode(new object[] { 1, 100000L, 1, 2.5 });
            byte[] frame2 = MiniMsgPack.Encode(new object[] { 2, 120000L, 4, "physics" });
            byte[] frame3 = MiniMsgPack.Encode(new object[] { 3, 140000L, 0, true });

            using (var ms = new MemoryStream())
            {
                ms.Write(frame1, 0, frame1.Length);
                ms.Write(frame2, 0, frame2.Length);
                ms.Write(frame3, 0, frame3.Length);
                byte[] combined = ms.ToArray();

                var all = MiniMsgPack.DecodeAll(combined, 0, combined.Length);
                Assert.Equal(3, all.Count);

                var a1 = Assert.IsType<object[]>(all[0]);
                Assert.Equal(2.5, (double)a1[3], 6);

                var a2 = Assert.IsType<object[]>(all[1]);
                Assert.Equal("physics", a2[3]);

                var a3 = Assert.IsType<object[]>(all[2]);
                Assert.Equal(true, a3[3]);
            }
        }
    }
}
