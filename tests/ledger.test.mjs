import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openBudgetLedger } from '../src/index.mjs';

const config = { provider: 'example-api', accountId: 'test-account', periodLimitUnits: 3000, dailyLimitUnits: 1000, safetyReserveUnits: 100,
  billingPeriod: { id: 'period-a', start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z' } };
const time = Date.parse('2026-12-13T01:00:00Z');
const id = (digit) => digit.repeat(64);
const reservation = (digit, options = {}) => ({ id: id(digit), maxUnits: 200, at: time,
  usedUnits: 1000, confirmedAt: time, plannedEnd: time + 120_000, ...options });
const evidence = (finishedAt = time + 35_000) => ({ actualUnits: 75, finishedAt, receiptSha256: id('c') });

async function fixture(t, input = config) {
  const root = await mkdtemp(join(tmpdir(), 'budget-ledger-'));
  t.after(async () => {
    for (const entry of await readdir(root)) {
      const folder = join(root, entry);
      for (const file of await readdir(folder)) await unlink(join(folder, file));
      await rmdir(folder);
    }
    await rmdir(root);
  });
  const reopen = (settings = input) => openBudgetLedger(root, settings);
  const ledger = reopen();
  await assert.rejects(ledger.preview(200, time), { code: 'BUDGET_LEDGER_NOT_INITIALIZED' });
  await ledger.initialize();
  return { root, ledger, reopen };
}

test('Budget reservation persists, settlement is idempotent, and incomplete settlement retains the original maximum', async (t) => {
  const { ledger, reopen } = await fixture(t);
  assert.equal((await ledger.reserve(reservation('a'))).periodProjectedUnits, 1300);
  const resumed = reopen();
  assert.equal((await resumed.preview(0, time)).unresolvedUnits, 200);
  await assert.rejects(resumed.reserve(reservation('a')), { code: 'BUDGET_RESERVATION_ALREADY_EXISTS' });
  await assert.rejects(resumed.settle(id('a'), { ...evidence(), actualUnits: -1 }), { code: 'BUDGET_SETTLEMENT_INVALID' });
  assert.equal((await resumed.preview(0, time)).unresolvedUnits, 200);
  assert.equal((await resumed.settle(id('a'), evidence())).status, 'SETTLED');
  assert.equal((await reopen().settle(id('a'), evidence())).status, 'ALREADY_SETTLED');
  await assert.rejects(reopen().settle(id('a'), { ...evidence(), actualUnits: 76 }), { code: 'BUDGET_SETTLEMENT_CONFLICT' });
  const usage = await reopen().preview(0, time);
  assert.equal(usage.unresolvedUnits, 0);
  assert.equal(usage.unreflectedUnits, 75);
  assert.equal(usage.metering, 'CALLER_REPORTED');
});

test('Budget period and UTC daily limits block overcommit and simultaneous reservations', async (t) => {
  const { ledger, reopen } = await fixture(t, { ...config, dailyLimitUnits: 300 });
  const results = await Promise.allSettled([ledger.reserve(reservation('a')), reopen().reserve(reservation('b'))]);
  assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value.status === 'RESERVED').length, 1);
  const other = results.find((r) => r.status === 'rejected' || r.value.status === 'BLOCKED');
  assert.ok(other);
  if (other.status === 'rejected') assert.equal(other.reason.code, 'BUDGET_LEDGER_BUSY_OR_INTERRUPTED');
  else assert.equal(other.value.blocker, 'BUDGET_DAILY_LIMIT');
  const later = { at: time + 1, confirmedAt: time + 1 };
  assert.equal((await ledger.reserve(reservation('c', later))).blocker, 'BUDGET_DAILY_LIMIT');
  assert.equal((await ledger.reserve(reservation('d', { ...later, at: time + 2, confirmedAt: time + 2, usedUnits: 2550 }))).blocker,
    'BUDGET_PERIOD_LIMIT');
  assert.equal((await reopen().preview(0, time + 2)).unresolvedUnits, 200);
});

test('Budget snapshot advances only with a newer snapshot and explicitly covered reported usage', async (t) => {
  const { ledger, reopen } = await fixture(t);
  await ledger.reserve(reservation('a'));
  await ledger.settle(id('a'), evidence());
  const later = time + 40_000;
  await assert.rejects(ledger.reserve(reservation('b', { at: later, confirmedAt: later, usedUnits: 990 })),
    { code: 'BUDGET_SNAPSHOT_STALE_OR_DECREASED' });
  const delayed = await ledger.reserve(reservation('b', { at: later, confirmedAt: later, usedUnits: 1150 }));
  assert.equal(delayed.unreflectedUnits, 75);
  assert.equal(delayed.periodProjectedUnits, 1525);
  const refreshed = reopen({ ...config, reflectedThrough: new Date(later + 1).toISOString() });
  const covered = await refreshed.reserve(reservation('c', { at: later + 2, confirmedAt: later + 2, usedUnits: 1250 }));
  assert.equal(covered.unreflectedUnits, 0);
  assert.equal(covered.unresolvedUnits, 200);
  assert.equal(covered.dailyUnits, 75);
  assert.equal(covered.periodProjectedUnits, 1750);
});

test('Budget period change requires a fresh explicit non-overlapping scope and carries unresolved reservations', async (t) => {
  const { ledger, reopen } = await fixture(t);
  await ledger.reserve(reservation('a'));
  const tomorrow = Date.parse('2026-12-14T01:00:00Z');
  assert.equal((await ledger.preview(0, tomorrow)).snapshot.usedUnits, 1000);
  const next = Date.parse('2027-01-01T01:00:00Z');
  await assert.rejects(ledger.preview(0, next), { code: 'BUDGET_BILLING_PERIOD_OUTSIDE_CONFIRMED_RANGE' });
  const nextPeriod = { id: 'period-b', start: '2027-01-01T00:00:00Z', end: '2027-02-01T00:00:00Z' };
  const renewed = reopen({ ...config, billingPeriod: nextPeriod });
  const snapshot = await renewed.reserve(reservation('b', { at: next, confirmedAt: next, plannedEnd: next + 120_000, usedUnits: 10 }));
  assert.equal(snapshot.unresolvedUnits, 200);
  assert.equal(snapshot.periodProjectedUnits, 510);
  await assert.rejects(ledger.preview(0, time), { code: 'BUDGET_BILLING_PERIOD_CONFLICT' });
  const overlap = reopen({ ...config, billingPeriod: { ...nextPeriod, id: 'overlap', start: '2026-12-31T00:00:00Z' } });
  await assert.rejects(overlap.preview(0, next), { code: 'BUDGET_BILLING_PERIOD_CONFLICT' });
});

test('Budget interrupted ledger writes and corrupt envelopes fail closed without reinitializing', async (t) => {
  const { root, ledger, reopen } = await fixture(t);
  await ledger.reserve(reservation('a'));
  const [folder] = await readdir(root);
  const path = join(root, folder, 'ledger.json');
  const original = await readFile(path, 'utf8');
  await writeFile(join(root, folder, 'ledger.lock'), '');
  await assert.rejects(reopen().preview(0, time), { code: 'BUDGET_LEDGER_BUSY_OR_INTERRUPTED' });
  await unlink(join(root, folder, 'ledger.lock'));
  await writeFile(join(root, folder, 'ledger.pending'), '{truncated');
  await assert.rejects(reopen().reserve(reservation('b')), { code: 'BUDGET_LEDGER_INTEGRITY' });
  assert.equal(await readFile(path, 'utf8'), original);
  await unlink(join(root, folder, 'ledger.pending'));
  const envelope = JSON.parse(original);
  envelope.ledger.runs[0].maxUnits--;
  await writeFile(path, JSON.stringify(envelope));
  await assert.rejects(reopen().preview(0, time), { code: 'BUDGET_LEDGER_INTEGRITY' });
  await assert.rejects(reopen().initialize(), { code: 'BUDGET_LEDGER_ALREADY_INITIALIZED' });
});

test('Actual usage exceeding a reservation is recorded and blocks further overcommit', async (t) => {
  const { ledger, reopen } = await fixture(t, { ...config, dailyLimitUnits: 300 });
  await ledger.reserve(reservation('a'));
  const settlement = { ...evidence(), actualUnits: 350 };
  assert.equal((await ledger.settle(id('a'), settlement)).overrunUnits, 150);
  assert.equal((await reopen().settle(id('a'), settlement)).overrunUnits, 150);
  const later = time + 40_000;
  assert.equal((await reopen().reserve(reservation('b', { at: later, confirmedAt: later, plannedEnd: later + 120_000 }))).blocker, 'BUDGET_DAILY_LIMIT');
});

test('Identical snapshots can be reused without allowing contradictory usage totals', async (t) => {
  const { ledger } = await fixture(t);
  await ledger.reserve(reservation('a'));
  assert.equal((await ledger.reserve(reservation('b'))).status, 'RESERVED');
  await assert.rejects(ledger.reserve(reservation('d', { usedUnits: 1100 })), { code: 'BUDGET_SNAPSHOT_STALE_OR_DECREASED' });
});

test('Invalid timestamps, reservation quantities, and period identifiers are rejected', async (t) => {
  const { ledger, root } = await fixture(t);
  for (const maxUnits of [0, -1, NaN, Infinity, 0.5]) {
    await assert.rejects(ledger.reserve(reservation('a', { maxUnits })), { code: 'BUDGET_RESERVATION_INVALID' });
  }
  await assert.rejects(ledger.reserve(reservation('a', { at: NaN })), { code: 'BUDGET_RESERVATION_INVALID' });
  assert.throws(() => openBudgetLedger(root, { ...config, billingPeriod: { ...config.billingPeriod, id: 123 } }), { code: 'BUDGET_CONFIG_INVALID' });
});

test('Configuration reader returns a configuration accepted by the ledger', async (t) => {
  const { readBudgetConfig } = await import('../src/index.mjs');
  const root = await mkdtemp(join(tmpdir(), 'budget-config-'));
  t.after(async () => { await unlink(join(root, 'config.json')); await rmdir(root); });
  const file = join(root, 'config.json');
  await writeFile(file, JSON.stringify(config));
  assert.deepEqual(await readBudgetConfig(file), config);
  assert.doesNotThrow(() => openBudgetLedger(root, config));
  await writeFile(file, '{}');
  await assert.rejects(readBudgetConfig(file), { code: 'BUDGET_CONFIG_INVALID' });
});
