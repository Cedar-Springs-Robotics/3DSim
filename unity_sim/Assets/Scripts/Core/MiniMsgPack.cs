using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace FrcSim.Core
{
    /// <summary>
    /// Pure-C# zero-dependency MessagePack encoder & decoder tailored for WPILib NT4 v4.1 binary frames.
    /// Works identically across macOS (Apple Silicon), Windows, Linux, Unity 2022.3 LTS (.NET Standard 2.1), and .NET 8+.
    /// Supports: nil, bool, float32, float64, positive/negative fixint, uint8/16/32/64, int8/16/32/64,
    /// fixstr/str8/16/32, bin8/16/32, fixarray/array16/32, fixmap/map16/32.
    /// </summary>
    public static class MiniMsgPack
    {
        public static byte[] Encode(object value)
        {
            using (var ms = new MemoryStream(64))
            {
                WriteValue(ms, value);
                return ms.ToArray();
            }
        }

        public static void WriteValue(Stream stream, object value)
        {
            if (value == null)
            {
                stream.WriteByte(0xc0);
                return;
            }

            switch (value)
            {
                case bool b:
                    stream.WriteByte(b ? (byte)0xc3 : (byte)0xc2);
                    return;
                case byte u8:
                    WriteUInt64(stream, u8);
                    return;
                case sbyte i8:
                    WriteInt64(stream, i8);
                    return;
                case short i16:
                    WriteInt64(stream, i16);
                    return;
                case ushort u16:
                    WriteUInt64(stream, u16);
                    return;
                case int i32:
                    WriteInt64(stream, i32);
                    return;
                case uint u32:
                    WriteUInt64(stream, u32);
                    return;
                case long i64:
                    WriteInt64(stream, i64);
                    return;
                case ulong u64:
                    WriteUInt64(stream, u64);
                    return;
                case float f32:
                    WriteFloat32(stream, f32);
                    return;
                case double f64:
                    WriteFloat64(stream, f64);
                    return;
                case string s:
                    WriteString(stream, s);
                    return;
                case byte[] bin:
                    WriteBinary(stream, bin);
                    return;
                case object[] arr:
                    WriteArrayHeader(stream, arr.Length);
                    for (int i = 0; i < arr.Length; i++)
                    {
                        WriteValue(stream, arr[i]);
                    }
                    return;
                case IList<object> list:
                    WriteArrayHeader(stream, list.Count);
                    for (int i = 0; i < list.Count; i++)
                    {
                        WriteValue(stream, list[i]);
                    }
                    return;
                case IDictionary<string, object> map:
                    WriteMapHeader(stream, map.Count);
                    foreach (var kv in map)
                    {
                        WriteString(stream, kv.Key);
                        WriteValue(stream, kv.Value);
                    }
                    return;
                default:
                    throw new NotSupportedException($"Unsupported MessagePack value type: {value.GetType().FullName}");
            }
        }

        public static void WriteArrayHeader(Stream stream, int length)
        {
            if (length < 0) throw new ArgumentOutOfRangeException(nameof(length));
            if (length <= 15)
            {
                stream.WriteByte((byte)(0x90 | length));
            }
            else if (length <= ushort.MaxValue)
            {
                stream.WriteByte(0xdc);
                WriteBigEndianUInt16(stream, (ushort)length);
            }
            else
            {
                stream.WriteByte(0xdd);
                WriteBigEndianUInt32(stream, (uint)length);
            }
        }

        public static void WriteMapHeader(Stream stream, int count)
        {
            if (count < 0) throw new ArgumentOutOfRangeException(nameof(count));
            if (count <= 15)
            {
                stream.WriteByte((byte)(0x80 | count));
            }
            else if (count <= ushort.MaxValue)
            {
                stream.WriteByte(0xde);
                WriteBigEndianUInt16(stream, (ushort)count);
            }
            else
            {
                stream.WriteByte(0xdf);
                WriteBigEndianUInt32(stream, (uint)count);
            }
        }

        public static void WriteInt64(Stream stream, long value)
        {
            if (value >= 0)
            {
                WriteUInt64(stream, (ulong)value);
                return;
            }

            if (value >= -32)
            {
                // negative fixint: 0xe0..0xff
                stream.WriteByte((byte)(sbyte)value);
            }
            else if (value >= sbyte.MinValue)
            {
                stream.WriteByte(0xd0);
                stream.WriteByte((byte)(sbyte)value);
            }
            else if (value >= short.MinValue)
            {
                stream.WriteByte(0xd1);
                WriteBigEndianUInt16(stream, (ushort)(short)value);
            }
            else if (value >= int.MinValue)
            {
                stream.WriteByte(0xd2);
                WriteBigEndianUInt32(stream, (uint)(int)value);
            }
            else
            {
                stream.WriteByte(0xd3);
                WriteBigEndianUInt64(stream, (ulong)value);
            }
        }

        public static void WriteUInt64(Stream stream, ulong value)
        {
            if (value <= 0x7f)
            {
                stream.WriteByte((byte)value);
            }
            else if (value <= byte.MaxValue)
            {
                stream.WriteByte(0xcc);
                stream.WriteByte((byte)value);
            }
            else if (value <= ushort.MaxValue)
            {
                stream.WriteByte(0xcd);
                WriteBigEndianUInt16(stream, (ushort)value);
            }
            else if (value <= uint.MaxValue)
            {
                stream.WriteByte(0xce);
                WriteBigEndianUInt32(stream, (uint)value);
            }
            else
            {
                stream.WriteByte(0xcf);
                WriteBigEndianUInt64(stream, value);
            }
        }

        public static void WriteFloat32(Stream stream, float value)
        {
            stream.WriteByte(0xca);
            byte[] bytes = BitConverter.GetBytes(value);
            if (BitConverter.IsLittleEndian) Array.Reverse(bytes);
            stream.Write(bytes, 0, 4);
        }

        public static void WriteFloat64(Stream stream, double value)
        {
            stream.WriteByte(0xcb);
            long bits = BitConverter.DoubleToInt64Bits(value);
            WriteBigEndianUInt64(stream, (ulong)bits);
        }

        public static void WriteString(Stream stream, string value)
        {
            byte[] utf8 = Encoding.UTF8.GetBytes(value ?? string.Empty);
            int len = utf8.Length;
            if (len <= 31)
            {
                stream.WriteByte((byte)(0xa0 | len));
            }
            else if (len <= byte.MaxValue)
            {
                stream.WriteByte(0xd9);
                stream.WriteByte((byte)len);
            }
            else if (len <= ushort.MaxValue)
            {
                stream.WriteByte(0xda);
                WriteBigEndianUInt16(stream, (ushort)len);
            }
            else
            {
                stream.WriteByte(0xdb);
                WriteBigEndianUInt32(stream, (uint)len);
            }
            if (len > 0) stream.Write(utf8, 0, len);
        }

        public static void WriteBinary(Stream stream, byte[] bytes)
        {
            int len = bytes?.Length ?? 0;
            if (len <= byte.MaxValue)
            {
                stream.WriteByte(0xc4);
                stream.WriteByte((byte)len);
            }
            else if (len <= ushort.MaxValue)
            {
                stream.WriteByte(0xc5);
                WriteBigEndianUInt16(stream, (ushort)len);
            }
            else
            {
                stream.WriteByte(0xc6);
                WriteBigEndianUInt32(stream, (uint)len);
            }
            if (len > 0) stream.Write(bytes, 0, len);
        }

        public static object Decode(byte[] buffer)
        {
            if (buffer == null) throw new ArgumentNullException(nameof(buffer));
            int offset = 0;
            return ReadValue(buffer, ref offset, buffer.Length);
        }

        public static object Decode(byte[] buffer, int offset, int count)
        {
            if (buffer == null) throw new ArgumentNullException(nameof(buffer));
            int pos = offset;
            return ReadValue(buffer, ref pos, offset + count);
        }

        /// <summary>
        /// Decodes one or more concatenated MessagePack values from a buffer slice (common in NT4 batch frames).
        /// </summary>
        public static List<object> DecodeAll(byte[] buffer, int offset, int count)
        {
            if (buffer == null) throw new ArgumentNullException(nameof(buffer));
            var results = new List<object>();
            int pos = offset;
            int end = offset + count;
            while (pos < end)
            {
                results.Add(ReadValue(buffer, ref pos, end));
            }
            return results;
        }

        private static object ReadValue(byte[] buf, ref int pos, int end)
        {
            EnsureAvailable(pos, 1, end);
            byte tag = buf[pos++];

            // positive fixint: 0x00..0x7f
            if (tag <= 0x7f)
            {
                return (long)tag;
            }

            // fixmap: 0x80..0x8f
            if (tag >= 0x80 && tag <= 0x8f)
            {
                return ReadMap(buf, ref pos, end, tag & 0x0f);
            }

            // fixarray: 0x90..0x9f
            if (tag >= 0x90 && tag <= 0x9f)
            {
                return ReadArray(buf, ref pos, end, tag & 0x0f);
            }

            // fixstr: 0xa0..0xbf
            if (tag >= 0xa0 && tag <= 0xbf)
            {
                return ReadString(buf, ref pos, end, tag & 0x1f);
            }

            // negative fixint: 0xe0..0xff
            if (tag >= 0xe0)
            {
                return (long)(sbyte)tag;
            }

            switch (tag)
            {
                case 0xc0: return null;
                case 0xc2: return false;
                case 0xc3: return true;
                case 0xc4: return ReadBinary(buf, ref pos, end, ReadByte(buf, ref pos, end));
                case 0xc5: return ReadBinary(buf, ref pos, end, ReadBigEndianUInt16(buf, ref pos, end));
                case 0xc6: return ReadBinary(buf, ref pos, end, checked((int)ReadBigEndianUInt32(buf, ref pos, end)));
                case 0xca: return ReadFloat32(buf, ref pos, end);
                case 0xcb: return ReadFloat64(buf, ref pos, end);
                case 0xcc: return (long)ReadByte(buf, ref pos, end);
                case 0xcd: return (long)ReadBigEndianUInt16(buf, ref pos, end);
                case 0xce: return (long)ReadBigEndianUInt32(buf, ref pos, end);
                case 0xcf:
                {
                    ulong v = ReadBigEndianUInt64(buf, ref pos, end);
                    return v <= long.MaxValue ? (object)(long)v : (object)v;
                }
                case 0xd0: return (long)(sbyte)ReadByte(buf, ref pos, end);
                case 0xd1: return (long)(short)ReadBigEndianUInt16(buf, ref pos, end);
                case 0xd2: return (long)(int)ReadBigEndianUInt32(buf, ref pos, end);
                case 0xd3: return (long)ReadBigEndianUInt64(buf, ref pos, end);
                case 0xd9: return ReadString(buf, ref pos, end, ReadByte(buf, ref pos, end));
                case 0xda: return ReadString(buf, ref pos, end, ReadBigEndianUInt16(buf, ref pos, end));
                case 0xdb: return ReadString(buf, ref pos, end, checked((int)ReadBigEndianUInt32(buf, ref pos, end)));
                case 0xdc: return ReadArray(buf, ref pos, end, ReadBigEndianUInt16(buf, ref pos, end));
                case 0xdd: return ReadArray(buf, ref pos, end, checked((int)ReadBigEndianUInt32(buf, ref pos, end)));
                case 0xde: return ReadMap(buf, ref pos, end, ReadBigEndianUInt16(buf, ref pos, end));
                case 0xdf: return ReadMap(buf, ref pos, end, checked((int)ReadBigEndianUInt32(buf, ref pos, end)));
                default:
                    throw new InvalidDataException($"Unsupported MessagePack tag: 0x{tag:X2} at offset {pos - 1}.");
            }
        }

        private static object[] ReadArray(byte[] buf, ref int pos, int end, int length)
        {
            var result = new object[length];
            for (int i = 0; i < length; i++)
            {
                result[i] = ReadValue(buf, ref pos, end);
            }
            return result;
        }

        private static Dictionary<string, object> ReadMap(byte[] buf, ref int pos, int end, int count)
        {
            var map = new Dictionary<string, object>(count);
            for (int i = 0; i < count; i++)
            {
                object keyObj = ReadValue(buf, ref pos, end);
                object valObj = ReadValue(buf, ref pos, end);
                string key = keyObj?.ToString() ?? string.Empty;
                map[key] = valObj;
            }
            return map;
        }

        private static string ReadString(byte[] buf, ref int pos, int end, int byteLength)
        {
            EnsureAvailable(pos, byteLength, end);
            string s = Encoding.UTF8.GetString(buf, pos, byteLength);
            pos += byteLength;
            return s;
        }

        private static byte[] ReadBinary(byte[] buf, ref int pos, int end, int byteLength)
        {
            EnsureAvailable(pos, byteLength, end);
            var bytes = new byte[byteLength];
            Buffer.BlockCopy(buf, pos, bytes, 0, byteLength);
            pos += byteLength;
            return bytes;
        }

        private static byte ReadByte(byte[] buf, ref int pos, int end)
        {
            EnsureAvailable(pos, 1, end);
            return buf[pos++];
        }

        private static ushort ReadBigEndianUInt16(byte[] buf, ref int pos, int end)
        {
            EnsureAvailable(pos, 2, end);
            ushort val = (ushort)((buf[pos] << 8) | buf[pos + 1]);
            pos += 2;
            return val;
        }

        private static uint ReadBigEndianUInt32(byte[] buf, ref int pos, int end)
        {
            EnsureAvailable(pos, 4, end);
            uint val = ((uint)buf[pos] << 24)
                     | ((uint)buf[pos + 1] << 16)
                     | ((uint)buf[pos + 2] << 8)
                     | buf[pos + 3];
            pos += 4;
            return val;
        }

        private static ulong ReadBigEndianUInt64(byte[] buf, ref int pos, int end)
        {
            EnsureAvailable(pos, 8, end);
            ulong val = ((ulong)buf[pos] << 56)
                      | ((ulong)buf[pos + 1] << 48)
                      | ((ulong)buf[pos + 2] << 40)
                      | ((ulong)buf[pos + 3] << 32)
                      | ((ulong)buf[pos + 4] << 24)
                      | ((ulong)buf[pos + 5] << 16)
                      | ((ulong)buf[pos + 6] << 8)
                      | buf[pos + 7];
            pos += 8;
            return val;
        }

        private static float ReadFloat32(byte[] buf, ref int pos, int end)
        {
            EnsureAvailable(pos, 4, end);
            byte[] tmp = new byte[4];
            Buffer.BlockCopy(buf, pos, tmp, 0, 4);
            pos += 4;
            if (BitConverter.IsLittleEndian) Array.Reverse(tmp);
            return BitConverter.ToSingle(tmp, 0);
        }

        private static double ReadFloat64(byte[] buf, ref int pos, int end)
        {
            ulong bits = ReadBigEndianUInt64(buf, ref pos, end);
            return BitConverter.Int64BitsToDouble((long)bits);
        }

        private static void WriteBigEndianUInt16(Stream stream, ushort value)
        {
            stream.WriteByte((byte)(value >> 8));
            stream.WriteByte((byte)(value & 0xff));
        }

        private static void WriteBigEndianUInt32(Stream stream, uint value)
        {
            stream.WriteByte((byte)(value >> 24));
            stream.WriteByte((byte)((value >> 16) & 0xff));
            stream.WriteByte((byte)((value >> 8) & 0xff));
            stream.WriteByte((byte)(value & 0xff));
        }

        private static void WriteBigEndianUInt64(Stream stream, ulong value)
        {
            stream.WriteByte((byte)(value >> 56));
            stream.WriteByte((byte)((value >> 48) & 0xff));
            stream.WriteByte((byte)((value >> 40) & 0xff));
            stream.WriteByte((byte)((value >> 32) & 0xff));
            stream.WriteByte((byte)((value >> 24) & 0xff));
            stream.WriteByte((byte)((value >> 16) & 0xff));
            stream.WriteByte((byte)((value >> 8) & 0xff));
            stream.WriteByte((byte)(value & 0xff));
        }

        private static void EnsureAvailable(int pos, int needed, int end)
        {
            if (needed < 0 || pos + needed > end)
            {
                throw new InvalidDataException($"Unexpected end of MessagePack stream (pos={pos}, needed={needed}, end={end}).");
            }
        }
    }
}
