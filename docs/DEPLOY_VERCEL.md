# Deploying the frontend to Vercel

Vercel hosts only the **web page** (`frontend/`, a static Vite build). It does not run the Django
backend, the physics-service, the operator or the verifiers. Those run on a server you control.

```
Vercel (static page)  ──►  Sui testnet         wallet bets, on-chain rounds   (works with no backend)
        │
        └── /api/* ───►  Django backend        accounts, wallet ↔ username     (optional, see §4)

Your server: operator + verifier (npm run operator / npm run verifier) settle the on-chain rounds.
```

## 1. Project settings

Import the Git repo in Vercel and leave Root Directory empty. The build settings are in
[`vercel.json`](../vercel.json) at the repo root, which Vercel reads on every deploy:

| Setting | Value |
|---|---|
| Root Directory | *(leave empty: the repo root)* |
| Framework Preset | Vite |
| Install Command | `npm ci` |
| Build Command | `npm run build -w frontend` |
| Output Directory | `frontend/dist` |

Why the repo root and not `frontend/`: the page imports the workspace packages `@pachinko/physics`
and `@pachinko/chain` and bundles `chain/src/deployments/*.json`. All of them live outside
`frontend/`, and `npm ci` at the root links them up.

The bundle is about 4 MB (1.5 MB gzipped). Vite prints a "chunks larger than 500 kB" warning. That
warning is expected and does not fail the build.

## 2. Environment variables

Vite copies every `VITE_*` value **into the public JavaScript**, so anyone can read it. Add only the
variables below, one by one. **Do not use "Import .env"**: it would upload the private keys and the
Django secret too.

| Key | Value | Needed? |
|---|---|---|
| `VITE_PACHINKO_DEPLOYMENT` | the name of a file in `chain/src/deployments/` without `.json`, e.g. `kevin` | Yes, for "Play on-chain" |
| `VITE_API_URL` | full URL of the backend API | No. Leave unset and use the rewrite in §4 instead |

- Environments: **Production and Preview**.
- Leave the "sensitive" lock off. These values are public anyway.
- A name with no matching committed file (e.g. `official` before `official.json` exists) does not
  break the build. The page loads with on-chain play turned off and shows
  *No deployment "official"*. To add a deployment, see §5.
- Changing a variable only takes effect after a **redeploy**, because Vite reads the values at build
  time.

### Never put these on Vercel

`SUI_PRIVATE_KEY`, `VERIFIER_PRIVATE_KEYS`, `OPERATOR_PRIVATE_KEY`, `DJANGO_SECRET_KEY`,
`POSTGRES_*`, `DJANGO_*`, `PHYSICS_SERVICE_*`, `BACKEND_URL`, `SUI_GRAPHQL_URL`, `SUI_GRPC_URL`,
`PACHINKO_DEPLOYMENT`, `PACHINKO_*`. These are server-side settings. The private keys control
testnet funds.

## 3. What works without a backend

| Works | Needs the Django backend (§4) |
|---|---|
| The board and free local rounds | Register / log in |
| Play on-chain with a Sui wallet | Linking a wallet to a username (the Banzuke shows addresses instead) |
| Verify a round in the browser | |

Without a backend, the account calls go to `<site>/api/...` and fail. The page then behaves as if
no one is logged in.

On-chain rounds only settle when the operator and the verifiers are running for **the same
deployment** as `VITE_PACHINKO_DEPLOYMENT`, with the on-chain config version matching the physics
(`pachinko-v0.3.0`). Otherwise bets sit unsettled.

## 4. Adding the backend later

Host Django somewhere (Render, Railway, Fly.io, a VPS…), then add a `rewrites` entry to the
repo-root `vercel.json`:

```json
"rewrites": [{ "source": "/api/:path*", "destination": "https://YOUR-BACKEND/api/:path*" }]
```

Vercel forwards `/api/*` to Django, so the browser sees a single site. Session and CSRF cookies keep
working, and `VITE_API_URL` stays unset. On the backend, set:

```
DJANGO_ALLOWED_HOSTS=YOUR-BACKEND-HOST
DJANGO_CSRF_TRUSTED_ORIGINS=https://YOUR-SITE.vercel.app
DJANGO_NUM_PROXIES=1
DJANGO_DEBUG=false
```

(Alternative: set `VITE_API_URL` to the backend URL instead of using a rewrite. The page and the API
are then on different sites, so Django needs CORS with credentials and `SameSite=None; Secure`
cookies. That is more setup, so prefer the rewrite.)

## 5. Using a different deployment name

The page can only play on a deployment whose file is **committed** in `chain/src/deployments/`.

- **Same contracts under a new name:** `cp chain/src/deployments/kevin.json chain/src/deployments/official.json`,
  then commit. The file only holds public object IDs.
- **A fresh copy of the contracts:** set `PACHINKO_DEPLOYMENT=official` in `.env`, run
  `npm run deploy:testnet` and `npm run verifiers:setup`, commit the new file, and restart the
  operator and verifier so they use it.

Then set `VITE_PACHINKO_DEPLOYMENT` to the new name in Vercel and redeploy.

## 6. Checklist

1. Project settings as in §1.
2. `VITE_PACHINKO_DEPLOYMENT` added for Production and Preview.
3. Deploy, open the site, and check that the board draws and a free round plays.
4. Connect a wallet, then check that "Play on-chain" is enabled (not *No deployment …*).
5. Operator and verifier running on the same deployment, so a bet settles.

To test the production build locally first: `npm run build -w frontend && npm run preview -w frontend`.
