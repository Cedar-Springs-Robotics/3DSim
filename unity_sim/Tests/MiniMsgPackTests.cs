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

        [Theory]
        [InlineData(new byte[] { })]
        [InlineData(new byte[] { 0xca, 0x3f, 0x80 })] // truncated float32
        [InlineData(new byte[] { 0xcb, 0x3f, 0xf0, 0x00 })] // truncated float64
        [InlineData(new byte[] { 0xcc })] // truncated uint8
        [InlineData(new byte[] { 0xcd, 0x01 })] // truncated uint16
        [InlineData(new byte[] { 0xce, 0x01, 0x02 })] // truncated uint32
        [InlineData(new byte[] { 0xcf, 0x01, 0x02, 0x03, 0x04 })] // truncated uint64
        [InlineData(new byte[] { 0xa5, (byte)'a', (byte)'b' })] // truncated fixstr
        [InlineData(new byte[] { 0xc4, 0x05, 0x01, 0x02 })] // truncated bin8
        [InlineData(new byte[] { 0x93, 0x01, 0x02 })] // truncated fixarray
        [InlineData(new byte[] { 0x82, 0xa1, (byte)'k', 0x01 })] // truncated fixmap
        public void Adversarial_TruncatedPayloads_ThrowInvalidDataException(byte[] payload)
        {
            Assert.Throws<InvalidDataException>(() => MiniMsgPack.Decode(payload));
        }

        [Theory]
        [InlineData(new byte[] { 0xdd, 0x7f, 0xff, 0xff, 0xff })] // array32 int.MaxValue OOM DoS
        [InlineData(new byte[] { 0xdd, 0xff, 0xff, 0xff, 0xff })] // array32 uint.MaxValue OOM DoS
        [InlineData(new byte[] { 0xdf, 0x7f, 0xff, 0xff, 0xff })] // map32 int.MaxValue OOM DoS
        [InlineData(new byte[] { 0xdf, 0xff, 0xff, 0xff, 0xff })] // map32 uint.MaxValue OOM DoS
        [InlineData(new byte[] { 0xc6, 0x7f, 0xff, 0xff, 0xff })] // bin32 int.MaxValue OOM DoS
        [InlineData(new byte[] { 0xdb, 0x7f, 0xff, 0xff, 0xff })] // str32 int.MaxValue OOM DoS
        public void Adversarial_OomLengthHeaders_ThrowInvalidDataWithoutAllocating(byte[] malicious)
        {
            Assert.Throws<InvalidDataException>(() => MiniMsgPack.Decode(malicious));
        }

        [Fact]
        public void Adversarial_SliceOffsetCountOverflow_ThrowsArgumentOutOfRangeException()
        {
            byte[] buf = new byte[] { 0x01, 0x02, 0x03, 0x04 };
            Assert.Throws<ArgumentOutOfRangeException>(() => MiniMsgPack.Decode(buf, -1, 1));
            Assert.Throws<ArgumentOutOfRangeException>(() => MiniMsgPack.Decode(buf, 2, -1));
            Assert.Throws<ArgumentOutOfRangeException>(() => MiniMsgPack.Decode(buf, 2, int.MaxValue));
            Assert.Throws<ArgumentOutOfRangeException>(() => MiniMsgPack.DecodeAll(buf, 2, int.MaxValue));
            Assert.Throws<ArgumentOutOfRangeException>(() => MiniMsgPack.DecodeAll(buf, 5, 0));
        }

        [Fact]
        public void Adversarial_DeepRecursion_ExceedingMaxDepth_ThrowsInvalidDataException()
        {
            // 70 nested 1-element fixarrays (0x91) ending in 0x01 exceeds MaxRecursionDepth (64)
            int depth = MiniMsgPack.MaxRecursionDepth + 6;
            byte[] nested = new byte[depth + 1];
            for (int i = 0; i < depth; i++) nested[i] = 0x91;
            nested[depth] = 0x01;

            Assert.Throws<InvalidDataException>(() => MiniMsgPack.Decode(nested));
        }

        [Fact]
        public void NonFiniteFloatsAndDoubles_RoundTripBitExact()
        {
            float fNan = (float)MiniMsgPack.Decode(MiniMsgPack.Encode(float.NaN));
            float fPosInf = (float)MiniMsgPack.Decode(MiniMsgPack.Encode(float.PositiveInfinity));
            float fNegInf = (float)MiniMsgPack.Decode(MiniMsgPack.Encode(float.NegativeInfinity));
            Assert.True(float.IsNaN(fNan));
            Assert.True(float.IsPositiveInfinity(fPosInf));
            Assert.True(float.IsNegativeInfinity(fNegInf));

            double dNan = (double)MiniMsgPack.Decode(MiniMsgPack.Encode(double.NaN));
            double dPosInf = (double)MiniMsgPack.Decode(MiniMsgPack.Encode(double.PositiveInfinity));
            double dNegInf = (double)MiniMsgPack.Decode(MiniMsgPack.Encode(double.NegativeInfinity));
            Assert.True(double.IsNaN(dNan));
            Assert.True(double.IsPositiveInfinity(dPosInf));
            Assert.True(double.IsNegativeInfinity(dNegInf));
        }
    }
}
