# SaaS Deployment Guide (Phase 5c)

LedgerSheet SaaS ko lagi tapai (operator) le kinne ra setup garne steps.
Code ready chha — domain/VPS kharid ra credentials tapai sanga matra baschhan.

## 1. Domain kinne (tapai garne)

- `.com.np` domain kinne (e.g. register.com.np / kunai pani accredited registrar bata)
- Name example: `ledgersheet.com.np` (available cha ki check garne)
- DNS ma A record: `@` → VPS IP, `www` → VPS IP

## 2. VPS kinne (tapai garne)

- Budget plan: India/Singapore region, ~USD 10–20/month (Hetzner, Contabo, Linode/Akamai, DigitalOcean madhye kunai)
- OS: Ubuntu 24.04, 1–2 GB RAM pugcha suru ma
- Server ma SSH key / password tapai sanga matra rakhne

## 3. Server setup (VPS ma ek choti)

```bash
# Node 22+ install (NodeSource) pachhi:
git clone <your-repo-url> ledgersheet
cd ledgersheet
bun install   # wa npm install
bun run build

# Environment file (.env) — VPS ma matra, kahilyai commit nagarne:
#   HOST=0.0.0.0
#   API_PORT=8787
#   LEDGERSHEET_DB=/var/lib/ledgersheet/ledgersheet.db
#   LEDGERSHEET_ADMIN_TOKEN=<lamsa random secret, tapai matra lai thaha>

# Production start (API + built frontend eutai process le serve garchha):
bun run start
```

Process manager ko rupma systemd service banाउनुहोस् taki server restart
bhayepachi pani app autostart hos (guide: `systemctl enable ledgersheet`).

## 4. HTTPS (Caddy — sabbhanda sajilo)

```bash
# Caddy install pachhi Caddyfile:
# ledgersheet.com.np {
#   reverse_proxy 127.0.0.1:8787
# }
systemctl reload caddy
```

Caddy le Let's Encrypt certificate automatic linchha. DNS propagated
bhaisakeko hunu parchha.

## 5. Subscription activation (manual, operator)

Pasal le NPR 999/month eSewa/Khalti bata tirera confirmed garepachi:

```bash
curl -X POST https://ledgersheet.com.np/api/admin/subscriptions/<shop-owner-id>/activate \
  -H "Content-Type: application/json" \
  -H "x-admin-token: <LEDGERSHEET_ADMIN_TOKEN>" \
  -d '{"days": 30}'
```

- Shop owner id: pasal ko `/api/auth/me` response ko `uid` (support sanga magne)
- Yearly plan ko lagi `days: 365`

## 6. Backup (daily)

Server process le afai daily snapshot linchha (`<db-dir>/backups/ledgersheet-YYYY-MM-DD.db`, 30 din retain) — yo pugcha. Off-site copy chahiyo bhane tyo folder lai arko thau ma sync garne cron thapna sakinchha:

```bash
# crontab -e — har din bihana 3 baje, 30 din snapshot:
0 3 * * * mkdir -p /var/backups/ledgersheet && cp /var/lib/ledgersheet/ledgersheet.db /var/backups/ledgersheet/ledgersheet-$(date +%F).db && find /var/backups/ledgersheet -mtime +30 -delete
```

Ahile ko localhost data VPS ma sardā: `ledgersheet.db` file copy garera
`LEDGERSHEET_DB` path ma rakhyo bhayo (migrations automatic chalchhan).

## Notes

- Subscription lock: 14-day trial sakiyepachi shop read-only huncha (GET
  kam garchha, write 403). Purana shops Phase 5c bhanda aghika `active`
  grandfathered chhan (end date nabhai lock hudaina).
- Custom store link: Settings → Store Link Name (`/shop?shop=<slug>`).
- Admin token kahilyai frontend/code ma halna mildaina — `.env` ma matra.
