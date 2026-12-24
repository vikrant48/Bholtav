# Production PostgreSQL 16 + PostGIS for the single-server setup (Step 21, docs/DEPLOYMENT.md).
# The postgis/postgis image used locally is published for amd64 only, and the server is an ARM
# (aarch64) machine, so PostGIS is installed from the PostgreSQL apt repository that the official
# image already uses. The migrations create the extensions (postgis, citext) themselves.
FROM postgres:16-bookworm@sha256:13549a9e842d6c688c77087e518976f54fa998fb961eeb642e9f86ff0af27caa

RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-16-postgis-3 \
  && rm -rf /var/lib/apt/lists/*
