#!/usr/bin/env bash
# Creates infra/prod/.env from .env.example: asks for the domain and the Cloudflare tunnel token,
# and fills every password and secret with a strong random value. Refuses to overwrite an
# existing .env (changing the secrets later would lock everyone out and break the database
# password).
#
#   ./make-env.sh             production: bhavbol.com, admin.bhavbol.com, media.bhavbol.com
#   ./make-env.sh --staging   the staging copy on a PC (docs/DEPLOYMENT.md, "Staging on your PC"):
#                             staging.bhavbol.com, staging-admin.bhavbol.com,
#                             staging-media.bhavbol.com (one level below the domain, so
#                             Cloudflare's free certificate covers them), its own Docker project,
#                             the staging branch and smaller memory sizes
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

staging=no
case "${1:-}" in
  '') ;;
  --staging) staging=yes ;;
  *) echo "Usage: ./make-env.sh [--staging]" >&2; exit 1 ;;
esac

if [[ -e .env ]]; then
  echo ".env already exists. Edit it with: nano $(pwd)/.env" >&2
  exit 1
fi
command -v openssl >/dev/null || { echo "openssl is missing: sudo apt-get install -y openssl" >&2; exit 1; }

read -r -p "Domain [bhavbol.com]: " domain
domain="${domain:-bhavbol.com}"
if [[ ! "$domain" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]]; then
  echo "That does not look like a domain (example: bhavbol.com)." >&2
  exit 1
fi

echo "Paste the Cloudflare tunnel token (the text is hidden; press Enter to add it later):"
read -r -s token
echo
if [[ -n "$token" && ! "$token" =~ ^[A-Za-z0-9_=+/.-]+$ ]]; then
  echo "That does not look like a tunnel token (one long line of letters and numbers)." >&2
  exit 1
fi

hex() { openssl rand -hex "$1"; }

set_value() {
  local key="$1" value="$2"
  # Values are hex, base64, a domain, an address or a token: none contain the | delimiter.
  sed -i "s|^${key}=.*|${key}=${value}|" .env
}

umask 077
cp .env.example .env
if [[ "$staging" == yes ]]; then
  set_value DOMAIN "staging.$domain"
  cat >> .env <<EOF

# --- Staging copy on a PC (made by ./make-env.sh --staging) ---
COMPOSE_PROJECT_NAME=bholtav-staging
DEPLOY_BRANCH=staging
ADMIN_HOST=staging-admin.$domain
MEDIA_HOST=staging-media.$domain
POSTGRES_SHARED_BUFFERS=256MB
POSTGRES_EFFECTIVE_CACHE_SIZE=1GB
OPENSEARCH_HEAP=512m
EOF
else
  set_value DOMAIN "$domain"
fi
set_value EMAIL_FROM_ADDRESS "no-reply@$domain"
set_value CLOUDFLARE_TUNNEL_TOKEN "$token"
set_value POSTGRES_PASSWORD "$(hex 32)"
set_value MINIO_ROOT_PASSWORD "$(hex 32)"
set_value JWT_ACCESS_SECRET "$(hex 48)"
set_value OTP_PEPPER "$(hex 32)"
set_value ADMIN_MFA_ENCRYPTION_KEY "$(openssl rand -base64 32)"

echo "Created $(pwd)/.env (only you can read it)."
if [[ -z "$token" ]]; then
  echo "Add the tunnel token later: nano .env  (line CLOUDFLARE_TUNNEL_TOKEN=)"
fi
if [[ "$staging" == yes ]]; then
  echo "Next: ./deploy.sh latest  (Mux keys of a separate Mux environment can be added to .env later)"
else
  echo "Next: add the Mux keys (nano .env), then run ./deploy.sh"
fi
