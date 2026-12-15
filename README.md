# BudgetLedger

[![npm](https://img.shields.io/npm/v/local-budget-ledger)](https://www.npmjs.com/package/local-budget-ledger) [![CI](https://github.com/chorok5/BudgetLedger/actions/workflows/ci.yml/badge.svg)](https://github.com/chorok5/BudgetLedger/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE) ![Node.js](https://img.shields.io/badge/Node.js-22%2B-43853d) ![Dependencies](https://img.shields.io/badge/runtime_dependencies-0-blue)

A small, dependency-free Node.js library for persistent budget reservations and usage settlement.

## Use cases

- API clients that reserve request credits before launching a batch.
- Agent runners that track caller-reported token or credit usage across restarts.
- Local scheduled jobs that must reject work when a daily or billing-period limit is reached.

## Why

Before an API call or automated job, reserve a conservative upper bound of its usage. After execution, settle the reported usage. Outstanding reservations remain counted after process restarts. An exclusive filesystem lock serializes ledger operations; a checksum and pending-write marker detect many accidental storage failures.

## Installation

```sh
npm install local-budget-ledger
```

```js
import { openBudgetLedger } from "local-budget-ledger";
```

### Runnable offline example

Save as `demo.mjs` and run `node demo.mjs`. The dates and usage are simulated, and storage is disposable.

```js
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBudgetLedger } from 'local-budget-ledger';
const root = await mkdtemp(join(tmpdir(), 'budget-demo-'));
const digest = (s) => createHash('sha256').update(s).digest('hex');
try {
  const at = Date.parse('2026-01-01T12:00:00Z');
  const ledger = openBudgetLedger(root, { provider: 'example-api', accountId: 'demo', periodLimitUnits: 1000,
    dailyLimitUnits: 400, safetyReserveUnits: 50,
    billingPeriod: { id: 'example-period', start: '2026-01-01T00:00:00Z', end: '2026-02-01T00:00:00Z' } });
  await ledger.initialize();
  const id = digest(randomUUID());
  const reservation = await ledger.reserve({ id, maxUnits: 100, at, plannedEnd: at + 60000, usedUnits: 200, confirmedAt: at });
  console.log(reservation.status, reservation.periodProjectedUnits);
  if (reservation.status === 'RESERVED') {
    // Simulated API call. In production, settle only once the actual usage is known.
    const receipt = { actualUnits: 60, finishedAt: at + 1000 };
    console.log(await ledger.settle(id, { ...receipt, receiptSha256: digest(JSON.stringify(receipt)) }));
  }
  console.log(await ledger.preview(0, at + 1000));
} finally { await rm(root, { recursive: true, force: true }); }
```

## Try locally

Requires Node.js 22 or newer. No package installation is needed.

```sh
npm test
npm run example
```

See `examples/basic.mjs` for a complete offline example. There are no external API calls in the example or tests.

## Design

```mermaid
flowchart TD
  A[Application] --> B[Reserve upper bound]
  B --> C{Budget available?}
  C -->|No| D[Block job]
  C -->|Yes| E[Execute job]
  E --> F{Usage known?}
  F -->|Yes| G[Settle usage]
  F -->|No| H[Keep reservation]
  B --> I[Local ledger + exclusive lock]
  G --> I
```

## More examples

- `npm run example:agent`: simulated token-credit budget for an agent.
- `npm run example:quota`: simulated free API request quota.
- TypeScript declarations are included for ESM consumers. No runtime dependencies, service, or database are required.

## API

| API | Purpose |
| --- | --- |
| `budgetConfig(config)` | Validate and normalize configuration. |
| `readBudgetConfig(path)` | Read and validate a JSON configuration. |
| `openBudgetLedger(root, config)` | Open a ledger handle. |
| `ledger.initialize()` | Create new persistent storage once. |
| `ledger.reserve(input)` | Admit or block a reservation. |
| `ledger.settle(id, receipt)` | Record known actual usage. |
| `ledger.preview(maxUnits, at)` | Inspect projected totals, not authorization. |

### Detailed behavior

- `openBudgetLedger(root, config)` creates a handle. It does not create storage until `initialize()` is called.
- `initialize()` explicitly creates a new ledger. It refuses to overwrite an existing ledger. Call once per provider/account, not on every restart.
- `reserve({ id, maxUnits, at, plannedEnd, usedUnits, confirmedAt })` checks the budget and atomically records an admitted reservation, returning `RESERVED` or `BLOCKED`. Do not execute a job unless reserved. IDs are unique lowercase 64-character hexadecimal strings. Times are UTC epoch milliseconds. Planned work must end within the same UTC day and billing period.
- `settle(id, { actualUnits, finishedAt, receiptSha256 })` records known usage; identical repeated settlements are idempotent. An overrun is recorded rather than hidden, and is included in later admission decisions. The receipt digest is supplied by the caller; the library does not authenticate or read receipts.
- `preview(maxUnits, at)` returns projected totals for informational use; it is not permission to execute.
- `readBudgetConfig(path)` loads and validates a JSON configuration file.

Configuration fields: `provider`, `accountId` (lowercase letters, digits and hyphens, up to 64 characters); `periodLimitUnits`, `dailyLimitUnits`, `safetyReserveUnits` (non-negative safe integers with positive limits); `billingPeriod` (`id`, `start`, `end`, UTC ISO strings ending in Z); optional `reflectedThrough` (UTC ISO timestamp).

All quantities use one caller-defined integer unit, such as requests, credits, or microcurrency units. `usedUnits` is a cumulative caller-reported billing-period snapshot; `confirmedAt` is its timestamp. Use one unit consistently. Only advance `reflectedThrough` when you can establish that the snapshot includes **all** corresponding settled usage. Otherwise the ledger conservatively double-counts possibly overlapping usage. Daily limits measure ledger-tracked usage and outstanding reservations, not all external account activity. Settled usage is conservatively counted on the UTC reservation and completion dates, not apportioned across intermediate days; callers must enforce planned deadlines. The library does not automatically fetch usage or advance periods. Use nonoverlapping period configurations and fresh snapshots. All applications sharing an account must use the same trusted storage and agreed configuration, including limits and units. The ledger does not persist or enforce a shared limit configuration. Use real, monotonic operational timestamps; the library does not authenticate time or snapshots.

## Limitations

- Admission control is not a guarantee of provider-side charges. Calls bypassing the ledger, incorrect upper bounds, delayed reporting and caller errors can exceed a budget. Reserve a safe maximum and stop work when appropriate.
- Local filesystem only; no distributed or network-filesystem guarantees. Concurrent operations may return a busy error; callers should handle it without blindly retrying an ambiguous request.
- An interrupted write, leftover lock, missing ledger or checksum failure blocks operation. Never automatically delete a lock, pending file or ledger. See [offline recovery guidance](docs/recovery.md); automated recovery is intentionally not provided.
- SHA-256 detects accidental changes but does not authenticate a malicious editor. Power-loss durability and filesystem-specific behavior have not been comprehensively verified.
- Ledger size is limited to 8 MiB. There is no pruning, migration or compaction API. Unknown settlement quantities must remain reserved; no automatic expiration or cancellation.
- All 13 runtime tests and three offline examples passed in local Linux and operator-reported Windows Node.js 22 environments for the release candidate. The runtime and tests are unchanged in this release. See the CI badge for current hosted test results. Sustained load, power-loss behavior and comprehensive reconciliation remain unverified.

Do not migrate an existing application's ledger into this library without independent compatibility checks.

## Related packages

These independently usable libraries cover different stages of local automation. They do not require one another.

```mermaid
flowchart LR
  A[BudgetLedger: reserve usage] --> B[Run application task]
  B --> C[ArchiveSeal: verify archive]
  C --> D[SafeRetention: review and remove source]
```

- [ArchiveSeal](https://github.com/chorok5/ArchiveSeal) — `local-archive-seal`.
- [SafeRetention](https://github.com/chorok5/SafeRetention) — `local-safe-retention`.

ArchiveSeal receipts describe restored content; SafeRetention independently verifies both enrolled files. A successful budget reservation does not guarantee external charges or successful task execution.

## Contributing

See [CONTRIBUTING.md](https://github.com/chorok5/BudgetLedger/blob/main/CONTRIBUTING.md) on GitHub and [SECURITY.md](SECURITY.md) for security reporting.

## License

MIT — see [LICENSE](LICENSE).
