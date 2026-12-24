#!/usr/bin/env bash
# Backups (docs/DEPLOYMENT.md, "Backups"): ./backup.sh   (runs daily from cron)
#
# 1. Writes backups/bhavbol-<UTC time>.dump (pg_dump custom format) and keeps the newest 7 here.
# 2. If the R2 settings are in .env: copies the new dump to Cloudflare R2 (db/, copies older than
#    30 days are deleted there) and copies new photos from MinIO to R2 (media/), with their
#    Cache-Control (--metadata), so restored private chat photos stay uncached. Photos are only
#    ever added there, never deleted, so a mistake here cannot remove them.
#    Listing videos are not here: they are stored only at Mux.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

umask 077
mkdir -p backups
if [[ ! -w backups ]]; then
  echo "Cannot write to $(pwd)/backups (Docker made it as root?): sudo chown $(id -un): backups" >&2
  exit 1
fi
file="bhavbol-$(date -u +%Y%m%d-%H%M%S).dump"
docker compose exec -T postgres pg_dump -U bholtav -d bholtav --format=custom > "backups/$file.part"
mv "backups/$file.part" "backups/$file"
ls -1t backups/bhavbol-*.dump | tail -n +8 | xargs -r rm --
echo "Saved backups/$file"

r2_setting() { grep -E "^$1=" .env | head -n 1 | cut -d= -f2- || true; }
bucket="$(r2_setting R2_BUCKET)"
if [[ -z "$(r2_setting R2_ACCOUNT_ID)" || -z "$(r2_setting R2_ACCESS_KEY_ID)" || -z "$bucket" ]]; then
  echo "R2 is not set up in .env: the backup stays on this server only."
  exit 0
fi

rclone() { docker compose --profile tools run --rm -T backup "$@"; }
rclone copy "/backups/$file" "r2:$bucket/db/"
rclone delete --min-age 30d "r2:$bucket/db/"
rclone copy --fast-list --metadata "minio:bhavbol-media" "r2:$bucket/media/"
echo "Copied the database backup and new photos to R2 ($bucket)."
