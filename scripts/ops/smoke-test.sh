#!/usr/bin/env bash
# Starts the production stack (docker-compose.yml only, no override) from images
# that are already built, in a throwaway compose project, and checks it end to
# end: the database with TLS, setup (roles, migrations, security policies, first
# Super Admin), the web server's health and its three sign-in pages.
#
#   IMAGE_PREFIX=nuvaclub IMAGE_TAG=ci bash scripts/ops/smoke-test.sh
#
#   IMAGE_PREFIX, IMAGE_TAG  the images to test (default nuvaclub / latest)
#   PULL_POLICY              never (default: test local images) or always
#   EXPECT_VERSION           if set, /api/health must report this version
#   SMOKE_DIR                where to put the temporary certificates and .env
#                            (default: mktemp). On Windows use a C:/... path.
#
# Uses the project "nuvaclub-smoke" with its own volume, and removes both when
# it ends, pass or fail. It never touches the "nuvaclub" project.
set -euo pipefail
cd "$(dirname "$0")/../.."

PROJECT=nuvaclub-smoke
if [[ -n "${SMOKE_DIR:-}" ]]; then WORK="$SMOKE_DIR/nuvaclub-smoke.$$"; mkdir -p "$WORK"; else WORK="$(mktemp -d)"; fi

compose() { docker compose -p "$PROJECT" -f docker-compose.yml --env-file "$WORK/.env" "$@"; }

cleanup() {
  local status=$?
  if [[ $status -ne 0 && -f "$WORK/.env" ]]; then
    echo "--- smoke test failed; container logs ---" >&2
    compose ps -a >&2 || true
    compose logs --no-color --tail 150 >&2 || true
  fi
  [[ -f "$WORK/.env" ]] && compose down -v --remove-orphans > /dev/null 2>&1 || true
  rm -rf "$WORK"
  exit $status
}
trap cleanup EXIT

step() { echo "==> $*"; }
rnd() { openssl rand -hex 24; }

step "Certificates and a throwaway .env"
bash scripts/ops/make-db-certs.sh "$WORK/certs" > /dev/null
cat > "$WORK/.env" << EOF
IMAGE_PREFIX=${IMAGE_PREFIX:-nuvaclub}
IMAGE_TAG=${IMAGE_TAG:-latest}
PULL_POLICY=${PULL_POLICY:-never}
DB_CERTS_DIR=$WORK/certs
POSTGRES_PASSWORD=$(rnd)
APP_DB_PASSWORD=$(rnd)
PLATFORM_DB_PASSWORD=$(rnd)
PROVISIONER_DB_PASSWORD=$(rnd)
AUTH_SECRET=$(rnd)
ADMIN_AUTH_SECRET=$(rnd)
PLATFORM_AUTH_SECRET=$(rnd)
MEMBER_LINK_SECRET=$(rnd)
DATA_ENCRYPTION_KEY=$(openssl rand -base64 32)
AUTH_URL=http://localhost:3000
PLATFORM_ADMIN_EMAIL=smoke-admin@example.com
PLATFORM_ADMIN_PASSWORD=Smoke-$(rnd)
EOF

step "Starting $(compose config --images | tr '\n' ' ')"
# Waits for the database to be healthy and for setup to finish; fails if setup fails.
compose up -d --quiet-pull

setup_id="$(compose ps -aq setup)"
[[ "$(docker inspect -f '{{.State.ExitCode}}' "$setup_id")" == "0" ]] || { echo "setup did not exit cleanly" >&2; exit 1; }
step "setup finished (roles, migrations, policies, Super Admin)"

web_id="$(compose ps -q web)"
for _ in $(seq 1 60); do
  state="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$web_id")"
  [[ "$state" == "healthy" ]] && break
  [[ "$(docker inspect -f '{{.State.Running}}' "$web_id")" == "true" ]] || { echo "web stopped" >&2; exit 1; }
  sleep 2
done
[[ "$state" == "healthy" ]] || { echo "web never became healthy (last: $state)" >&2; exit 1; }
step "web is healthy"

inside() { docker exec "$web_id" "$@"; }
health="$(inside wget -qO- http://127.0.0.1:3000/api/health)"
echo "    /api/health: $health"
grep -q '"status":"ok"' <<< "$health" || { echo "health is not ok" >&2; exit 1; }
if [[ -n "${EXPECT_VERSION:-}" ]]; then
  grep -q "\"version\":\"$EXPECT_VERSION\"" <<< "$health" || { echo "expected version $EXPECT_VERSION" >&2; exit 1; }
fi

for path in /login /admin/login /platform/login; do
  inside wget -qO /dev/null "http://127.0.0.1:3000$path" || { echo "GET $path failed" >&2; exit 1; }
  echo "    GET $path: 200"
done

[[ "$(inside id -u)" != "0" ]] || { echo "web runs as root" >&2; exit 1; }
step "Smoke test passed"
