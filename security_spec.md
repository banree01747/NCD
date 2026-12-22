# Security Specification — NCDs คปสอ. ดอนพุด Dashboard

## 1. Data Invariants
- Private user profiles (`/users/{userId}`) are readable and writable only by the authenticated verified owner (`request.auth.uid == userId`). Role escalation to `admin` is forbidden on client create/update.
- All operational documents (`kpiTargets`, `snapshots`, `weeklyReports`, `syncLogs`, `settings`) require an authenticated, email-verified user (`request.auth != null && request.auth.token.email_verified == true`), an immutable `ownerId` matching `request.auth.uid`, and server-enforced timestamps (`request.time`).
- `allow list` queries strictly enforce `resource.data.ownerId == request.auth.uid || isAdmin()` so no user can scrape another user's records.
- Telegram Bot token is never stored in Firestore or exposed to browser clients; it resides strictly in server-side `process.env.TELEGRAM_BOT_TOKEN`.
- Backend HDC sync endpoint validates all target URLs against an HTTPS allowlist of official `*.moph.go.th` domains and blocks private/loopback IP ranges.
- Backend API routes (`/api/hdc/sync`, `/api/ai/analyze`, `/api/telegram/send`, `/api/schedule/config`) verify the caller's Firebase ID token via `firebase-admin` `verifyIdToken`.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Fail)
1. Unauthenticated read of `/settings/default` -> `PERMISSION_DENIED`
2. Unverified email spoofing `banree01747@gmail.com` with `email_verified: false` -> `PERMISSION_DENIED`
3. User A creating `/kpiTargets/dm_screen` with `ownerId: "userB"` -> `PERMISSION_DENIED`
4. Shadow update adding ghost field `isAdmin: true` to `/users/{uid}` -> `PERMISSION_DENIED`
5. Self-assigning `role: "admin"` on `/users/{uid}` create -> `PERMISSION_DENIED`
6. Mutating immutable `ownerId` or `createdAt` on `/snapshots/{id}` -> `PERMISSION_DENIED`
7. Client-forged `updatedAt` timestamp not equal to `request.time` -> `PERMISSION_DENIED`
8. Oversized document ID (`> 128` chars or invalid chars) on `/snapshots/{id}` -> `PERMISSION_DENIED`
9. Value poisoning setting `targetPass: "invalid"` (string instead of number) on `/kpiTargets/{id}` -> `PERMISSION_DENIED`
10. Unbounded array (`unitSummaries` size `> 20`) on `/snapshots/{id}` -> `PERMISSION_DENIED`
11. Unbounded `list` query reading another user's `/syncLogs` -> `PERMISSION_DENIED`
12. Storing `telegramBotToken` secret field inside `/settings/{id}` -> `PERMISSION_DENIED` (blocked by `hasOnly`)
