#!/usr/bin/env bash
set -euo pipefail

# FRC MAXSwerve Simulator — One-Command Launcher (macOS & Linux)
# Starts headless WPILib NT4 server (wpi_robot) + 3D browser simulator (web_sim).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Include Homebrew / standard tool paths if installed
for p in /opt/homebrew/bin /opt/homebrew/sbin /usr/local/bin; do
  if [ -d "$p" ] && [[ ":$PATH:" != *":$p:"* ]]; then
    export PATH="$p:$PATH"
  fi
done

# Configuration (env-overridable; zero hardcoded LAN IPs)
NT4_PORT="${NT4_PORT:-5810}"
NT3_PORT="${NT3_PORT:-1735}"
NT_BIND_ADDRESS="${NT_BIND_ADDRESS:-127.0.0.1}"
WEB_HOST="${WEB_HOST:-127.0.0.1}"
WEB_PORT="${WEB_PORT:-5173}"
WEB_MODE="${WEB_MODE:-dev}" # "dev" or "preview"
VITE_NT4_URL="${VITE_NT4_URL:-ws://127.0.0.1:${NT4_PORT}/nt/frc-web-sim}"
STARTUP_TIMEOUT="${STARTUP_TIMEOUT:-90}"

detect_java17() {
  # 1. Existing JAVA_HOME if valid
  if [ -n "${JAVA_HOME:-}" ] && [ -x "${JAVA_HOME}/bin/java" ]; then
    local ver
    ver="$("${JAVA_HOME}/bin/java" -version 2>&1 | head -n 1)"
    if echo "$ver" | grep -qE '"(17|18|19|2[0-9])\.'; then
      export PATH="${JAVA_HOME}/bin:$PATH"
      return 0
    fi
  fi

  # 2. Homebrew OpenJDK 17 (Apple Silicon & Intel macOS)
  for candidate in \
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/opt/homebrew/opt/openjdk@17" \
    "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/usr/local/opt/openjdk@17"
  do
    if [ -x "${candidate}/bin/java" ]; then
      export JAVA_HOME="$candidate"
      export PATH="${JAVA_HOME}/bin:$PATH"
      return 0
    fi
  done

  # 3. macOS java_home helper
  if [ -x /usr/libexec/java_home ]; then
    local jh
    if jh="$(/usr/libexec/java_home -v 17+ 2>/dev/null || /usr/libexec/java_home -v 17 2>/dev/null)"; then
      if [ -x "${jh}/bin/java" ]; then
        export JAVA_HOME="$jh"
        export PATH="${JAVA_HOME}/bin:$PATH"
        return 0
      fi
    fi
  fi

  # 4. Linux JVM directories or PATH java
  for candidate in /usr/lib/jvm/java-17-openjdk* /usr/lib/jvm/temurin-17*; do
    if [ -x "${candidate}/bin/java" ]; then
      export JAVA_HOME="$candidate"
      export PATH="${JAVA_HOME}/bin:$PATH"
      return 0
    fi
  done

  if command -v java >/dev/null 2>&1; then
    local ver
    ver="$(java -version 2>&1 | head -n 1)"
    if echo "$ver" | grep -qE '"(17|18|19|2[0-9])\.'; then
      return 0
    fi
  fi

  echo "ERROR: JDK 17+ not found. Install OpenJDK 17 (e.g. 'brew install openjdk@17') or set JAVA_HOME." >&2
  exit 1
}

detect_node() {
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "ERROR: Node.js / npm not found. Install Node.js 20+ (e.g. 'brew install node')." >&2
    exit 1
  fi
}

check_port_open() {
  local host="$1"
  local port="$2"
  node -e "
    const net = require('net');
    const s = net.createConnection({ host: '${host}', port: ${port}, timeout: 400 });
    s.on('connect', () => { s.destroy(); process.exit(0); });
    s.on('error', () => process.exit(1));
    s.on('timeout', () => { s.destroy(); process.exit(1); });
  " >/dev/null 2>&1
}

wait_for_service() {
  local name="$1"
  local host="$2"
  local port="$3"
  local pid="$4"
  local logfile="$5"
  local deadline=$((SECONDS + STARTUP_TIMEOUT))

  while [ $SECONDS -lt $deadline ]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo ""
      echo "ERROR: ${name} exited unexpectedly while starting. Last log lines:" >&2
      tail -n 40 "$logfile" >&2 || true
      exit 1
    fi
    if check_port_open "$host" "$port"; then
      return 0
    fi
    sleep 0.5
  done

  echo ""
  echo "ERROR: Timed out waiting for ${name} on ${host}:${port}. Last log lines:" >&2
  tail -n 40 "$logfile" >&2 || true
  exit 1
}

detect_java17
detect_node

LOG_DIR="${REPO_ROOT}/.sim-pids"
mkdir -p "$LOG_DIR"
WPI_LOG="${LOG_DIR}/wpi-robot.log"
WEB_LOG="${LOG_DIR}/web-sim.log"
: > "$WPI_LOG"
: > "$WEB_LOG"

WPI_PID=""
WEB_PID=""

kill_tree() {
  local pid="$1"
  [ -z "$pid" ] && return 0
  # Terminate child processes first, then the process itself
  local children
  children="$(pgrep -P "$pid" 2>/dev/null || true)"
  for c in $children; do
    kill_tree "$c"
  done
  kill "$pid" 2>/dev/null || true
}

cleanup() {
  local exit_code=$?
  trap - INT TERM EXIT
  echo ""
  echo "Stopping FRC MAXSwerve Simulator..."
  kill_tree "$WEB_PID"
  kill_tree "$WPI_PID"
  wait "$WEB_PID" 2>/dev/null || true
  wait "$WPI_PID" 2>/dev/null || true
  echo "Stopped cleanly."
  exit "$exit_code"
}
trap cleanup INT TERM EXIT

# Ensure web_sim dependencies are installed
if [ ! -d "${REPO_ROOT}/web_sim/node_modules" ]; then
  echo "[web_sim] Installing npm dependencies..."
  (cd "${REPO_ROOT}/web_sim" && npm install)
fi

# Determine headless Gradle task for wpi_robot
WPI_TASK="simulateJava"
if [ -f "${REPO_ROOT}/wpi_robot/build.gradle" ] && grep -qE "tasks\.register\(['\"]runSim['\"]|task\s+runSim" "${REPO_ROOT}/wpi_robot/build.gradle"; then
  WPI_TASK="runSim"
fi

echo "Starting WPILib robot simulation (wpi_robot :${WPI_TASK}) on NT4 port ${NT4_PORT}..."
(
  cd "${REPO_ROOT}/wpi_robot"
  NT_BIND_ADDRESS="$NT_BIND_ADDRESS" \
  NT4_PORT="$NT4_PORT" \
  NT3_PORT="$NT3_PORT" \
  SIM_AUTO_ENABLE="true" \
  SIM_HEADLESS="true" \
  exec ./gradlew --no-daemon "$WPI_TASK"
) >"$WPI_LOG" 2>&1 &
WPI_PID=$!

echo "Starting 3D browser visualizer (web_sim, mode=${WEB_MODE}) on http://${WEB_HOST}:${WEB_PORT}..."
(
  cd "${REPO_ROOT}/web_sim"
  export VITE_NT4_URL="$VITE_NT4_URL"
  if [ "$WEB_MODE" = "preview" ]; then
    npm run build && exec npx vite preview --host "$WEB_HOST" --port "$WEB_PORT" --strictPort
  else
    exec npx vite --host "$WEB_HOST" --port "$WEB_PORT" --strictPort
  fi
) >"$WEB_LOG" 2>&1 &
WEB_PID=$!

echo -n "Waiting for NT4 server (127.0.0.1:${NT4_PORT})..."
wait_for_service "wpi_robot" "127.0.0.1" "$NT4_PORT" "$WPI_PID" "$WPI_LOG"
echo " ready."

echo -n "Waiting for web_sim (${WEB_HOST}:${WEB_PORT})..."
wait_for_service "web_sim" "$WEB_HOST" "$WEB_PORT" "$WEB_PID" "$WEB_LOG"
echo " ready."

cat <<EOF

========================================================================
  FRC MAXSwerve Simulator is LIVE
========================================================================
  Web Visualizer : http://${WEB_HOST}:${WEB_PORT}
  NT4 WebSocket  : ${VITE_NT4_URL}
  NT3 TCP Server : 127.0.0.1:${NT3_PORT}
  Sample CAD GLB : docs/assets/sample-maxswerve-cad.glb
  Logs           : .sim-pids/wpi-robot.log & .sim-pids/web-sim.log
------------------------------------------------------------------------
  Controls:
    W/A/S/D or Arrows : Drive & strafe
    Q / E             : Rotate CCW / CW
    1 - 3             : Red Alliance Station POVs (Left / Center / Right)
    4 - 6             : Blue Alliance Station POVs (Left / Center / Right)
    R                 : Robot-Mounted First-Person POV
    0                 : Overhead / Free Orbit Camera
    P                 : Toggle Visual-Only vs Physics-Interaction Mode
    F                 : Toggle Field-Relative vs Robot-Relative
    Backspace         : Reset Robot Pose & Field Game Pieces
    Drag & Drop .glb  : Load custom Fusion 360 / Onshape robot CAD
========================================================================
  Press Ctrl+C to stop both services cleanly.

EOF

# Keep running until either child exits or user sends Ctrl+C
while kill -0 "$WPI_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 1
done

echo "One of the simulator processes exited unexpectedly. Check logs in ${LOG_DIR}/." >&2
exit 1
