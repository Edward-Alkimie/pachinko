# Deploying to Railway

Everything runs in **one Railway project**, built from this GitHub repo:

```
                       Railway project
 ┌───────────────────────────────────────────────────────────────────────┐
 │  web ──────────── Django: /api, /admin  +  the built game page at /    │ ◀── players (public URL)
 │   │                  (Dockerfile; WhiteNoise serves frontend/dist)     │
 │   ├──▶ Postgres      accounts, sessions                                │
 │   └──▶ physics-service   /wallet/verify (private network only)         │
 │                                                                        │
 │  operator ─┐  workers, always on (Dockerfile.node)                     │
 │  verifier ─┴──────────────────────────────────────────────────────────────▶ Sui testnet
 └───────────────────────────────────────────────────────────────────────┘
```

| File | Used by |
|---|---|
| `Dockerfile` | `web`: builds the page (Node) then runs Django with gunicorn; runs `migrate` on every start |
| `Dockerfile.node` | `physics-service`, `operator`, `verifier` (same image, different start command) |
| `railway/<service>.json` | each service's build + start settings (config as code) |
| `.dockerignore` | keeps `.env`, `node_modules`, the SQLite file etc. out of the images |

## Cost

Railway has a 30-day trial with $5 of credit. After that, five always-on services plus Postgres
need the **Hobby plan** ($5 / month including $5 of usage; more usage is billed). Check
railway.com/pricing for current terms.

## 1. Create the project

1. railway.com → **New Project** → **Deploy from GitHub repo** → pick this repo. That creates one
   service; you'll make four in total, all from the same repo.
2. **+ New → Database → PostgreSQL.** Keep its default name `Postgres`.
3. For each service: **Settings → Source** = this repo and the branch to deploy, then
   **Settings → Config-as-code → Railway config file** = the file below, and rename the service:

| Service name | Railway config file | Public URL? |
|---|---|---|
| `web` | `railway/web.json` | **Yes**: Settings → Networking → Generate Domain |
| `physics-service` | `railway/physics-service.json` | No |
| `operator` | `railway/operator.json` | No |
| `verifier` | `railway/verifier.json` | No |

Use exactly these service names: the variable references below (`${{physics-service.…}}`) use them.

## 2. Variables

Set these on each service (**Variables** tab → **Raw Editor**, paste, fill in). `${{…}}` are Railway
references and are filled in by Railway; type them as shown. Values are private to the server,
except `VITE_PACHINKO_DEPLOYMENT`, which ends up in the public page.

**`web`**
```
DJANGO_SECRET_KEY=<new random string: python3 -c "import secrets; print(secrets.token_urlsafe(50))">
DJANGO_DEBUG=false
DJANGO_ALLOWED_HOSTS=${{RAILWAY_PUBLIC_DOMAIN}},healthcheck.railway.app
DJANGO_CSRF_TRUSTED_ORIGINS=https://${{RAILWAY_PUBLIC_DOMAIN}}
DJANGO_NUM_PROXIES=1
POSTGRES_HOST=${{Postgres.PGHOST}}
POSTGRES_PORT=${{Postgres.PGPORT}}
POSTGRES_DB=${{Postgres.PGDATABASE}}
POSTGRES_USER=${{Postgres.PGUSER}}
POSTGRES_PASSWORD=${{Postgres.PGPASSWORD}}
PHYSICS_SERVICE_URL=http://${{physics-service.RAILWAY_PRIVATE_DOMAIN}}:8100
VITE_PACHINKO_DEPLOYMENT=kevin
```

**`physics-service`**
```
SUI_GRPC_URL=https://fullnode.testnet.sui.io:443
```

**`operator`**
```
PACHINKO_DEPLOYMENT=kevin
SUI_PRIVATE_KEY=<from your .env>
SUI_GRPC_URL=https://fullnode.testnet.sui.io:443
```

**`verifier`**
```
PACHINKO_DEPLOYMENT=kevin
VERIFIER_PRIVATE_KEYS=<from your .env>
SUI_GRPC_URL=https://fullnode.testnet.sui.io:443
```

Notes:
- `kevin` = a deployment file committed in `chain/src/deployments/`. `web`, `operator` and
  `verifier` must all use the **same** name, or bets are made on a House nobody settles.
- `VITE_PACHINKO_DEPLOYMENT` is read when the page is **built**: after changing it, redeploy `web`.
- The private keys go only on `operator` / `verifier`, never on `web`.
- Don't copy the whole `.env` with the Raw Editor: each service should get only what it needs.

## 3. Deploy

Push the branch. Railway builds and starts each service; later pushes redeploy automatically.
Then:

1. Open the `web` public URL: the board draws and a free round plays.
2. Register an account (checks Postgres + sessions).
3. Connect a wallet and play on-chain. The `operator` logs show the round being submitted, and the
   bet settles.

**Stop the operator and verifier on your own PC** once Railway's are running. Two operators on the
same deployment race to submit the same rounds.

## 4. Troubleshooting

| Symptom | Check |
|---|---|
| `web` deploy fails the health check | `DJANGO_ALLOWED_HOSTS` includes the domain and `healthcheck.railway.app`; `DJANGO_SECRET_KEY` is set |
| Login fails with a CSRF error | `DJANGO_CSRF_TRUSTED_ORIGINS` = `https://` + the public domain; `DJANGO_NUM_PROXIES=1` |
| "Play on-chain" off: *No deployment …* | `VITE_PACHINKO_DEPLOYMENT` on `web` matches a committed file; redeploy `web` after changing it |
| Bets never settle | `operator` running with the same `PACHINKO_DEPLOYMENT`; on-chain config version = the physics version (`pachinko-v0.3.0`) |
| Wallet linking fails | `PHYSICS_SERVICE_URL` on `web`; `physics-service` logs show `listening on :8100` |

## Run the images locally

```bash
docker build -t pachinko-web --build-arg VITE_PACHINKO_DEPLOYMENT=kevin .
docker run --rm -p 8000:8000 -e DJANGO_SECRET_KEY=dev -e DJANGO_ALLOWED_HOSTS=localhost pachinko-web
# → http://localhost:8000 (SQLite inside the container, so accounts are lost when it stops)

docker build -f Dockerfile.node -t pachinko-node .
docker run --rm -p 8100:8100 pachinko-node    # physics-service; curl localhost:8100/health
```
