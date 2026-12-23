using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace FrcSim.Core
{
    /// <summary>
    /// Single topic publication item used for atomic ordered batch publishing over NT4.
    /// </summary>
    public readonly struct Nt4PublishItem
    {
        public string TopicName { get; }
        public Nt4TypeCode TypeCode { get; }
        public object Value { get; }

        public Nt4PublishItem(string topicName, Nt4TypeCode typeCode, object value)
        {
            if (string.IsNullOrWhiteSpace(topicName))
            {
                throw new ArgumentException("Topic name cannot be empty.", nameof(topicName));
            }

            TopicName = topicName;
            TypeCode = typeCode;
            Value = value;
        }

        public static Nt4PublishItem Double(string topicName, double value)
            => new Nt4PublishItem(topicName, Nt4TypeCode.Double, value);

        public static Nt4PublishItem Bool(string topicName, bool value)
            => new Nt4PublishItem(topicName, Nt4TypeCode.Boolean, value);

        public static Nt4PublishItem String(string topicName, string value)
            => new Nt4PublishItem(topicName, Nt4TypeCode.String, value ?? string.Empty);

        public static Nt4PublishItem Int(string topicName, long value)
            => new Nt4PublishItem(topicName, Nt4TypeCode.Int, value);
    }

    /// <summary>
    /// Abstraction over the NT4 WebSocket client for dependency injection and deterministic testing.
    /// </summary>
    public interface INt4Client : IDisposable
    {
        Uri ServerUri { get; }
        bool IsConnected { get; }
        string LastError { get; }
        long TotalFramesReceived { get; }

        event Action<bool> ConnectionStateChanged;
        event Action<string, Nt4ValueFrame> ValueReceived;

        void Start();
        Task StopAsync();
        double GetUpdatesPerSecond();

        bool TryGetFrame(string topicName, out Nt4ValueFrame frame);
        double GetDouble(string topicName, double defaultValue = 0.0);
        bool GetBool(string topicName, bool defaultValue = false);
        long GetLong(string topicName, long defaultValue = 0);
        string GetString(string topicName, string defaultValue = "");

        Task PublishDoubleAsync(string topicName, double value, CancellationToken ct = default);
        Task PublishBoolAsync(string topicName, bool value, CancellationToken ct = default);
        Task PublishStringAsync(string topicName, string value, CancellationToken ct = default);
        Task PublishValueAsync(string topicName, Nt4TypeCode typeCode, object value, CancellationToken ct = default);
        Task PublishBatchAsync(IReadOnlyList<Nt4PublishItem> items, CancellationToken ct = default);

        void PublishDouble(string topicName, double value);
        void PublishBool(string topicName, bool value);
        void PublishString(string topicName, string value);
        void PublishBatch(params Nt4PublishItem[] items);
    }
}
