# Deployment: one free server + Cloudflare (Step 21)

Bhavbol runs on **one Oracle Cloud "Always Free" server** (ARM, 2 CPUs, 12 GB memory). Docker
Compose runs everything on it: API, realtime chat, background worker, website, admin panel,
PostgreSQL + PostGIS, Redis, OpenSearch, MinIO (photos), Caddy (routing) and cloudflared.

**Cloudflare** sits in front: it gives HTTPS, caches photos and hides the server. The server
opens no web ports: `cloudflared` makes an outgoing **tunnel** to Cloudflare, and Cloudflare sends
visitors through it. Nightly backups can go to **Cloudflare R2**. The design decisions are in the
project brief, section 8.27.

| Address                     | What                                                   |
| --------------------------- | ------------------------------------------------------ |
| `https://bhavbol.com`       | Website, API (`/v1`), chat (`/socket.io`) and webhooks |
| `https://www.bhavbol.com`   | Redirects to `https://bhavbol.com`                     |
| `https://admin.bhavbol.com` | Admin panel                                            |
| `https://media.bhavbol.com` | Photos and uploads                                     |

The files are in `infra/prod/` and `infra/docker/`. The automatic deploy is
`.github/workflows/deploy.yml`. The `staging` branch runs on your own PC instead (section 13).

Already done: the domain `bhavbol.com` is bought (Hostinger) and its DNS is on Cloudflare (Free
plan).

---

## 1. Create the server (Oracle Cloud)

1. Sign up at <https://www.oracle.com/cloud/free/>. A card is needed only to check who you are;
   Always Free resources cost nothing. Pick **India South (Hyderabad)** or **India West
   (Mumbai)** as the home region. You cannot change it later.
2. Menu → **Compute → Instances → Create instance**:
   - Image: **Canonical Ubuntu 24.04**
   - Shape: **Ampere → VM.Standard.A1.Flex**, **2 OCPUs**, **12 GB** memory. This is the whole
     free allowance (Oracle lowered it from 4 OCPUs / 24 GB in 2026). Do not pick more: when the
     30-day trial ends, Oracle switches off servers that are bigger than the free allowance.
   - Networking: create a new virtual cloud network with a **public subnet**, and turn on
     **Assign a public IPv4 address** (needed for SSH only).
   - SSH keys: **Generate a key pair for me** → **Save private key**. Keep this file safe.
   - Boot volume: **200 GB**.
   - If you see "Out of capacity", try another availability domain, or try again later.
3. Write down the server's **Public IP address** (shown on the instance page).
4. Do **not** open ports 80 or 443. Only SSH (port 22, open by default) is needed.
5. Optional but recommended: upgrade the account to **Pay As You Go** (Billing). Always Free
   stays free, but Oracle can stop idle free-only servers.

## 2. Create the Cloudflare tunnel

1. Cloudflare dashboard → type **Tunnels** in the search box → open it. If it asks you to pick a
   Zero Trust plan, choose **Free** (it may ask for a card; Free costs nothing).
2. **Create a tunnel** → type **Cloudflared** → name it `bhavbol` → Save.
3. On "Install and run connectors", choose **Docker**. The page shows a command with
   `--token eyJ…`. Copy only the long token after `--token` (starts with `eyJ`). Keep it secret.
   You do not run that command; the server runs cloudflared for you.
4. Next → add the routes (called **Public hostnames** or **Published application routes**). Add
   four, all with the service URL **`http://caddy:80`** (type the `http://` too; screens that
   have a separate type box take type **HTTP** and URL `caddy:80`):

   | Subdomain | Domain        | Service URL       |
   | --------- | ------------- | ----------------- |
   | (empty)   | `bhavbol.com` | `http://caddy:80` |
   | `www`     | `bhavbol.com` | `http://caddy:80` |
   | `admin`   | `bhavbol.com` | `http://caddy:80` |
   | `media`   | `bhavbol.com` | `http://caddy:80` |

   Cloudflare creates the DNS records itself. If it says a record with that name already exists,
   open `bhavbol.com` → **DNS → Records**, delete that A, AAAA or CNAME record, and add the
   route again.

5. Cloudflare dashboard → `bhavbol.com` → **SSL/TLS → Edge Certificates** → turn on **Always
   Use HTTPS**.

## 3. Prepare the server

From Windows PowerShell on your PC (use your key file and IP):

```sh
ssh -i C:\Users\you\Downloads\ssh-key.key ubuntu@<server IP>
```

Then paste this on the server:

```sh
sudo apt-get update && sudo apt-get -y upgrade
# Docker (official install script)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
# OpenSearch needs this
echo 'vm.max_map_count=262144' | sudo tee /etc/sysctl.d/99-opensearch.conf
# A 4 GB swap file: a safety margin while a deploy builds the new version next to the running one
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swap.conf
sudo sysctl --system
exit
```

Log in again with the same `ssh` command, so the Docker permission takes effect.

## 4. Get the code

```sh
sudo mkdir -p /opt/bholtav && sudo chown ubuntu: /opt/bholtav
git clone https://github.com/vikrant48/Bholtav.git /opt/bholtav
cd /opt/bholtav && git checkout master
```

If the repository is made private later, give the server a read-only **deploy key** (GitHub →
repository → Settings → Deploy keys) and switch the remote to
`git@github.com:vikrant48/Bholtav.git`.

## 5. Settings

```sh
cd /opt/bholtav/infra/prod
./make-env.sh
```

It asks for the domain (press Enter for `bhavbol.com`) and the tunnel token from step 2 (the
token is not shown while you paste it), then creates `.env` with strong random passwords. Open it
(`nano .env`) and fill in the **Mux** keys (videos are required to sell):

- Mux dashboard → Settings → **Access tokens** → new token (Mux Video, read + write) →
  `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`.
- Mux dashboard → Settings → **Webhooks** → add `https://bhavbol.com/v1/webhooks/mux` → copy its
  signing secret → `MUX_WEBHOOK_SECRET`.

Save with Ctrl+O, Enter, Ctrl+X. Never share or commit `.env`.

**Keep a copy of `.env` somewhere safe off the server** (for example in your password manager:
`cat .env` and copy everything). To restore on a new server you need the same values; with a new
`ADMIN_MFA_ENCRYPTION_KEY` no admin can sign in to the restored database.

## 6. First start

```sh
./deploy.sh
```

The first run takes 15–30 minutes (it builds everything). It ends with `Version … is live`.
Then open <https://bhavbol.com>. In the Cloudflare **Tunnels** page the tunnel should show
**Healthy**.

Create the first admin, then sign in at <https://admin.bhavbol.com> and set up 2FA:

```sh
docker compose exec api node dist/cli/create-admin.js
```

## 7. Automatic deploys from GitHub

Every push to `master` runs CI. When CI passes, **Deploy** logs in to the server and runs
`deploy.sh <commit>`.

1. On your PC, make a key used only for deploys:
   `ssh-keygen -t ed25519 -f bhavbol-deploy -N '""'`
2. Add the public key to the server:
   `type bhavbol-deploy.pub | ssh -i <your key> ubuntu@<IP> "cat >> ~/.ssh/authorized_keys"`
3. Get the server's host key: `ssh-keyscan -t ed25519 <IP>` (copy the whole line).
4. GitHub → repository → **Settings → Environments → New environment** `production`.
5. GitHub → **Settings → Secrets and variables → Actions → New repository secret**:
   - `SSH_HOST`: the server IP
   - `SSH_USER`: `ubuntu`
   - `SSH_KEY`: everything in the `bhavbol-deploy` file
   - `SSH_KNOWN_HOSTS`: the line from step 3

Release flow: merge `dev` → `staging` → `master` and push. To deploy the newest `master` by
hand: GitHub → Actions → Deploy → **Run workflow** (master).

If a new version does not become healthy, `deploy.sh` starts the previous version again (its code,
image and compose file; `.env` is not changed back) and fails. Database migrations are not undone,
so each migration must keep working with the previous version of the app. The same holds for a
new image of PostgreSQL, Redis, OpenSearch or MinIO: a rollback keeps the newer one running. If
the Caddyfile check or the build fails, nothing is started and the running version stays. After a
good deploy it reloads Caddy, so `Caddyfile` changes take effect.

`deploy.sh` refuses a commit older than the live version (for example an old GitHub run started
again). To undo a release, revert it on `master` and push.

`./deploy.sh` on the server, without a commit, rebuilds and restarts the version that is already
running (use it after editing `.env`). It skips the database migrations (they ran when that
version was deployed). If it fails, nothing older is started: fix the problem (usually a value in
`.env`) and run it again.

A deploy keeps going on the server even if the GitHub run is cancelled or loses its connection;
its output is in `infra/prod/deploy.log`. Only one deploy runs at a time.

## 8. Backups

### Turn on off-site backups (Cloudflare R2, optional but recommended)

1. Cloudflare dashboard → **R2 Object Storage**. Cloudflare asks for a payment method once; the
   first 10 GB are free.
2. **Create bucket** → name `bhavbol-backups` → Create. Keep it private (no public access).
3. R2 → **Manage API tokens** → **Create API token** → permission **Object Read & Write** →
   only bucket `bhavbol-backups` → Create. Copy the **Access Key ID** and **Secret Access Key**
   (shown once). The **Account ID** is on the R2 overview page.
4. On the server, `nano /opt/bholtav/infra/prod/.env` and fill `R2_ACCOUNT_ID`,
   `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (`R2_BUCKET` is already `bhavbol-backups`). Update
   your off-server copy of `.env` too.

### Turn on the nightly backup

`crontab -e` and add:

```
30 2 * * * /opt/bholtav/infra/prod/backup.sh >> /home/ubuntu/backup.log 2>&1
```

Every night it:

- saves the database to `infra/prod/backups/` (the newest 7 are kept on the server);
- if R2 is set: copies that file to R2 (`db/`, kept 30 days there) and copies new photos to R2
  (`media/`).

Listing videos are not in this backup: they are stored only at Mux.

Try it once by hand: `./backup.sh`, then look at the bucket in the Cloudflare dashboard.

### Restore the database

From a file on the server (this replaces the whole database):

```sh
cd /opt/bholtav/infra/prod
docker compose stop api worker realtime web admin
docker compose exec -T postgres dropdb -U bholtav --force bholtav
docker compose exec -T postgres createdb -U bholtav bholtav
docker compose exec -T postgres pg_restore -U bholtav -d bholtav < backups/<file>.dump
docker compose run --rm migrate
docker compose start api worker realtime web admin
docker compose exec worker node dist/search/reindex.cli.js
```

`migrate` adds the database changes made after the backup was taken. If it says an applied
migration does not match the migration files, a deploy was rolled back since then and the
database is ahead of the running version: that is fine, run the last two commands anyway. The
last command rebuilds search (search, the home feed and sitemaps come from it).

### Move to a new server

Never run the old and the new server at the same time: both would use the same tunnel and both
would handle payments.

1. If the old server still works, take a last backup there and stop it completely (this needs
   R2):

   ```sh
   cd /opt/bholtav/infra/prod
   docker compose stop cloudflared api worker realtime web admin
   ./backup.sh
   docker compose down
   crontab -r
   ```

   If the old server is lost, the newest nightly backup in R2 is used instead.

2. Do steps 1, 3 and 4 on the new server. Skip step 2: the tunnel stays the same, and its token is
   in your saved `.env`.
3. Put your saved copy of `.env` in `/opt/bholtav/infra/prod/.env` (instead of running
   `make-env.sh`). If it has no R2 keys, make a new R2 API token (section 8, step 3) and fill
   `R2_*` first.
4. Restore the database and the photos before the site starts on the new server (the first `up`
   builds the database image, which takes a few minutes):

   ```sh
   cd /opt/bholtav/infra/prod
   mkdir -p backups restore
   docker compose --profile tools run --rm backup lsf r2:bhavbol-backups/db/
   docker compose --profile tools run --rm -v "$PWD/restore:/restore" backup copy r2:bhavbol-backups/db/<newest file>.dump /restore/
   docker compose up -d --wait postgres minio
   docker compose exec -T postgres pg_restore -U bholtav -d bholtav < restore/<newest file>.dump
   docker compose --profile tools run --rm backup copy --metadata r2:bhavbol-backups/media/ minio:bhavbol-media
   ```

5. Run `./deploy.sh`. It adds the database changes made after the backup and starts everything.
   Then rebuild search: `docker compose exec worker node dist/search/reindex.cli.js`.
6. Redo step 7 for the new server: add the deploy key to its `authorized_keys` (7.2), and change
   the `SSH_HOST` and `SSH_KNOWN_HOSTS` secrets (7.3 and 7.5).
7. Add the nightly backup line again (`crontab -e`, above).

### Restore photos from R2

```sh
docker compose --profile tools run --rm backup copy --metadata r2:bhavbol-backups/media/ minio:bhavbol-media
```

## 9. Everyday commands (in `/opt/bholtav/infra/prod`)

| What                         | Command                                                      |
| ---------------------------- | ------------------------------------------------------------ |
| What is running              | `docker compose ps`                                          |
| Logs of one service          | `docker compose logs -f --tail 100 api`                      |
| Tunnel logs                  | `docker compose logs -f --tail 100 cloudflared`              |
| Restart after editing `.env` | `./deploy.sh`                                                |
| Output of the last deploy    | `cat deploy.log`                                             |
| Rebuild the search index     | `docker compose exec worker node dist/search/reindex.cli.js` |
| Database shell               | `docker compose exec postgres psql -U bholtav`               |
| Disk space                   | `df -h` and `docker system df`                               |

## 10. Turning things on later

After each change to `.env`, update your off-server copy too.

- **Phone sign-in:** register with MSG91 and DLT. Then in `.env` set `SMS_PROVIDER=msg91`, fill
  `MSG91_AUTH_KEY` and `MSG91_OTP_TEMPLATE_ID`, set `PHONE_SIGN_IN=true`, and run
  `./deploy.sh`. Build the mobile app with `EXPO_PUBLIC_PHONE_SIGN_IN=true`.
- **Emails ("Forgot password?"):** at resend.com, sign up (free plan: 100 emails a day) →
  **Domains → Add domain** `bhavbol.com` (choose the automatic Cloudflare setup, or add the DNS
  records it shows in Cloudflare → DNS) and wait until it says **Verified** → **API Keys → Create
  API key** with **Sending access**. In `.env` set `EMAIL_PROVIDER=resend` and
  `RESEND_API_KEY=<the key>` (`EMAIL_FROM_ADDRESS` is already `no-reply@bhavbol.com`), then run
  `./deploy.sh`. Until then "Forgot password?" says it is not available; everything else works.
- **Google sign-in:** fill `GOOGLE_WEB_CLIENT_ID` and `GOOGLE_CLIENT_IDS`, then `./deploy.sh`.
- **Secure Pay:** fill the Razorpay keys (test keys first) and set the Razorpay webhook to
  `https://bhavbol.com/v1/webhooks/razorpay`, then `./deploy.sh`.
- **Another domain:** add it to Cloudflare, add the four tunnel routes for it (step 2), set
  `DOMAIN` in `.env`, run `./deploy.sh`, then rebuild search
  (`docker compose exec worker node dist/search/reindex.cli.js`, it keeps full photo addresses),
  update the Mux and Razorpay webhook URLs, and rebuild the mobile app.
- **Photo NSFW check:** needs an AWS account (Rekognition). This is not wired for this server yet;
  see the open items in the brief, 8.27.

## 11. Mobile app

The store build is Step 24. To try the phone app against the server now, set these in
`apps/mobile/.env` and restart Expo:

```
EXPO_PUBLIC_API_URL=https://bhavbol.com
EXPO_PUBLIC_SITE_URL=https://bhavbol.com
EXPO_PUBLIC_REALTIME_URL=https://bhavbol.com
EXPO_PUBLIC_PHONE_SIGN_IN=false
```

## 12. Domain renewal

`bhavbol.com` renews automatically at Hostinger on 2027-12-24 at their regular price. Before
then, consider moving it to Cloudflare Registrar (it charges the registry price). If
`bhavbol.online` or `bhavbol.org` were registered with the bundle and you do not need them, turn
off their auto-renew in Hostinger.

## 13. Staging on your PC

The `staging` branch runs on your own Windows PC with Docker Desktop, from the same compose file
as production but as a separate Docker project (`bholtav-staging`) with its own database, photos,
secrets and Cloudflare tunnel. It costs nothing, and it is online only while the PC is on and
Docker Desktop runs (Docker Desktop → Settings → General → **Start Docker Desktop when you sign
in**; the containers then start again by themselves).

| Address                             | What                                                   |
| ----------------------------------- | ------------------------------------------------------ |
| `https://staging.bhavbol.com`       | Website, API (`/v1`), chat (`/socket.io`) and webhooks |
| `https://staging-admin.bhavbol.com` | Admin panel                                            |
| `https://staging-media.bhavbol.com` | Photos and uploads                                     |

The names are one level below `bhavbol.com` because Cloudflare's free certificate covers only
that level (`admin.staging.bhavbol.com` would get no HTTPS). It uses about 3 GB of Docker's
memory; if the PC runs short, stop the dev services (`pnpm services:down`) while staging runs.

Use a separate folder, never `D:\bholtav`: `deploy.sh` switches its own folder to the commit it
deploys. All commands below are for **Git Bash**.

1. **Tunnel:** Cloudflare → **Tunnels** → **Create a tunnel** → **Cloudflared** → name
   `bhavbol-staging` → **Docker** → copy the token after `--token` (starts with `eyJ`) into a
   private text file. Keep that page open: its **Continue** button works once step 4 has started
   the tunnel.
2. **Code:**

   ```sh
   git clone --branch staging https://github.com/vikrant48/Bholtav.git /d/bhavbol-staging
   cd /d/bhavbol-staging/infra/prod
   ```

3. **Settings:** `./make-env.sh --staging` (Enter for `bhavbol.com`, then paste the staging
   tunnel token). It writes `.env` with new random secrets, the staging host names, the project
   name, `DEPLOY_BRANCH=staging` and smaller memory sizes.
4. **Start:** `./deploy.sh latest` (the first build takes 15–30 minutes).
5. **Routes:** on the tunnel page click **Continue** and add three routes, each with the service
   URL `http://caddy:80`: `staging`, `staging-admin` and `staging-media` on `bhavbol.com`.
6. **Lock it (only you):** Cloudflare → **Zero Trust** (Cloudflare One). The first time, it asks
   you to set it up: pick a team name (any name; your login page becomes
   `<team>.cloudflareaccess.com`) and the **Free** plan. Then **Access controls → Applications →
   Create new application → Self-hosted and private**, and create two applications, each with a
   new policy:
   - `Bhavbol staging`: hostnames `staging.bhavbol.com` and `staging-admin.bhavbol.com`; policy
     **Allow**, include **Emails** = your email address.
   - `Bhavbol staging API`: hostname `staging.bhavbol.com` with path `v1`, and again with path
     `socket.io`; policy **Bypass**, include **Everyone** (webhooks and the mobile app cannot sign
     in to Cloudflare; the API checks its own sign-in).

   `staging-media.bhavbol.com` stays open: it serves only exact photo names and signed uploads.
   Opening the website or the admin panel now first asks for your email and a code Cloudflare
   sends to it.

7. **First admin:** `docker compose exec api node dist/cli/create-admin.js`. If you already
   signed up on the staging website with that email, it makes that account an admin and keeps
   its password (it asks for a password only for a new account).
8. **Videos (needed to post items, since every listing needs a video):** in Mux create a separate
   environment (for example `Staging`), make an access token (Mux Video, read + write) and a
   webhook to `https://staging.bhavbol.com/v1/webhooks/mux` there, fill the three `MUX_` lines in
   `.env`, then run `./deploy.sh`.
9. **Emails (optional):** as in section 10, with its own Resend API key; the `bhavbol.com` domain
   verified once covers staging too. Add `EMAIL_PROVIDER=resend`, `RESEND_API_KEY=…` and
   `EMAIL_FROM_ADDRESS=no-reply@bhavbol.com` to `.env` (a `.env` made before 2026-12-26 has no
   email lines yet), then run `./deploy.sh`.

**Update staging** after merging into `staging` on GitHub:
`cd /d/bhavbol-staging/infra/prod && ./deploy.sh latest`. Stop it with `docker compose stop`,
start it again with `docker compose start`. `docker compose down -v` removes it with all its data.

The mobile app can use staging too: set the `EXPO_PUBLIC_*` addresses of section 11 to
`https://staging.bhavbol.com` (the `/v1` and `/socket.io` paths are not locked).
