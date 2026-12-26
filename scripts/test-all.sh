#!/usr/bin/env bash
set -euo pipefail

# FRC MAXSwerve Simulator — Automated Test & Build Suite Runner
# Runs wpi_robot (Gradle), web_sim (typecheck + Vitest + build), unity_sim (dotnet test),
# and validates all sample .glb CAD assets. Exits non-zero on any failure.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

for p in /opt/homebrew/bin /opt/homebrew/sbin /usr/local/bin; do
  if [ -d "$p" ] && [[ ":$PATH:" != *":$p:"* ]]; then
    export PATH="$p:$PATH"
  fi
done

# Configure Homebrew DOTNET_ROOT if present
if [ -d "/opt/homebrew/opt/dotnet/libexec" ] && [ -z "${DOTNET_ROOT:-}" ]; then
  export DOTNET_ROOT="/opt/homebrew/opt/dotnet/libexec"
fi

# Detect JDK 17+
if [ -z "${JAVA_HOME:-}" ] || [ ! -x "${JAVA_HOME}/bin/java" ]; then
  for candidate in \
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/opt/homebrew/opt/openjdk@17" \
    "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/usr/local/opt/openjdk@17" \
    /usr/lib/jvm/java-17-openjdk* \
    /usr/lib/jvm/temurin-17*
  do
    if [ -x "${candidate}/bin/java" ]; then
      export JAVA_HOME="$candidate"
      export PATH="${JAVA_HOME}/bin:$PATH"
      break
    fi
  done
  if [ -z "${JAVA_HOME:-}" ] && [ -x /usr/libexec/java_home ]; then
    JH="$(/usr/libexec/java_home -v 17+ 2>/dev/null || /usr/libexec/java_home -v 17 2>/dev/null || true)"
    if [ -n "$JH" ] && [ -x "${JH}/bin/java" ]; then
      export JAVA_HOME="$JH"
      export PATH="${JAVA_HOME}/bin:$PATH"
    fi
  fi
fi

# Toolchain preflight checks (java 17+, node, npm, dotnet, python3)
preflight_checks() {
  local missing=0

  if ! command -v java >/dev/null 2>&1; then
    echo "ERROR: 'java' (JDK 17+) not found. Install OpenJDK 17 (e.g. 'brew install openjdk@17') or set JAVA_HOME." >&2
    missing=1
  else
    local java_line java_major
    java_line="$(java -version 2>&1 | head -n 1)"
    java_major="$(printf '%s\n' "$java_line" | sed -nE 's/.*version "([0-9]+).*/\1/p')"
    if [ -z "$java_major" ] || [ "$java_major" -lt 17 ]; then
      echo "ERROR: JDK 17+ required, found: ${java_line}" >&2
      missing=1
    fi
  fi

  local tool
  for tool in node npm dotnet python3; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "ERROR: Required tool '${tool}' not found in PATH." >&2
      missing=1
    fi
  done

  if [ "$missing" -ne 0 ]; then
    echo "Preflight failed: install missing toolchain dependencies and retry." >&2
    exit 1
  fi
}

preflight_checks

FAILURES=0
RESULTS=()

run_suite() {
  local label="$1"
  shift
  echo ""
  echo "========================================================================"
  echo "  [TEST SUITE] ${label}"
  echo "========================================================================"
  # NOTE: Bash disables 'set -e' inside functions called as an 'if' condition,
  # so every suite function explicitly chains its steps with '&&' / 'return 1'.
  local rc=0
  "$@" || rc=$?
  if [ "$rc" -eq 0 ]; then
    RESULTS+=("PASS  ${label}")
  else
    RESULTS+=("FAIL  ${label} (exit ${rc})")
    FAILURES=$((FAILURES + 1))
  fi
}

test_wpi_robot() {
  (
    cd "${REPO_ROOT}/wpi_robot" &&
    ./gradlew --no-daemon build
  )
}

test_web_sim() {
  (
    cd "${REPO_ROOT}/web_sim" &&
    if [ ! -d "node_modules" ]; then
      if [ -f "package-lock.json" ]; then
        npm ci
      else
        npm install
      fi
    fi &&
    npm run typecheck &&
    npm run test &&
    npm run build
  )
}

test_sim_server() {
  (
    cd "${REPO_ROOT}/sim_server" &&
    if [ ! -d "node_modules" ]; then
      if [ -f "package-lock.json" ]; then
        npm ci
      else
        npm install
      fi
    fi &&
    npm run typecheck &&
    npm run test &&
    npm run build
  )
}

test_unity_sim() {
  (
    cd "${REPO_ROOT}/unity_sim" &&
    if [ -f "Tests/FrcSim.Tests.csproj" ]; then
      dotnet test "Tests/FrcSim.Tests.csproj" --verbosity normal
    elif [ -f "unity_sim.sln" ]; then
      dotnet test "unity_sim.sln" --verbosity normal
    else
      local csproj
      csproj="$(find . -maxdepth 3 -name '*Tests*.csproj' | head -n 1 || true)"
      if [ -z "$csproj" ]; then
        echo "ERROR: No .NET test project found in unity_sim/" >&2
        return 1
      fi
      dotnet test "$csproj" --verbosity normal
    fi
  )
}

test_sample_glb() {
  (
    cd "${REPO_ROOT}" &&
    python3 scripts/generate_sample_glb.py --check docs/assets/sample-maxswerve-cad.glb &&
    python3 scripts/generate_sample_glb.py --check unity_sim/Assets/Models/CAD/RobotVisual.glb
  )
}

run_suite "wpi_robot (Gradle build & JUnit 5 tests)" test_wpi_robot
run_suite "web_sim (TypeScript + Vitest + Vite build)" test_web_sim
run_suite "sim_server (Auth, Admin & 3v3 Multiplayer tests + build)" test_sim_server
run_suite "unity_sim (.NET C# unit & NT4 integration tests)" test_unity_sim
run_suite "Sample CAD Assets (glTF 2.0 binary verification)" test_sample_glb

echo ""
echo "========================================================================"
echo "  TEST SUMMARY"
echo "========================================================================"
for line in "${RESULTS[@]}"; do
  echo "  ${line}"
done
echo "========================================================================"

if [ "$FAILURES" -ne 0 ]; then
  echo "FAILED: ${FAILURES} suite(s) failed." >&2
  exit 1
fi

echo "ALL SUITES PASSED."
exit 0
