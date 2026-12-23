using System;

namespace FrcSim.Core
{
    /// <summary>
    /// Lightweight engine-agnostic 3D vector struct matching Unity's float precision.
    /// Allows core math and NT4 telemetry tests to run cleanly under dotnet test without UnityEngine.
    /// </summary>
    public readonly struct SimVector3 : IEquatable<SimVector3>
    {
        public float X { get; }
        public float Y { get; }
        public float Z { get; }

        public static readonly SimVector3 Zero = new SimVector3(0f, 0f, 0f);
        public static readonly SimVector3 One = new SimVector3(1f, 1f, 1f);
        public static readonly SimVector3 Up = new SimVector3(0f, 1f, 0f);
        public static readonly SimVector3 Forward = new SimVector3(0f, 0f, 1f);
        public static readonly SimVector3 Right = new SimVector3(1f, 0f, 0f);

        public SimVector3(float x, float y, float z)
        {
            X = x;
            Y = y;
            Z = z;
        }

        public float SqrMagnitude => (X * X) + (Y * Y) + (Z * Z);
        public float Magnitude => (float)Math.Sqrt(SqrMagnitude);

        public static SimVector3 operator +(SimVector3 a, SimVector3 b)
            => new SimVector3(a.X + b.X, a.Y + b.Y, a.Z + b.Z);

        public static SimVector3 operator -(SimVector3 a, SimVector3 b)
            => new SimVector3(a.X - b.X, a.Y - b.Y, a.Z - b.Z);

        public static SimVector3 operator -(SimVector3 a)
            => new SimVector3(-a.X, -a.Y, -a.Z);

        public static SimVector3 operator *(SimVector3 a, float scalar)
            => new SimVector3(a.X * scalar, a.Y * scalar, a.Z * scalar);

        public static SimVector3 operator *(float scalar, SimVector3 a)
            => new SimVector3(a.X * scalar, a.Y * scalar, a.Z * scalar);

        public static SimVector3 operator /(SimVector3 a, float scalar)
            => new SimVector3(a.X / scalar, a.Y / scalar, a.Z / scalar);

        public static float Dot(SimVector3 a, SimVector3 b)
            => (a.X * b.X) + (a.Y * b.Y) + (a.Z * b.Z);

        public static float Distance(SimVector3 a, SimVector3 b)
            => (a - b).Magnitude;

        public static SimVector3 Lerp(SimVector3 a, SimVector3 b, float t)
        {
            if (float.IsNaN(t) || t < 0f) t = 0f;
            else if (t > 1f) t = 1f;
            return new SimVector3(
                a.X + ((b.X - a.X) * t),
                a.Y + ((b.Y - a.Y) * t),
                a.Z + ((b.Z - a.Z) * t)
            );
        }

        public bool Equals(SimVector3 other)
            => X.Equals(other.X) && Y.Equals(other.Y) && Z.Equals(other.Z);

        public override bool Equals(object obj)
            => obj is SimVector3 other && Equals(other);

        public override int GetHashCode()
        {
            unchecked
            {
                int hash = X.GetHashCode();
                hash = (hash * 397) ^ Y.GetHashCode();
                hash = (hash * 397) ^ Z.GetHashCode();
                return hash;
            }
        }

        public static bool operator ==(SimVector3 left, SimVector3 right) => left.Equals(right);
        public static bool operator !=(SimVector3 left, SimVector3 right) => !left.Equals(right);

        public override string ToString() => $"({X:F3}, {Y:F3}, {Z:F3})";
    }
}
