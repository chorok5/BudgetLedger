import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBudgetLedger } from '../src/index.mjs';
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
