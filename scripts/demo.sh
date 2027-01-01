#!/usr/bin/env bash
# End-to-end demo: start Uptend, connect a Linux server that runs the Uptend
# Agent, deploy an application, stop it on purpose and watch Uptend heal it.
#
#   scripts/demo.sh          run the demo
#   scripts/demo.sh --clean  remove the demo agent and application containers
#
# Needs Docker with Compose v2.20 or later, curl and Python 3. The agent runs
# in a container on Docker's host network, so use Linux, or Docker Desktop with
# host networking turned on.
#
# Optional settings:
#   UPTEND_AGENT_VERSION  release to download the agent from (default v1.0.0)
#   DEMO_PORT_START       first host port for the demo application (default 9400)
#   DEMO_SKIP_DASHBOARD   1 to start the stack without the dashboard (used in CI)
set -euo pipefail

cd "$(dirname "$0")/.."

AGENT_VERSION="${UPTEND_AGENT_VERSION:-v1.0.0}"
RELEASE_URL="https://github.com/prapanjanprabhu/uptend/releases/download/$AGENT_VERSION"
AGENT_FILE="uptend-agent-linux-amd64"
AGENT="agent/bin/$AGENT_FILE"
SERVER=demo-server
APP=hello-uptend
AGENT_CONTAINER=uptend-demo-agent
AGENT_VOLUME=uptend-demo-agent-data
PORT_START="${DEMO_PORT_START:-9400}"
PORT_END=$((PORT_START + 4))
IMAGE="traefik/whoami@sha256:c4717a8d1f0134a7444e24f881160e033991f23027c6c5a9a3f8fd22e70d1d44"

step() { printf '\n\033[1;35m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

# `python3` can be a Microsoft Store placeholder on Windows: use whichever runs.
PY=""
for candidate in python3 python; do
  if "$candidate" -c "import sys" >/dev/null 2>&1; then PY="$candidate"; break; fi
done

clean() {
  step "Removing the demo agent and application containers"
  docker rm -f "$AGENT_CONTAINER" >/dev/null 2>&1 || true
  docker volume rm "$AGENT_VOLUME" >/dev/null 2>&1 || true
  docker ps -aq --filter "name=Uptend-$APP-" | xargs -r docker rm -f >/dev/null
  info "done. The server and application records stay in the dashboard."
  info "To remove the whole stack and its data: docker compose down -v"
}

if [ "${1:-}" = "--clean" ]; then clean; exit 0; fi

step "Checking prerequisites"
command -v docker >/dev/null || die "Docker is not installed"
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is not available"
command -v curl >/dev/null || die "curl is not installed"
[ -n "$PY" ] || die "Python 3 is not installed"
info "Docker, Compose, curl and Python 3 found"

envval() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
json() { "$PY" -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

if [ ! -f .env ]; then
  step "Creating .env with fresh random secrets"
  gen() { "$PY" -c "import secrets; print(secrets.token_hex(24))"; }
  pg="$(gen)"
  sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$pg/" \
      -e "s#:changeme@#:$pg@#g" \
      -e "s/^CONTROL_PLANE_SECRET_KEY=.*/CONTROL_PLANE_SECRET_KEY=$(gen)/" \
      -e "s/^SECRET_ENCRYPTION_KEY=.*/SECRET_ENCRYPTION_KEY=$(gen)/" \
      -e "s/^GATEWAY_MANAGER_SHARED_SECRET=.*/GATEWAY_MANAGER_SHARED_SECRET=$(gen)/" \
      -e "s/^AGENT_ENROLLMENT_TOKEN=.*/AGENT_ENROLLMENT_TOKEN=$(gen)/" \
      -e "s/^UPTEND_BOOTSTRAP_ADMIN_PASSWORD=.*/UPTEND_BOOTSTRAP_ADMIN_PASSWORD=$(gen)/" \
      .env.example > .env
  info "the administrator's username and password are in .env"
fi

CP="http://localhost:$(envval CONTROL_PLANE_PORT)"
DASHBOARD="http://localhost:$(envval DASHBOARD_PORT)"

step "Getting the Uptend Agent for Linux"
if [ -f "$AGENT" ]; then
  info "using $AGENT"
else
  mkdir -p agent/bin
  curl -fsSL -o "$AGENT" "$RELEASE_URL/$AGENT_FILE" || die "could not download the agent from $RELEASE_URL"
  curl -fsSL -o agent/bin/SHA256SUMS.txt "$RELEASE_URL/SHA256SUMS.txt"
  (
    cd agent/bin
    if command -v sha256sum >/dev/null; then
      grep " $AGENT_FILE\$" SHA256SUMS.txt | sha256sum -c - >/dev/null
    else
      grep " $AGENT_FILE\$" SHA256SUMS.txt | shasum -a 256 -c - >/dev/null
    fi
  ) || { rm -f "$AGENT"; die "the downloaded agent does not match SHA256SUMS.txt"; }
  chmod +x "$AGENT"
  info "downloaded $AGENT_FILE $AGENT_VERSION and verified its SHA-256 checksum"
fi

step "Starting Uptend"
if curl -fsS "$CP/health" >/dev/null 2>&1; then
  info "Uptend is already running at $CP"
else
  services="postgres control-plane worker"
  [ "${DEMO_SKIP_DASHBOARD:-0}" = "1" ] || services="$services dashboard"
  docker compose up -d --wait postgres
  docker compose run --rm --no-deps control-plane alembic upgrade head >/dev/null
  docker compose run --rm --no-deps control-plane python -m app.cli.bootstrap_admin >/dev/null
  # shellcheck disable=SC2086
  docker compose up -d --build $services
  for _ in $(seq 1 90); do
    curl -fsS "$CP/health" >/dev/null 2>&1 && break
    sleep 2
  done
  curl -fsS "$CP/health" >/dev/null || die "the control plane did not become healthy"
  info "control plane healthy at $CP"
fi

step "Signing in"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT
UPTEND_USER="$(envval UPTEND_BOOTSTRAP_ADMIN_USERNAME)" UPTEND_PASS="$(envval UPTEND_BOOTSTRAP_ADMIN_PASSWORD)" \
  "$PY" -c 'import json,os; print(json.dumps({"username": os.environ["UPTEND_USER"], "password": os.environ["UPTEND_PASS"]}))' |
  curl -fsS -c "$JAR" -o /dev/null -H "Content-Type: application/json" -d @- "$CP/auth/login" ||
  die "sign-in failed: check UPTEND_BOOTSTRAP_ADMIN_USERNAME and UPTEND_BOOTSTRAP_ADMIN_PASSWORD in .env"
CSRF="$(awk '$6=="uptend_csrf"{print $7}' "$JAR")"
api() { curl -fsS -b "$JAR" -c "$JAR" -H "Content-Type: application/json" -H "X-CSRF-Token: $CSRF" "$@"; }
info "signed in as the administrator from .env"

find_by_name() { # path name -> id or empty
  api "$CP/$1" | "$PY" -c "import json,sys; print(next((x['id'] for x in json.load(sys.stdin) if x['name']=='$2'), ''))"
}

step "Connecting a Linux server"
SERVER_ID="$(find_by_name servers "$SERVER")"
if [ -z "$SERVER_ID" ]; then
  SERVER_ID="$(api -X POST "$CP/servers" -d "{\"name\":\"$SERVER\",\"hostname\":\"$SERVER\",\"os\":\"linux\"}" | json 'd["id"]')"
  info "registered server $SERVER"
fi
if [ "$(docker ps -q --filter "name=^$AGENT_CONTAINER\$")" = "" ]; then
  docker rm -f "$AGENT_CONTAINER" >/dev/null 2>&1 || true
  docker volume rm "$AGENT_VOLUME" >/dev/null 2>&1 || true
  api -X POST "$CP/servers/$SERVER_ID/agent/revoke" -o /dev/null 2>/dev/null || true
  TOKEN="$(api -X POST "$CP/servers/$SERVER_ID/enrollment-tokens" | json 'd["token"]')"
  HOST_DIR="$(pwd -W 2>/dev/null || pwd)"
  MSYS_NO_PATHCONV=1 docker run -d --name "$AGENT_CONTAINER" --network host --restart unless-stopped \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$AGENT_VOLUME:/data" \
    -v "$HOST_DIR/$AGENT:/usr/local/bin/uptend-agent:ro" \
    -e TOKEN="$TOKEN" -e CP_URL="http://127.0.0.1:$(envval CONTROL_PLANE_PORT)" \
    alpine:3.20 sh -c '[ -f /data/.enrolled ] || { uptend-agent enroll --control-plane "$CP_URL" --token "$TOKEN" --data-dir /data && touch /data/.enrolled; }; exec uptend-agent run --data-dir /data' >/dev/null
  info "started the agent in container $AGENT_CONTAINER"
fi
for _ in $(seq 1 60); do
  [ "$(api "$CP/servers/$SERVER_ID" | json 'd["online"]')" = "True" ] && break
  sleep 2
done
[ "$(api "$CP/servers/$SERVER_ID" | json 'd["online"]')" = "True" ] || die "the agent did not come online: docker logs $AGENT_CONTAINER"
info "$SERVER is online, agent $(api "$CP/servers/$SERVER_ID" | json 'd["agent_version"]')"

step "Deploying $APP"
CONFIG="{\"version\":1,\"name\":\"$APP\",\"adapter\":\"linux-docker\",\"server_id\":\"$SERVER_ID\",
  \"source\":{\"type\":\"image\",\"location\":\"$IMAGE\"},\"linux\":{\"internal_port\":80},
  \"health\":{\"path\":\"/health\",\"interval_seconds\":2,\"timeout_seconds\":2,\"healthy_threshold\":1,\"unhealthy_threshold\":2},
  \"ports\":{\"start\":$PORT_START,\"end\":$PORT_END},\"replicas\":{\"min\":1,\"max\":2}}"
APP_ID="$(find_by_name applications "$APP")"
if [ -z "$APP_ID" ]; then
  APP_ID="$(api -X POST "$CP/applications" -d "$CONFIG" | json 'd["id"]')"
  info "created application $APP"
fi
instances() { # prints "port status healthy" per instance
  api "$CP/applications/$APP_ID/instances" | "$PY" -c "import json,sys
for i in json.load(sys.stdin): print(i['port'], i['status'], i['healthy'])"
}
running_port() { instances | awk '$2=="running" && $3=="True" {print $1; exit}'; }
if [ -z "$(running_port)" ]; then
  DEP="$(api -X POST "$CP/applications/$APP_ID/deploy" | json 'd.get("id") or d.get("deployment_id")')"
  status=""
  for _ in $(seq 1 100); do
    status="$(api "$CP/deployments/$DEP" | json 'd["status"]')"
    case "$status" in succeeded|failed|rolled_back) break ;; esac
    sleep 3
  done
  [ "$status" = "succeeded" ] || die "deployment $DEP ended as '$status'"
  info "deployment succeeded"
fi
for _ in $(seq 1 30); do [ -n "$(running_port)" ] && break; sleep 2; done
PORT="$(running_port)"
[ -n "$PORT" ] || die "no healthy instance of $APP"
curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null || die "$APP does not answer on port $PORT"
info "$APP is running and healthy on http://localhost:$PORT"

step "Stopping $APP on purpose"
CONTAINER="$(docker ps --filter "name=Uptend-$APP-$PORT" --format '{{.Names}}' | head -1)"
[ -n "$CONTAINER" ] || die "could not find the container for port $PORT"
docker stop -t 1 "$CONTAINER" >/dev/null
START=$(date +%s)
info "stopped container $CONTAINER"

step "Waiting for Uptend to heal it"
last=""
healed=""
while [ $(($(date +%s) - START)) -lt 180 ]; do
  now="$(instances | tr '\n' ' ')"
  if [ "$now" != "$last" ]; then info "+$(($(date +%s) - START))s  $now"; last="$now"; fi
  port="$(running_port)"
  if [ -n "$port" ] && [ $(($(date +%s) - START)) -gt 2 ] && curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then
    healed=$(($(date +%s) - START))
    break
  fi
  sleep 1
done
[ -n "$healed" ] || die "$APP was not healed within 180 seconds"
info "healed in ${healed}s: $APP answers again on http://localhost:$port"

step "Done"
[ "${DEMO_SKIP_DASHBOARD:-0}" = "1" ] || info "Dashboard: $DASHBOARD (sign in with the administrator from .env)"
info "Clean up: scripts/demo.sh --clean"
