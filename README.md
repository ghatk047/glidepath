# Glidepath

**Live:** https://glidepath.wafflebot.us (signed in through Cloudflare Access with a one-time code to an allowed email domain)

Glidepath is a multi-tenant what-if app for cutting enterprise IT costs. Move a lever, and every number follows. Solvers find the cheapest path to the savings bar, and the risk and odds are shown alongside. American Airlines (AA) was the first tenant. BP and United Airlines are sample tenants, and anyone allowed in can build their own company through a step-by-step wizard.

The architecture is strictly three-tier:
- Tier 1: a React SPA.
- Tier 2: a TypeScript logic service and worker, holding every formula, solver and AI step.
- Tier 3: Postgres 16 with row-level security.

All data lives in the back end.

- Repo guide: `CLAUDE.md`
- Architecture: `docs/architecture/README.md` · ADRs: `docs/adr/`
- Backlog: `docs/backlog/` (milestone M6 is the latest wave: `NXT`, `ONB`, `POP`, `SCN`, `TEN`, `QNT`, `BMK`)

## Features

- **Landing and company picker.** `/` always opens the landing page. Signed-in people see a card for each company they can open, plus a **Create your own** card.
- **Create your own company.** A TurboTax-style wizard asks for client type, name, industry (auto-detected), IT footprint and team invites. Before Create, it shows an estimate of time, tokens and API-equivalent cost; the estimate is informational and never blocks. A brewing screen then shows each build step and an estimated time left. The company's model data is drafted by AI in the background.
- **Self sign-up without passwords.** Cloudflare Access signs people in with a one-time code. The first time, they enter their name once at `/register`, and admins see a **People** list with when each person signed up and was last seen.
- **Company access by email domain.** Rules in the database map an email domain to companies: for example, `gmail.com` and `infosys.com` see every company, `bp.com` sees BP, and `united.com` sees United. Admins (`PLATFORM_ADMIN_EMAILS`) edit the rules at `/admin/access`. Tenants share one database and are isolated by row-level security. Each tenant's data can be exported and imported as a bundle.
- **What-if cockpit and modules.** The app has 15 modules, including Cockpit, Build, Baseline, Levers, VPs, Path, Sourcing, Plan, Market and Excel. Every card can pop out full screen.
- **Scenario builder.** Build custom scenarios from lever intensities and phasing, compare them and save them.
- **Quant lab.** Transparent quant-style solvers: a CVaR efficient frontier, Sobol sensitivity, and a live run tape showing each iteration.
- **Benchmarks.** A shared snapshot of 103 market benchmarks, such as cloud compute prices and IT salaries, each with its source and date. Each tenant can override them.
- **Feedback.** A Feedback button opens the UAT form (Tally) with the person's name, email, company and current page filled in, with no Tally login. It is configured through `FEEDBACK_FORM_URL` and `FEEDBACK_TENANT_LABELS`.

## AI: Claude Code on your Claude plan

Company builds run through the Claude Code CLI inside the worker container, which is the default `AI_PROVIDER=claude-cli`. Usage counts against the owner's Claude plan, with no API key and no per-call billing. One-time setup on the host:

```sh
claude setup-token          # prints a Claude sign-in token for your plan (not an API key)
```

Then, in `.env`, set `CLAUDE_CODE_OAUTH_TOKEN=<token>` and leave `GENERATE_FIXTURE=` blank, and restart the worker with `docker compose up -d worker logic`. The worker needs this token because the CLI on macOS keeps its login in the Keychain, which a container can't read.

With `GENERATE_FIXTURE=1`, new companies are built from recorded sample drafts (BP, United Airlines or a fictional energy company, picked by name). This uses no AI and finishes in seconds.

OpenRouter (`AI_PROVIDER=openrouter`) and the Anthropic API (`AI_PROVIDER=anthropic`) remain as alternatives.

## Public deployment

The live site runs the Compose stack on a Mac. It is exposed through a Cloudflare Tunnel (a `cloudflared` container on the `edge` network) behind a Cloudflare Access application. Tier 2 verifies the Access JWT (`CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`) and opens a session for that email. See `ops/README.md` for "Public demo (Cloudflare)", backups (`ops/backup.sh`) and the separate local review stack (`ops/next.sh`, https://localhost:8443).

## Running locally

Needs Docker Desktop (Apple Silicon or Intel) with 4 CPUs and 8 GB RAM for Docker. Everything runs from `docker-compose.yml`; settings come only from `.env`.

1. Copy the settings and fill the empty secrets:

   ```sh
   cp .env.example .env
   # generate every empty secret (letters and digits only: they go into the DB URLs)
   perl -pi -e 's{^(POSTGRES_PASSWORD|OWNER_DB_PASSWORD|APP_DB_PASSWORD|AUTH_SECRET)=$}{my $r = qx(openssl rand -hex 24); chomp $r; "$1=$r"}e' .env
   ```

   For AI-built companies add `CLAUDE_CODE_OAUTH_TOKEN` (see "AI" above), or set `GENERATE_FIXTURE=1` to use the recorded sample drafts. Every other setting has a working default.

2. Start the stack:

   ```sh
   docker compose up -d
   ```

   `migrate` creates the schema and loads the AA seed, then `logic`, `worker` and `web` start. `docker compose ps` shows progress, and `docker compose logs -f logic` shows the API log.

3. Open https://localhost. Caddy serves it with its own local certificate authority, so the browser warns until you trust that CA once:

   ```sh
   docker compose cp web:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
   sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ./caddy-root.crt
   ```

   Magic-link emails land in mailpit at http://localhost:8025. Mailpit is in the `dev` profile, which `COMPOSE_PROFILES=dev` in `.env` turns on.

Stop with `docker compose down`. Your data stays in the `pgdata` volume. `docker compose down -v` also deletes the data, so the next `up` seeds from scratch.

What runs where: `web` (tier 1) is only on the `edge` network. `db` (tier 3) is only on the internal `data` network. `logic` joins both, and `worker` joins `data` and `egress` (for Claude). Only `web` (80/443) and mailpit (8025) publish ports. Both bind to 127.0.0.1, and `WEB_BIND_ADDRESS` changes this for web.

### Daily development with hot reload

```sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

`docker-compose.dev.yml` runs the web tier on the Vite dev server (http://localhost:5173, HMR) and `logic` and `worker` under `tsx watch`, all from bind mounts of this checkout, so a saved file reloads in the container. Dependencies install into named volumes (`devnm-*`), never into the host's `node_modules`. `migrate` still runs from the `glidepath/logic` image, so build it once first (`docker compose build migrate`).

Published ports are all bound to 127.0.0.1: Postgres on 5432 (for psql or a GUI) and mailpit on http://localhost:8025, which starts without `COMPOSE_PROFILES=dev`.

### Using Neon (or another managed Postgres) instead of the local db

Tier 2 reads the database only from `DATABASE_URL` and `DATABASE_URL_MIGRATE`, and TLS comes from the URL. To switch:

1. Create the roles `glidepath_owner` and `glidepath_app` in Neon.
2. In `.env`, set `DATABASE_URL=postgresql://glidepath_app:<password>@<pooled-host>/glidepath?sslmode=require` and `DATABASE_URL_MIGRATE=postgresql://glidepath_owner:<password>@<direct-host>/glidepath?sslmode=require`.
3. Start with the Neon override. It leaves out the `db` container and lets `migrate` reach the internet:

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.neon.yml up -d
   ```

   Or uncomment `COMPOSE_FILE=docker-compose.yml:docker-compose.neon.yml` in `.env` and keep using plain `docker compose up -d`. `POSTGRES_PASSWORD`, `OWNER_DB_PASSWORD` and `APP_DB_PASSWORD` are then unused.
