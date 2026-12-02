<!-- Generated: 2026-12-01 | Sakura skin (docs/plans/sakura-frontend.md) | Token estimate: ~900 -->
# Frontend (frontend/, React 19 + Vite, port 5180)

## Views (hash routing, onchain/verify.ts parseRoute)
```
''            → 遊ぶ Play
#verify       → 検証 Verify (empty)
#verify/<n>   → Verify round n (shareable)
#activity     → 活動 Activity (board hidden, still mounted)
```
All views stay mounted, so switching never stops an on-chain round being followed.

## Layout (Sakura cabinet, App.tsx + App.css)
```
useStageScale: ≥ 1000 px wide → 1920×1080 stage scaled to the window; narrower → one stacked column
  title + tabs | status lamp
  left column  | cabinet: topper (桜 PROJECT PACHINKO, 勝 WIN) · board with lanterns · tray | right column
```

## Component tree
```
main.tsx → <App>     (useAuth, useRound, usePlayRound, claims map, route)
  ├ cabinet: <PachinkoCanvas>        game/: drawBoard (Sakura pixel art, theme.ts) + drawBalls + drawEffects (LCDs)
  │    Play:   <BallTray> <LaunchHandle>   (打つ: click / Space → usePlayRound.play)
  │    Verify: <ReplayBar>                 (useRound.controls: pause, 1×/4×/16×, seek, restart)
  ├ Play, left:  <AuthPanel>   絵馬 plaque ← useAuth; wallet link (dApp Kit signPersonalMessage)
  │              <BanzukeLive> 番付 ← useActivity + fetchWalletLinks → rankPlayers
  │              <OmikujiCard> wallet (WalletPanel) + BET / PAYOUT / NET ← settlement()
  ├ Play, right: <OnchainPanel round> 検証 this round scroll: step seals, hashes, challenge, refund, committee, hanko
  │              <ResultPanel> tally, board hash, operator claim (washi card)
  ├ Verify, left:  <YourRoundsLive> 履歴 ← useActivity (your wallet)
  ├ Verify, right: <VerifyPanel board> 検証 scroll: round lookup / pasted seed, verifyChecklist + 印 seal,
  │                 pocket chart, chain record   (no deployment: <SeedInput> + <ResultPanel>)
  └ Activity: <ActivityPanel> washi ledger ← useActivity
```

## State flow
```
useRound(config).start(seed, roundId)
  idle → simulating (initPhysics + runRound, recordEvery 2) → playing (rAF over the replay clock) → done
  controls: pause / resume / setSpeed / seek / restart (clockTickAt); the hash never depends on watching
  App derives: frameIndexAt(tick) → balls · tallyAt → tally · ballsLaunched → tray · liveScore → 勝 WIN

usePlayRound(onSeed, onClaim)   one useOnchainRound for the page (null without a deployment)
  play(): wallet signs createRoundTx(0.01 SUI) → seed → onSeed (board replay) → operator → window → final
  stage (stageOf), busy, settlement() for the omikuji card

useVerifyRound: findRoundByNumber → fetchRound + fetchRoundHistory → replayOnBoard → verdictOf
  verifyChecklist: seed · replay · operator · paid → sealOf (印 / 否)

useAuth: fetchMe → anonymous | authenticated (user.wallet); login / register / logout;
  linkWallet(address, sign): walletChallenge → sign → linkWallet → fetchMe; unlinkWallet
```

## Integration
- API: `services/api.ts` API_URL = `VITE_API_URL ?? <base>api`, proxied by Vite to `BACKEND_URL` (rewrites Origin).
- CSRF: `services/auth.ts` reads `csrftoken` (GET /auth/csrf if missing) → `X-CSRFToken` on POST / DELETE.
- Wallet link: Django `/api/auth/wallet/*` → physics-service `POST /wallet/verify` (must be running).
- Chain: `onchain/dappKit.ts` lazy `createDAppKit` (testnet, gRPC); `onchain/deployment.ts` picks `VITE_PACHINKO_DEPLOYMENT`.
- Art: `public/art/` (Sakura pixel art); fonts DotGothic16 + VT323 (index.html).

## Key files
App.tsx · hooks/useRound.ts · hooks/usePlayRound.ts · hooks/useOnchainRound.ts · components/VerifyPanel.tsx
game/drawBoard.ts · game/ranking.ts · onchain/verify.ts · services/auth.ts
Tests: colocated `*.test.ts(x)` (vitest + Testing Library).
