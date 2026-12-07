# PUPSJ HUB — Ubuntu Server Deployment

Deploys PUPSJ HUB to an Ubuntu PC as a public website with HTTPS. The PC is **CPU-only (no GPU)** and starts with an **empty database**.

| Component | How it runs | Port |
|---|---|---|
| Node.js web server | systemd service `pupsj-web` | 127.0.0.1:3000 (internal) |
| Python AI sidecar (FastAPI, CPU PyTorch) | systemd service `pupsj-ai` | 127.0.0.1:8001 (internal) |
| MySQL 8 | `mysql` service | 127.0.0.1:3306 (internal) |
| Caddy (auto Let's Encrypt HTTPS) | `caddy` service | **80, 443 (public)** |

## Requirements

- **Ubuntu Server/Desktop 24.04 LTS** (recommended — it ships Python 3.12, which every pinned AI package supports)
- 4+ CPU cores, **8 GB RAM** (4 GB minimum), ~15 GB free disk
- A **domain name** whose DNS you control
- A **public IP**, with router/firewall **port-forwarding of TCP 80 and 443** to this PC

> **Does your ISP give you a public IP?** Many home/campus connections are behind CGNAT, so port-forwarding won't work. Check your router's WAN IP against https://ifconfig.me — if they differ, see [No public IP? Use Cloudflare Tunnel](#no-public-ip-use-cloudflare-tunnel).

## 1. Point the domain at the server

At your DNS provider, create:

```
Type  Name              Value
A     hub (or @)        <your public IPv4>
```

Wait until `ping hub.yourdomain.com` resolves to that IP. **Caddy can't get the HTTPS certificate until DNS is correct.**

## 2. Get the code

```bash
sudo apt update && sudo apt install -y git
sudo mkdir -p /opt/pupsj
sudo git clone -b deploy/ubuntu https://github.com/Chrono-s/pupsj-hub-final.git /opt/pupsj/app
```

For a private repo, use a GitHub Personal Access Token as the password, or set up a deploy key.

## 3. Run the installer

```bash
cd /opt/pupsj/app
sudo bash deploy/ubuntu/install.sh
```

The installer asks for:
1. **Domain**, e.g. `hub.pupsj.edu.ph`
2. **Superadmin email**
3. **Superadmin password** (at least 10 characters; no spaces, quotes, `\`, `` ` ``, `|` or `#`)

Then it does the following on its own (about 10–20 min, mostly downloads):
- installs Node.js 24, Python venv tools, MySQL 8 and Caddy
- creates the `pupsj` system user and `/srv/pupsj/{uploads,backups}`
- creates the `pupsj_hub` database and a dedicated `pupsj` DB user with a random password
- writes `.env` with random JWT, session and sidecar secrets (`chmod 600`)
- runs `npm ci --omit=dev`
- creates `ai/.venv` with **CPU-only PyTorch**, which avoids the ~2.5 GB CUDA download
- downloads the embedding model (`paraphrase-multilingual-MiniLM-L12-v2`) and the vision model (`clip-ViT-B-32`) once, then runs them offline
- runs `seed.js` to create the schema and superadmin (**only if the database is empty**), then removes the admin password from `.env`
- installs and enables the systemd services, Caddy, the ufw firewall and the nightly backup cron

Optional: `sudo bash deploy/ubuntu/install.sh --with-ollama` also installs a local `llama3.2:1b` as an offline fallback in case the Gemini and Groq APIs are unreachable. On CPU it's slow, but it works.

## 4. Fill in API keys and email

```bash
sudo nano /opt/pupsj/app/.env
```

Set these:
- `EMAIL_USER`, `EMAIL_PASS` — Gmail **App Password**. Production needs this for verification and password-reset emails.
- `GEMINI_API_KEY`, `GROQ_API_KEY` — the chatbot LLMs

Then restart:

```bash
sudo bash deploy/ubuntu/start.sh restart
```

## 5. Verify

```bash
sudo bash deploy/ubuntu/start.sh status
```

- [ ] `pupsj-web`, `pupsj-ai` and `caddy` are all **active (running)**
- [ ] AI health returns `200`. The first start can take 1–2 min while models load on the CPU.
- [ ] `https://your-domain` loads with a valid padlock
- [ ] Log in with the superadmin account
- [ ] Upload a file; it should appear under `/srv/pupsj/uploads`
- [ ] Ask the chatbot a question
- [ ] Reboot the PC: `sudo reboot`. Everything should come back by itself.
- [ ] Test a backup: `sudo -u pupsj bash -c 'cd /opt/pupsj/app && node scripts/backup-db.js'`

## Day-to-day commands

| Task | Command |
|---|---|
| Status + health | `sudo bash deploy/ubuntu/start.sh status` |
| Restart (after editing `.env`) | `sudo bash deploy/ubuntu/start.sh restart` |
| Live logs | `sudo bash deploy/ubuntu/start.sh logs` |
| Stop | `sudo bash deploy/ubuntu/stop.sh` |
| Stop + disable auto-start | `sudo bash deploy/ubuntu/stop.sh --disable` |
| Update to latest code | `sudo bash deploy/ubuntu/update.sh` (backs up the DB first) |
| Manual DB backup | `sudo -u pupsj bash -c 'cd /opt/pupsj/app && node scripts/backup-db.js'` |
| Restore a backup | `gunzip -c /srv/pupsj/backups/backup_*.sql.gz \| mysql -u pupsj -p pupsj_hub` |
| Caddy logs | `sudo tail -f /var/log/caddy/pupsj-access.log` |

## File layout on the server

```
/opt/pupsj/app/                 code (this repo), .env
/opt/pupsj/app/ai/.venv/        Python venv (CPU torch)
/opt/pupsj/.cache/huggingface/  downloaded ML models
/srv/pupsj/uploads/             user uploads   (UPLOAD_DIR)
/srv/pupsj/backups/             nightly .sql.gz (BACKUP_DIR, 14-day retention)
/etc/systemd/system/pupsj-*.service
/etc/caddy/Caddyfile
/etc/cron.d/pupsj-backup
```

> ⚠️ **Never run `npm run seed` on a live server.** `database/schema.sql` contains `DROP TABLE` statements and will wipe all data.

## Security notes

- Only ports 22, 80 and 443 are open (`ufw`). Node, the AI sidecar and MySQL listen on localhost only.
- `NODE_ENV=production` makes the app force HTTPS. Caddy sends `X-Forwarded-Proto`, and `TRUST_PROXY_HOPS=loopback` tells the app to trust it.
- Back up `/srv/pupsj/backups` and `/srv/pupsj/uploads` to another machine or cloud storage regularly. A backup on the same disk won't survive a disk failure.
- Recommended: SSH keys only (`PasswordAuthentication no`), plus `sudo apt install unattended-upgrades`.

## No public IP? Use Cloudflare Tunnel

If you can't port-forward (CGNAT or a locked campus network), use a Cloudflare Tunnel. It needs no open ports:

1. Add your domain to Cloudflare (free plan).
2. Install `cloudflared`: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/get-started/
3. Create a tunnel whose public hostname `hub.yourdomain.com` points to `http://localhost:3000`.
4. In `.env` set `TRUST_CF_HEADER=true` and restart. Cloudflare handles HTTPS; Caddy can be disabled (`sudo systemctl disable --now caddy`), and you can remove ports 80/443 from ufw.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Browser shows a certificate error | DNS isn't pointing here yet, or ports 80/443 aren't forwarded. Check `journalctl -u caddy -n 50`. |
| Redirect loop / "too many redirects" | You're behind Cloudflare with SSL mode "Flexible". Set it to **Full (strict)**. |
| `pupsj-ai` keeps restarting | `journalctl -u pupsj-ai -n 100`. Usually low RAM, or models missing from `/opt/pupsj/.cache/huggingface` (re-run the installer). |
| Chatbot answers with fallback text only | API keys missing in `.env`, or the AI sidecar is still loading. |
| Emails not sending | Use a Gmail App Password, not the account password. Check `journalctl -u pupsj-web`. |
| Backup fails with "PROCESS privilege" | `sudo mysql -e "GRANT PROCESS ON *.* TO 'pupsj'@'localhost';"` |
