# Plan: Sakura skin for the frontend

**Goal:** make the React frontend (`frontend/`) look and play like the Sakura Pachinko prototype in
`sakura-pachinko/`, while the game keeps running on the current `@pachinko/physics` board and the
existing wallet / bet / operator / verifier flow. Everything must keep working end to end.

**Decisions (2026-12-01, Kevin):**
- Skin only. The game runs on `@pachinko/physics`. Sakura's own engine (`sakura-pachinko/src/sim.ts`,
  `level.json`, Rapier settings, FNV seed) is **not** used. Adopting the Sakura board as a new machine
  inside `physics/` is a later, separate plan.
- Port into the existing React app and reuse its hooks (`useRound`, `useOnchainRound`, `useVerifyRound`,
  `useAuth`, `useActivity`) and `onchain/*`. Do not copy Sakura's `chain.ts` demo stubs.
- Keep the Django username/password login (`backend/apps/users`) and add a real 番付 leaderboard.
  This conflicts with the unmerged `origin/chore/remove-django` branch. Agree with the team before merging.
- Keep the Activity tab, restyled as a third page.

**Status (2026-12-01): all steps done** on branch `feat/sakura-skin`.

| Step | Commit |
|---|---|
| 1 Theme and cabinet shell | `278fb17` |
| 2 Board drawing | `c0651d2` |
| 3 Play controls (打つ handle, tray, omikuji) | `7c35de2` (a real testnet round played from the handle) |
| 4 Verify: replay controls · scroll, checklist, seal, your rounds | `4925ac3` · `b879bf6` |
| 5 Activity ledger | `95a67fc` |
| 6 Leaderboard design ([`leaderboard.md`](leaderboard.md)) | `ae91c78` |
| 7 Wallet link backend · 番付 + link UI | `37fcbec` · `843d090` |
| 8 Ema sign-in | `243f722` |
| 9 End-to-end | all suites green: physics 55, chain 18, frontend 208, physics-service 59, Django 31; build clean |
| 10 Docs | ARCHITECTURE.md, SPEC.md §5/§6, CODEMAPS/frontend.md, README |

Running everything: Django (`backend/`, after `manage.py migrate`), `npm run dev:physics-service` (wallet
linking), `npm run operator` (restart it after a redeploy: it reads the deployment file at start), `npm run dev`.

**Out of scope for every step:** changing `physics/`, `physics-service/`, the seed derivation, the
contracts, or payout values; adopting Sakura's physics engine.

Reference files: `sakura-pachinko/index.html`, `src/style.css`, `src/render.ts`, `src/main.ts`,
`src/board.ts`, `src/verify.ts`, `src/leaderboard.ts`, `public/art/*`.

## Step 1. Port the Sakura theme and cabinet layout

Change the app shell to the Sakura look: copy `public/art/*` into `frontend/public/art/`, port the
colours, fonts and cabinet frame from `style.css`/`index.html` (title, lanterns, topper win display,
1920×1080 stage that scales to the window), and replace the current tabs with Play / Verify / Activity.
Existing panels keep working inside the new frame.
Acceptance: `npm run build -w frontend` and `npm test -w frontend` pass; all three tabs and the hash
routes still work; the page fits at 1280×720 and at phone width with no horizontal scroll.

## Step 2. Restyle the game board drawing

Change `frontend/src/game/drawBoard.ts`, `drawEffects.ts` and `PachinkoCanvas.tsx` so the board is drawn
in Sakura style (background art, pins, pinwheel/taiko sprites as decoration, ball sprite, pocket labels,
left/right LCD counters for balls in and bells) while every pin, wall and pocket position still comes
from `@pachinko/physics` `DEFAULT_CONFIG`. Sakura's `board.png` is cut for a different geometry, so draw
the pins from the config, not from the art.
Acceptance: drawn pins and pockets line up with the physics geometry (existing `drawBoard.test.ts`
updated); a replayed seed lands balls in the same pockets as before; build and tests pass.

## Step 3. Restyle the Play flow controls

Change the Play page to Sakura's controls: the 打つ launch handle (also on Space), the ball tray count,
the win display, and the omikuji wallet card (connect, balance, bet). Wire them to the existing
`useOnchainRound` / `useRound` hooks and `ResultPanel` data so a real on-chain round still runs bet → seed
→ animated drop → operator result → payout.
Acceptance: a testnet round can be played from the new handle; Space triggers it; disabled states while
a round is in flight; tests pass.

## Step 4. Restyle the Verify page with replay controls

Change `VerifyPanel` to Sakura's 検証 layout: round history for the connected wallet, look-up by round
number or pasted seed, the four-step checklist (seed from Sui randomness, replayed locally, matches
operator, paid on-chain) with the seal, a per-pocket chart, and a replay bar (play/pause, restart,
1×/4×/16×, seek to any tick) driven by `game/playback.ts`.
Acceptance: verifying a real round shows all four checks; a pasted seed shows only step 2 as proven;
seeking lands on the same frame as playing to that tick; tests pass.

## Step 5. Restyle the Activity page

Change `ActivityPanel` to the Sakura theme as the third page, keeping all current data (round steps,
transaction links, committee votes).
Acceptance: same information as before; existing `ActivityPanel.test.tsx` passes; readable at phone width.

## Step 6. Design the leaderboard backend

Plan how the 番付 ranking gets real data: how a Django user is linked to a Sui wallet address (proof of
ownership by signed message), where per-address round stats come from (index on-chain settlement events
into Django, or compute from `chain/activity.ts`), the API shape `GET /api/leaderboard?by=net|rounds&limit=`
returning top N plus the caller's own row, and how this coexists with `origin/chore/remove-django`.
Acceptance: a written plan approved by Kevin covering the data model, migration, endpoint and SPEC.md §5 changes.
Design: [`leaderboard.md`](leaderboard.md) (Django stays, agreed with Kiana; signature checked by physics-service;
ranking computed in the browser from chain events).

## Step 7. Implement the leaderboard API and 番付 panel

Add what step 6 approved: the wallet-link model and migration, stats indexing, and the leaderboard
endpoint in `backend/`, plus a React 番付 panel (top 10 by net SUI or rounds, sumo rank titles, your row
pinned) shown after login.
Acceptance: backend tests for the endpoint and wallet linking pass; the panel shows real ranked data
for testnet rounds; logged-out users see a sign-in prompt.

## Step 8. Restyle sign-in as the Sakura ema form

Change `AuthPanel` to the Sakura ema (wooden plaque) login/register form, keeping the existing
`useAuth` / `services/auth.ts` session-cookie and CSRF behaviour.
Acceptance: register, login, logout and "me" still work against the Django backend; field errors show
on the form; `AuthPanel.test.tsx` and `useAuth.test.ts` pass.

## Step 9. End-to-end check

Run the full stack (backend, physics-service operator and verifier, frontend) against testnet and play
several rounds through the new UI, then verify them and check the leaderboard updates.
Acceptance: every round settles and verifies; no console errors; workspace `npm test` and `npm run build` pass.

## Step 10. Update architecture docs

Update `docs/ARCHITECTURE.md`, `docs/CODEMAPS/frontend.md` and `docs/SPEC.md` §5 for the new components,
the leaderboard endpoint and the wallet link (required by `CLAUDE.md`).
