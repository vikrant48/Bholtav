#!/usr/bin/env bash
# Builds and starts Bhavbol on this server (docs/DEPLOYMENT.md).
#
#   ./deploy.sh            rebuild and restart the code that is checked out now (the live version;
#                          use it after editing .env)
#   ./deploy.sh <commit>   fetch master, switch to that commit, deploy it (used by GitHub Actions)
#
# Steps: check the Caddyfile, build the app image (tagged with the commit), run the database
# migrations, start every service and wait until all are healthy.
# - If the check or the build fails, nothing is started and the commit that was checked out before
#   is checked out again (the running Caddy reads its Caddyfile from the checkout).
# - If a new version does not become healthy, the previous version (its commit, image and compose
#   file) is started again, without running migrations: migrations are never rolled back, so each
#   one must keep working with the previous app version. .env is never rolled back.
# - The data services (PostgreSQL, Redis, OpenSearch, MinIO) are changed only by a deploy of a new
#   version. A rollback or a redeploy starts one only if it is not running and healthy, so a newer
#   image that a failed version started is never downgraded (OpenSearch and Redis refuse to read
#   data written by a newer version): like a migration, an image upgrade is one-way.
# - Commits older than the live version are refused (an old GitHub run started again): to undo a
#   release, revert it on master.
# - Redeploying the live version (`./deploy.sh` after editing .env) skips the migrations: they ran
#   when it was deployed, and after a rollback the database is ahead of it, which its migrator
#   refuses. If it does not become healthy there is nothing older to go back to: fix the problem
#   (usually a value in .env) and run it again.
#
# The output also goes to deploy.log, and a dropped SSH connection (a cancelled GitHub run, its
# time limit, the network) does not stop the script: the deploy or its rollback always finishes.
# Only one deploy runs at a time.
#
# Everything is inside main(), so bash has read the whole script before `git checkout` can
# replace this file.
set -euo pipefail

main() {
  cd "$(dirname "$(readlink -f "$0")")"
  local repo
  repo="$(cd ../.. && pwd)"

  command -v flock >/dev/null || { echo "flock is missing: sudo apt-get install -y util-linux" >&2; exit 1; }
  exec 9>>.deploy.lock
  if ! flock -w 1800 9; then
    echo "Another deploy has been running for 30 minutes; not starting this one." >&2
    exit 1
  fi
  trap '' HUP
  exec > >(tee -p deploy.log) 2>&1

  if [[ ! -f .env ]]; then
    echo "Missing $(pwd)/.env: run ./make-env.sh first." >&2
    exit 1
  fi
  # backup.sh (run by this user) writes here: create it before Docker can create it as root.
  mkdir -p backups

  local start
  start="$(git -C "$repo" rev-parse HEAD)"
  if [[ $# -ge 1 ]]; then
    if [[ ! "$1" =~ ^[0-9a-f]{7,40}$ ]]; then
      echo "Not a commit id: $1" >&2
      exit 1
    fi
    git -C "$repo" fetch --quiet origin master
    if ! git -C "$repo" merge-base --is-ancestor "$1" origin/master; then
      echo "Commit $1 is not on master: refusing to deploy it." >&2
      exit 1
    fi
    local live
    live="$(cat .deployed-tag 2>/dev/null || true)"
    if [[ -n "$live" ]] && git -C "$repo" merge-base --is-ancestor "$1" "$live" \
      && [[ "$(git -C "$repo" rev-parse "$1^{commit}")" != "$(git -C "$repo" rev-parse "$live^{commit}")" ]]; then
      echo "Commit $1 is older than the live version $live: refusing to go back." >&2
      exit 1
    fi
    git -C "$repo" checkout --quiet --detach "$1"
  fi

  local tag previous status=0
  tag="$(git -C "$repo" rev-parse --short=12 HEAD)"
  previous="$(cat .deployed-tag 2>/dev/null || true)"
  export APP_TAG="$tag"

  echo "==> Checking the Caddyfile"
  if ! docker compose run --rm --no-deps -T caddy \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile; then
    give_up "$repo" "$start" "The Caddyfile of version $tag is not valid"
  fi

  echo "==> Building version $tag"
  if ! docker compose build; then
    give_up "$repo" "$start" "Version $tag did not build"
  fi

  local started=yes
  if [[ "$tag" == "$previous" ]]; then
    echo "==> Restarting the live version $tag (its migrations ran when it was deployed)"
    start_services live || started=no
  else
    echo "==> Migrating the database and starting the services"
    start_services all || started=no
  fi
  if [[ "$started" == no ]]; then
    echo "!!! Version $tag did not start. Recent logs:" >&2
    docker compose logs --tail 40 migrate api worker realtime web admin caddy cloudflared >&2 || true
    if [[ -n "$previous" && "$previous" != "$tag" ]]; then
      rollback "$repo" "$previous"
    else
      echo "!!! Nothing older to start: fix the problem (often a value in .env) and run ./deploy.sh again." >&2
    fi
    exit 1
  fi
  echo "$tag" > .deployed-tag
  # Manual commands (docker compose run/exec without APP_TAG) use the live version.
  docker tag "bholtav-app:$tag" bholtav-app:latest
  # Load Caddyfile changes without dropping connections (the file was checked above).
  if ! reload_caddy; then
    echo "!!! Caddy did not load the new Caddyfile and keeps the old one: check it." >&2
    status=1
  fi

  echo "==> Removing old images (keeping $tag and ${previous:-none})"
  docker image ls bholtav-app --format '{{.Tag}}' \
    | grep -v -x -e "$tag" -e "${previous:-none}" -e latest \
    | xargs -r -I{} docker image rm "bholtav-app:{}" >/dev/null || true
  docker image prune -f >/dev/null
  docker builder prune -f --filter until=168h >/dev/null

  echo "==> Version $tag is live"
  exit "$status"
}

# Starts the checked-out version (APP_TAG) and waits until it is healthy. `all` also runs the
# one-off jobs first (migrations, seeds, the MinIO bucket) and brings every service to this
# compose file. `live` starts only the services that keep running, as this checkout's compose file
# lists them, and leaves each data service that is running and healthy as it is (see the top).
start_services() {
  if [[ "$1" == all ]]; then
    docker compose up -d --wait --wait-timeout 600 --remove-orphans
    return
  fi
  local services service
  services="$(docker compose config --services | grep -v -x -e migrate -e minio-setup -e minio-policy -e backup)" \
    || return 1
  for service in postgres redis opensearch minio; do
    if [[ "$(docker compose ps --format '{{.Health}}' "$service" 2>/dev/null)" == healthy ]]; then
      services="$(grep -v -x -e "$service" <<<"$services" || true)"
    fi
  done
  # shellcheck disable=SC2086 # one service name per word
  docker compose up -d --wait --wait-timeout 600 --remove-orphans --no-deps $services
}

# Gives up before anything was started: switches back to the commit that was checked out before.
give_up() {
  local repo="$1" start="$2"
  echo "!!! $3: nothing was started, the running version stays." >&2
  git -C "$repo" checkout --quiet --detach "$start" \
    || echo "!!! Could not switch back to commit $start: fix this by hand." >&2
  exit 1
}

# Starts the previous version again: its commit (compose file, Caddyfile), its image and its
# services (data services only if they are not running and healthy). The one-off jobs are
# skipped: the newer migrations stay applied (the previous version works with them, see above)
# and the older migrator would refuse a database it does not fully know.
rollback() {
  local repo="$1" previous="$2"
  echo "==> Starting the previous version $previous again" >&2
  if ! git -C "$repo" checkout --quiet --detach "$previous"; then
    echo "!!! Could not switch back to commit $previous: fix this by hand." >&2
    return
  fi
  export APP_TAG="$previous"
  if start_services live; then
    docker tag "bholtav-app:$previous" bholtav-app:latest || true
    reload_caddy || true
    echo "==> The previous version $previous is running again" >&2
  else
    echo "!!! The previous version did not start either: check docker compose ps and logs." >&2
  fi
}

reload_caddy() {
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
}

main "$@"
