#!/usr/bin/env bash
#
# Spin up the full local dev environment in a tmux session:
#   - Postgres + Redis in Docker (ports forwarded via docker-compose.dev.yml)
#   - Window 'api'    — Fastify API (npm run dev)
#   - Window 'worker' — BullMQ worker (npm run worker)
#   - Window 'ui'     — Vite UI dev server (npm --prefix ui run dev)
#
# Usage:
#   ./scripts/dev.sh            Start everything and attach to the tmux session
#   ./scripts/dev.sh --attach   Re-attach to an already-running session
#   ./scripts/dev.sh --down     Kill the tmux session and stop the containers
#
# Inside tmux:
#   Ctrl+B then D         detach (session keeps running)
#   Ctrl+B then 0/1/2     switch between api / worker / ui windows
#   Ctrl+B then N or P    next / previous window

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SESSION="visual-qa-dev"
MODE="up"
ATTACH=true

for arg in "$@"; do
  case "$arg" in
    --attach)    MODE="attach" ;;
    --down)      MODE="down" ;;
    --no-attach) ATTACH=false ;;
    -h|--help)
      sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Unknown flag: $arg" >&2; exit 1 ;;
  esac
done

log()  { printf '\033[1;36m[dev]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[dev]\033[0m %s\n' "$*" >&2; }
fail() { printf '\033[1;31m[dev]\033[0m %s\n' "$*" >&2; exit 1; }

# --- Prerequisite checks ---------------------------------------------------

command -v node   >/dev/null || fail "node is not installed (need >= 20)"
command -v npm    >/dev/null || fail "npm is not installed"
command -v docker >/dev/null || fail "docker is not installed"
command -v tmux   >/dev/null || fail "tmux is not installed — install with: brew install tmux  (or: apt install tmux)"

if docker compose version >/dev/null 2>&1; then
  COMPOSE=(docker compose)
elif command -v docker-compose >/dev/null; then
  COMPOSE=(docker-compose)
else
  fail "docker compose plugin not found (install Docker Desktop or the compose plugin)"
fi

COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.dev.yml)

# --- --down: tear everything down -----------------------------------------

if [ "$MODE" = "down" ]; then
  if tmux has-session -t "$SESSION" 2>/dev/null; then
    log "killing tmux session '$SESSION'"
    tmux kill-session -t "$SESSION"
  else
    log "no tmux session '$SESSION' running"
  fi
  log "stopping Postgres and Redis containers"
  "${COMPOSE[@]}" "${COMPOSE_FILES[@]}" stop postgres redis
  exit 0
fi

# --- --attach: just re-attach if a session already exists ------------------

if [ "$MODE" = "attach" ]; then
  tmux has-session -t "$SESSION" 2>/dev/null || fail "no tmux session '$SESSION' running — start one with: ./scripts/dev.sh"
  exec tmux attach -t "$SESSION"
fi

# --- If a session already exists, attach instead of double-starting --------

if tmux has-session -t "$SESSION" 2>/dev/null; then
  log "tmux session '$SESSION' already running — attaching"
  exec tmux attach -t "$SESSION"
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  fail "node $NODE_MAJOR detected; this project requires Node >= 20"
fi

# --- .env bootstrap --------------------------------------------------------

if [ ! -f .env ]; then
  log "no .env found — copying from .env.example"
  cp .env.example .env
  warn "edit .env to set notifier tokens / Linear keys / etc. before triggering real runs"
fi

# Ensure DATABASE_URL / REDIS_URL point at localhost for host-side processes.
# Adds the key if missing. If the existing value uses the docker-internal
# hostname ('redis' or 'postgres'), rewrite it to localhost — that hostname
# only resolves inside the compose network, so it can't work from the host.
# Any other custom value (e.g. a remote Redis) is left alone.
ensure_env() {
  local key="$1" value="$2"
  if ! grep -qE "^${key}=" .env; then
    log "adding ${key} to .env (was missing)"
    printf '\n%s=%s\n' "$key" "$value" >> .env
    return
  fi
  local current
  current=$(grep -E "^${key}=" .env | head -1 | sed -E "s/^${key}=//")
  if [[ "$current" == *"@redis:"*    || "$current" == *"://redis:"* \
     || "$current" == *"@postgres:"* || "$current" == *"://postgres:"* ]]; then
    log "rewriting ${key} in .env: docker-internal hostname → localhost"
    local tmp
    tmp=$(mktemp)
    awk -v key="$key" -v val="$value" '
      $0 ~ "^"key"=" { print key"="val; next }
      { print }
    ' .env > "$tmp"
    mv "$tmp" .env
  fi
}
# Host port 5433 — matches docker-compose.dev.yml (5432 is often taken by a
# native PostgreSQL install on dev machines).
ensure_env DATABASE_URL "postgres://visual_regression:visual_regression@localhost:5433/visual_regression"
ensure_env REDIS_URL    "redis://localhost:6379"

# --- Dependency install (idempotent) --------------------------------------

if [ ! -d node_modules ]; then
  log "installing backend dependencies"
  npm install
fi

if [ ! -d ui/node_modules ]; then
  log "installing UI dependencies"
  npm --prefix ui install
fi

# --- Start Postgres + Redis -----------------------------------------------

log "starting Postgres and Redis containers"
"${COMPOSE[@]}" "${COMPOSE_FILES[@]}" up -d postgres redis

log "waiting for Postgres and Redis to be healthy"
DEADLINE=$(( $(date +%s) + 60 ))
while :; do
  PG_STATUS=$("${COMPOSE[@]}" "${COMPOSE_FILES[@]}" ps --format json postgres 2>/dev/null | grep -o '"Health":"[^"]*"' | head -1 || true)
  RD_STATUS=$("${COMPOSE[@]}" "${COMPOSE_FILES[@]}" ps --format json redis    2>/dev/null | grep -o '"Health":"[^"]*"' | head -1 || true)
  if [[ "$PG_STATUS" == *healthy* && "$RD_STATUS" == *healthy* ]]; then
    break
  fi
  if [ "$(date +%s)" -gt "$DEADLINE" ]; then
    fail "containers did not become healthy within 60s — check '${COMPOSE[*]} logs postgres redis'"
  fi
  sleep 1
done
log "Postgres and Redis are healthy"

# --- Launch tmux session with one window per process -----------------------

log "creating tmux session '$SESSION' with windows: api, worker, ui"

# Window 0 — API. -d starts detached so we can add more windows before attaching.
tmux new-session  -d -s "$SESSION" -n api    -c "$ROOT_DIR" 'npm run dev'
tmux new-window      -t "$SESSION" -n worker -c "$ROOT_DIR" 'npm run worker'
tmux new-window      -t "$SESSION" -n ui     -c "$ROOT_DIR" 'npm --prefix ui run dev'

# Session-scoped options (don't affect the user's other tmux sessions):
#   mouse on  — click status-bar windows to switch, click pane to focus, scroll
#               wheel to scroll back. Works even when VS Code's terminal eats
#               the Ctrl+B prefix (it's bound to "Toggle Sidebar").
tmux set-option -t "$SESSION" mouse on
# Make the active window obvious in the status bar.
tmux set-window-option -t "$SESSION" window-status-current-style "bg=colour33,fg=colour231,bold"

# Land the user on the API window when they attach.
tmux select-window -t "$SESSION:api"

if [ "$ATTACH" = false ]; then
  log "ready — session '$SESSION' running detached (--no-attach). Re-attach with: ./scripts/dev.sh --attach"
  exit 0
fi

log "ready — attaching to tmux. Detach with Ctrl+B D. Stop everything with: ./scripts/dev.sh --down"
exec tmux attach -t "$SESSION"
