#!/usr/bin/env bash
# Creates infra/prod/.env from .env.example: asks for the domain and the Cloudflare tunnel token,
# and fills every password and secret with a strong random value. Refuses to overwrite an
# existing .env (changing the secrets later would lock everyone out and break the database
# password).
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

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
  # Values are hex, base64, a domain or a token: none contain the | delimiter.
  sed -i "s|^${key}=.*|${key}=${value}|" .env
}

umask 077
cp .env.example .env
set_value DOMAIN "$domain"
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
echo "Next: add the Mux keys (nano .env), then run ./deploy.sh"
