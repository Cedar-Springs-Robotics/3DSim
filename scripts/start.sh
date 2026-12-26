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
NT_PERSIST_FILE="${NT_PERSIST_FILE:-/tmp/networktables.json}"
SIM_AUTO_ENABLE="${SIM_AUTO_ENABLE:-true}"
SIM_HEADLESS="${SIM_HEADLESS:-true}"
WEB_HOST="${WEB_HOST:-127.0.0.1}"
WEB_PORT="${WEB_PORT:-5173}"
WEB_MODE="${WEB_MODE:-dev}" # "dev" or "preview"
VITE_NT4_URL="${VITE_NT4_URL:-ws://127.0.0.1:${NT4_PORT}/nt/frc-web-sim}"
VITE_DEFAULT_SESSION_MODE="${VITE_DEFAULT_SESSION_MODE:-nt4}"
STARTUP_TIMEOUT="${STARTUP_TIMEOUT:-90}"

validate_port() {
  local name="$1"
  local val="$2"
  if ! [[ "$val" =~ ^[0-9]+$ ]] || [ "$val" -lt 1 ] || [ "$val" -gt 65535 ]; then
    echo "ERROR: ${name} must be an integer between 1 and 65535 (got '${val}')." >&2
    exit 1
  fi
}

validate_positive_int() {
  local name="$1"
  local val="$2"
  if ! [[ "$val" =~ ^[0-9]+$ ]] || [ "$val" -lt 1 ]; then
    echo "ERROR: ${name} must be a positive integer (got '${val}')." >&2
    exit 1
  fi
}

probe_host_for() {
  local host="$1"
  case "$host" in
    ""|"0.0.0.0"|"::"|"[::]"|"*")
      echo "127.0.0.1"
      ;;
    *)
      echo "$host"
      ;;
  esac
}

detect_java17() {
  # 1. Existing JAVA_HOME if valid
  if [ -n "${JAVA_HOME:-}" ] && [ -x "${JAVA_HOME}/bin/java" ]; then
    local ver major
    ver="$("${JAVA_HOME}/bin/java" -version 2>&1 | head -n 1)"
    major="$(printf '%s\n' "$ver" | sed -nE 's/.*version "([0-9]+).*/\1/p')"
    if [ -n "$major" ] && [ "$major" -ge 17 ]; then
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
    local ver major
    ver="$(java -version 2>&1 | head -n 1)"
    major="$(printf '%s\n' "$ver" | sed -nE 's/.*version "([0-9]+).*/\1/p')"
    if [ -n "$major" ] && [ "$major" -ge 17 ]; then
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
  node -e '
    const net = require("net");
    const host = process.argv[1];
    const port = Number(process.argv[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) process.exit(2);
    const s = net.createConnection({ host, port, timeout: 400 });
    s.on("connect", () => { s.destroy(); process.exit(0); });
    s.on("error", () => process.exit(1));
    s.on("timeout", () => { s.destroy(); process.exit(1); });
  ' "$host" "$port" >/dev/null 2>&1
}

ensure_port_free() {
  local var_name="$1"
  local host="$2"
  local port="$3"
  local probe_host
  probe_host="$(probe_host_for "$host")"
  if check_port_open "$probe_host" "$port"; then
    echo "ERROR: ${var_name}=${port} is already in use on ${probe_host}. Stop the conflicting process or override ${var_name}=<port>." >&2
    exit 1
  fi
}

wait_for_service() {
  local name="$1"
  local host="$2"
  local port="$3"
  local pid="$4"
  local logfile="$5"
  local probe_host
  probe_host="$(probe_host_for "$host")"
  local deadline=$((SECONDS + STARTUP_TIMEOUT))

  while [ "$SECONDS" -lt "$deadline" ]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo ""
      echo "ERROR: ${name} exited unexpectedly while starting. Last log lines:" >&2
      tail -n 40 "$logfile" >&2 || true
      exit 1
    fi
    if check_port_open "$probe_host" "$port"; then
      return 0
    fi
    sleep 0.5
  done

  echo ""
  echo "ERROR: Timed out waiting for ${name} on ${probe_host}:${port}. Last log lines:" >&2
  tail -n 40 "$logfile" >&2 || true
  exit 1
}

validate_port "NT4_PORT" "$NT4_PORT"
validate_port "NT3_PORT" "$NT3_PORT"
validate_port "WEB_PORT" "$WEB_PORT"
validate_positive_int "STARTUP_TIMEOUT" "$STARTUP_TIMEOUT"

if [ "$WEB_MODE" != "dev" ] && [ "$WEB_MODE" != "preview" ]; then
  echo "ERROR: WEB_MODE must be 'dev' or 'preview' (got '${WEB_MODE}')." >&2
  exit 1
fi

if [ "$NT4_PORT" = "$NT3_PORT" ] || [ "$NT4_PORT" = "$WEB_PORT" ] || [ "$NT3_PORT" = "$WEB_PORT" ]; then
  echo "ERROR: NT4_PORT (${NT4_PORT}), NT3_PORT (${NT3_PORT}), and WEB_PORT (${WEB_PORT}) must be distinct." >&2
  exit 1
fi

detect_java17
detect_node

# Fail fast if any required port is already listening
ensure_port_free "NT4_PORT" "$NT_BIND_ADDRESS" "$NT4_PORT"
ensure_port_free "NT3_PORT" "$NT_BIND_ADDRESS" "$NT3_PORT"
ensure_port_free "WEB_PORT" "$WEB_HOST" "$WEB_PORT"

LOG_DIR="${REPO_ROOT}/.sim-pids"
mkdir -p "$LOG_DIR"
WPI_LOG="${LOG_DIR}/wpi-robot.log"
WEB_LOG="${LOG_DIR}/web-sim.log"
: > "$WPI_LOG"
: > "$WEB_LOG"

WPI_PID=""
WEB_PID=""

list_child_pids() {
  local pid="$1"
  if command -v pgrep >/dev/null 2>&1; then
    pgrep -P "$pid" 2>/dev/null || true
  else
    ps -eo pid=,ppid= 2>/dev/null | awk -v p="$pid" '$2 == p { print $1 }' || true
  fi
}

collect_tree_pids() {
  local pid="$1"
  [ -z "$pid" ] && return 0
  local c
  for c in $(list_child_pids "$pid"); do
    collect_tree_pids "$c"
  done
  echo "$pid"
}

kill_tree() {
  local root_pid="$1"
  [ -z "$root_pid" ] && return 0
  local pids=()
  local p
  while IFS= read -r p; do
    [ -n "$p" ] && pids+=("$p")
  done < <(collect_tree_pids "$root_pid")
  [ "${#pids[@]}" -eq 0 ] && return 0

  for p in "${pids[@]}"; do
    kill -TERM "$p" 2>/dev/null || true
  done

  # Wait up to 3 seconds for graceful termination, then escalate to SIGKILL
  local waited=0
  while [ "$waited" -lt 30 ]; do
    local alive=0
    for p in "${pids[@]}"; do
      if kill -0 "$p" 2>/dev/null; then
        alive=1
        break
      fi
    done
    [ "$alive" -eq 0 ] && return 0
    sleep 0.1
    waited=$((waited + 1))
  done

  for p in "${pids[@]}"; do
    if kill -0 "$p" 2>/dev/null; then
      kill -KILL "$p" 2>/dev/null || true
    fi
  done
}

cleanup() {
  local exit_code=$?
  trap - INT TERM EXIT
  if [ -n "$WEB_PID" ] || [ -n "$WPI_PID" ]; then
    echo ""
    echo "Stopping FRC MAXSwerve Simulator..."
    kill_tree "$WEB_PID"
    kill_tree "$WPI_PID"
    wait "$WEB_PID" 2>/dev/null || true
    wait "$WPI_PID" 2>/dev/null || true
    echo "Stopped cleanly."
  fi
  exit "$exit_code"
}
trap cleanup INT TERM EXIT

# Ensure web_sim dependencies are installed
if [ ! -d "${REPO_ROOT}/web_sim/node_modules" ]; then
  echo "[web_sim] Installing npm dependencies..."
  if [ -f "${REPO_ROOT}/web_sim/package-lock.json" ]; then
    (cd "${REPO_ROOT}/web_sim" && npm ci)
  else
    (cd "${REPO_ROOT}/web_sim" && npm install)
  fi
fi

# Determine headless Gradle task for wpi_robot
WPI_TASK="simulateJava"
if [ -f "${REPO_ROOT}/wpi_robot/build.gradle" ] && grep -qE "tasks\.register\(['\"]runSim['\"]|task\s+runSim" "${REPO_ROOT}/wpi_robot/build.gradle"; then
  WPI_TASK="runSim"
fi

NT_PROBE_HOST="$(probe_host_for "$NT_BIND_ADDRESS")"
WEB_PROBE_HOST="$(probe_host_for "$WEB_HOST")"

echo "Starting WPILib robot simulation (wpi_robot :${WPI_TASK}) on NT4 port ${NT4_PORT}..."
(
  cd "${REPO_ROOT}/wpi_robot"
  NT_BIND_ADDRESS="$NT_BIND_ADDRESS" \
  NT4_PORT="$NT4_PORT" \
  NT3_PORT="$NT3_PORT" \
  NT_PERSIST_FILE="$NT_PERSIST_FILE" \
  SIM_AUTO_ENABLE="$SIM_AUTO_ENABLE" \
  SIM_HEADLESS="$SIM_HEADLESS" \
  exec ./gradlew --no-daemon "$WPI_TASK"
) >"$WPI_LOG" 2>&1 &
WPI_PID=$!

echo "Starting 3D browser visualizer (web_sim, mode=${WEB_MODE}) on http://${WEB_PROBE_HOST}:${WEB_PORT}..."
(
  cd "${REPO_ROOT}/web_sim"
  export VITE_NT4_URL="$VITE_NT4_URL"
  export VITE_DEFAULT_SESSION_MODE="$VITE_DEFAULT_SESSION_MODE"
  if [ "$WEB_MODE" = "preview" ]; then
    npm run build && exec npx vite preview --host "$WEB_HOST" --port "$WEB_PORT" --strictPort
  else
    exec npx vite --host "$WEB_HOST" --port "$WEB_PORT" --strictPort
  fi
) >"$WEB_LOG" 2>&1 &
WEB_PID=$!

echo -n "Waiting for NT4 server (${NT_PROBE_HOST}:${NT4_PORT})..."
wait_for_service "wpi_robot" "$NT_BIND_ADDRESS" "$NT4_PORT" "$WPI_PID" "$WPI_LOG"
echo " ready."

echo -n "Waiting for web_sim (${WEB_PROBE_HOST}:${WEB_PORT})..."
wait_for_service "web_sim" "$WEB_HOST" "$WEB_PORT" "$WEB_PID" "$WEB_LOG"
echo " ready."

cat <<EOF

========================================================================
  FRC MAXSwerve Simulator is LIVE
========================================================================
  Web Visualizer : http://${WEB_PROBE_HOST}:${WEB_PORT}
  NT4 WebSocket  : ${VITE_NT4_URL}
  NT3 TCP Server : ${NT_PROBE_HOST}:${NT3_PORT}
  Sample CAD GLB : docs/assets/sample-maxswerve-cad.glb
  Logs           : .sim-pids/wpi-robot.log & .sim-pids/web-sim.log
------------------------------------------------------------------------
  Controls:
    W/A/S/D or Arrows : Drive & strafe (Arcade/Tank auto-mapped by mode)
    Q / E             : Rotate CCW / CW (Swerve modes)
    Hold Shift        : Precision Mode (35% speed scale)
    1 - 3 / 4 - 6     : Red (1-3) & Blue (4-6) Alliance Station POVs
    R / 0             : Robot-Mounted First-Person POV / Overhead Orbit
    G                 : Cycle Drive Mode (Swerve Field/Robot, Arcade, Tank)
    M                 : Toggle Match & Auton Panel (4 Autons + Scoreboard)
    T                 : Toggle Training Drills Drawer (6 Drills + Ghost PB)
    N                 : Toggle 2D Field Mini-Map Overlay
    Z / X / C / Space : Intake Note / Shoot Speaker / Score Amp / Smart Action
    P                 : Toggle Visual-Only vs Physics-Interaction Mode
    F                 : Toggle Field-Relative vs Robot-Relative
    Enter / Esc       : Restart Active Drill / Exit Drill or Close Panel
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
