# Multi-User Solo, 3v3 Multiplayer, Auth Admin & GitHub Free Hosting Guide

`sim3d` (`web_sim/` + `sim_server/`) supports **three session modes** so an entire FRC team can use the simulator simultaneously without interfering with each other:

1. **Private Solo Session (`solo`, default in multi-user deployments)**
   - Every browser tab runs its own isolated 60 FPS Three.js + Rapier3D + MAXSwerve + Match + Training simulation completely client-side.
   - Zero shared robot contention — 50 students can practice at the same time with zero server physics cost.
2. **3v3 Multiplayer Rooms (`multiplayer`, hotkey `L`)**
   - Players create or join rooms (via 6-character code, live lobby list, or `?room=CODE` invite link) and play with/against each other on a shared 3D field.
   - Strictly capped at **3 Blue bots (`B1`–`B3`) and 3 Red bots (`R1`–`R3`)** per room (additional users can join as Spectators).
   - Real-time swerve wheel animation, floating player nameplates, physical Rapier3D robot-to-robot bumping/defense, server-authoritative shared Notes/Cubes, live Blue vs. Red scoreboard, and synchronized 3D parabolic scoring visuals.
3. **WPILib NT4 Live (`nt4`)**
   - Connect directly to a WPILib Java robot simulation (`wpi_robot`) over NT4 (`:5810`) whenever testing robot code.

---

## Password Protection & Admin Page (`/admin`)

When served by `sim_server` with `AUTH_ENABLED=true` (the default in `docker-compose.yml` and `sim_server/Dockerfile`):

- **Password & Session Storage**:
  - **Local Disk (default)**: Per-user random salt + Node.js native `scrypt` hashing (`timingSafeEqual` verification), stored atomically in `${SIM_DATA_DIR}/users.json` and `${SIM_DATA_DIR}/sessions.json` (mounted to Docker volume `sim-data:/app/data`).
  - **Optional Upstash Redis (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`)**: Automatically hydrates users and active sessions on startup, replicates every auth/admin write to Upstash Redis so accounts survive ephemeral container restarts (e.g. Render Free), and enables distributed sliding-window login rate limiting (`@upstash/ratelimit`) with graceful local fallback. Also supports `KV_REST_API_URL` / `KV_REST_API_TOKEN` fallback via `Redis.fromEnv()`.
- **First-Time Setup**:
  - **Option A (Browser Setup)**: Leave `ADMIN_PASSWORD` empty on first start. The first visitor sees a **First-Time Admin Setup** screen to create the initial admin account, after which the setup endpoint permanently locks (`403`).
  - **Option B (Env Bootstrap)**: Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in your host runtime `.env` (never commit `.env` to git!).
- **Admin Console (`/admin` or click `Admin` in the HUD)**:
  - Add team player accounts (`username`, `displayName`, `password`, role `player` or `admin`).
  - Reset passwords, promote/demote roles, enable/disable accounts (immediately revokes active sessions & WebSockets), and delete users (last active admin is protected).
  - Inspect and close active 3v3 multiplayer rooms.
  - Any signed-in user can change their own password via the `PW` button in the HUD.

---

## Hosting Free on GitHub Workloads

### Option 1: Free GitHub Pages (Unlimited Concurrent Solo Sessions — $0/month)

GitHub Pages hosts static builds of `web_sim` for free directly from this repository using `.github/workflows/deploy-pages.yml`:

1. Push this repository to GitHub.
2. In your GitHub repo go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Push to `main` (or trigger **Actions → Deploy 3D Simulator to GitHub Pages → Run workflow**).
4. Every student who opens `https://<your-org>.github.io/<repo-name>/` automatically gets their own isolated **Private Solo Session**!

*(Optional lightweight passcode gate for pure static GitHub Pages without a server)*:
- Generate a SHA-256 hash of a team passcode:
  ```bash
  printf '%s' 'your-team-passcode' | shasum -a 256
  ```
- Add it as a GitHub Repository Variable named `VITE_STATIC_ACCESS_HASH` (**Settings → Secrets and variables → Actions → Variables**). Note: client-side passcode hashing is lightweight deterrence only; for true server-enforced user/pass accounts + `/admin` + 3v3 Multiplayer, pair with `sim_server` below.

### Option 2: GitHub Pages + Free Render Blueprint (`render.yaml`) + Upstash Redis (Full Auth + `/admin` + 3v3 Multiplayer — $0/month)

GitHub Pages is static-only (no persistent WebSockets or server-side user DB), so for **real server-side user/pass auth, `/admin`, and 3v3 Multiplayer**, deploy the included `render.yaml` Blueprint (which builds the tiny ~60 MB `sim_server/Dockerfile` container on Render Free) paired with a free **Upstash Redis** database (so users & sessions survive Render Free's ephemeral disk restarts):

1. **Create a Free Upstash Redis Database** at [console.upstash.com](https://console.upstash.com/) and copy its **REST URL** (`UPSTASH_REDIS_REST_URL`) and **REST Token** (`UPSTASH_REDIS_REST_TOKEN`).
2. **1-Click Deploy with Render Blueprint (`render.yaml`)**:
   - In the [Render Dashboard](https://dashboard.render.com/), click **New + → Blueprint**, connect this GitHub repository, and Render automatically reads `/render.yaml` (`plan: free`, `healthCheckPath: /healthz`, `AUTH_ENABLED=true`, `DEFAULT_SESSION_MODE=solo`, `CORS_ALLOWED_ORIGINS=https://cedar-springs-robotics.github.io`, `ADMIN_USERNAME=admin`).
   - When prompted for the three `sync: false` secret environment variables, paste:
     - `ADMIN_PASSWORD` *(strong initial admin password — never commit to git!)*
     - `UPSTASH_REDIS_REST_URL` *(from Upstash Console)*
     - `UPSTASH_REDIS_REST_TOKEN` *(from Upstash Console)*
   - *(Optional: customize `UPSTASH_REDIS_KEY_PREFIX`, default `frc_sim`, if sharing one Upstash database across multiple environments.)*
3. **Connect Your Users** (pick either):
   - Access the app directly at your Render URL `https://<your-service>.onrender.com` (it serves the 3D simulator, `/admin`, `/api/*`, and `/ws/multiplayer` on a single port), **OR**
   - Set GitHub Repository Variable `VITE_SIM_SERVER_URL=https://<your-service>.onrender.com` (**Settings → Secrets and variables → Actions → Variables**) and re-run the GitHub Pages workflow so the GitHub Pages site connects to your Render `sim_server` for Auth, Admin, and 3v3 Multiplayer!

*(You can also deploy `sim_server/Dockerfile` on Fly.io, Koyeb, Railway, or any Docker host with the same environment variables.)*

### Option 3: Local / Self-Hosted Docker Compose

```bash
cp .env.example .env
# Edit .env (e.g. set AUTH_ENABLED=true, optional ADMIN_PASSWORD, BIND_HOST, WEB_PORT)
docker compose up -d --build
```

`web-sim` runs `sim_server` on port `8080` (mapped to `WEB_PORT`), serving the 3D simulator, `/admin`, `/api/*`, `/ws/multiplayer`, and proxying `/nt/*` to `wpi-robot:5810`.
