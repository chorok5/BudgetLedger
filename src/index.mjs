import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
const fail = (code) => Object.assign(new Error(code), { code });
const json = JSON.stringify;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const maxLedgerBytes = 8 * 1024 ** 2; // Bound memory and disk use.
const identity = /^[a-z0-9][a-z0-9-]{0,63}$/;
const hash = /^[a-f0-9]{64}$/;
const isHash = (value) => typeof value === 'string' && hash.test(value);
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const utc = (value) => typeof value === 'string' && value.endsWith('Z') ? Date.parse(value) : NaN;
const day = (epoch) => Math.floor(epoch / 86_400_000);
const need = (condition, code) => { if (!condition) throw fail(code); };
const validPeriod = ({ id, start, end }) => typeof id === 'string' && identity.test(id) && integer(start) && integer(end) && start < end;
export function budgetConfig(config) {
  const period = { id: config?.billingPeriod?.id, start: utc(config?.billingPeriod?.start), end: utc(config?.billingPeriod?.end) };
  const { provider, accountId, periodLimitUnits, safetyReserveUnits, dailyLimitUnits } = config ?? {};
  const reflectedThrough = config?.reflectedThrough == null ? null : utc(config.reflectedThrough);
  need(typeof provider === 'string' && identity.test(provider) && typeof accountId === 'string' && identity.test(accountId) && validPeriod(period) &&
    integer(periodLimitUnits) && periodLimitUnits > 0 &&
    integer(dailyLimitUnits) && dailyLimitUnits > 0 && dailyLimitUnits <= periodLimitUnits &&
    integer(safetyReserveUnits) && safetyReserveUnits < periodLimitUnits &&
    (reflectedThrough === null || Number.isSafeInteger(reflectedThrough) && reflectedThrough >= period.start && reflectedThrough < period.end),
  'BUDGET_CONFIG_INVALID');
  return { provider, accountId, period, periodLimitUnits, safetyReserveUnits, dailyLimitUnits, reflectedThrough };
}

export async function readBudgetConfig(path) {
  try {
    const info = await lstat(path);
    need(info.isFile() && info.size <= 16 * 1024, 'BUDGET_CONFIG_INVALID');
    const config = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
    budgetConfig(config);
    return config;
  } catch { throw fail('BUDGET_CONFIG_INVALID'); }
}

function validateLedger(ledger, scope) {
  const invalid = 'BUDGET_LEDGER_INTEGRITY';
  need(ledger?.version === 1 && ledger.provider === scope.provider && ledger.accountId === scope.accountId &&
    Array.isArray(ledger.periods) && Array.isArray(ledger.runs), invalid);
  const periods = new Map();
  let lastEnd = -Infinity;
  for (const p of ledger.periods) {
    need(p && validPeriod(p) && p.start >= lastEnd && !periods.has(p.id) && p.snapshot &&
      integer(p.snapshot.usedUnits) && integer(p.snapshot.confirmedAt) && p.snapshot.confirmedAt >= p.start &&
      p.snapshot.confirmedAt < p.end && (p.snapshot.reflectedThrough === null ||
        integer(p.snapshot.reflectedThrough) && p.snapshot.reflectedThrough >= p.start && p.snapshot.reflectedThrough <= p.snapshot.confirmedAt), invalid);
    lastEnd = p.end;
    periods.set(p.id, p);
  }
  const runIds = new Set();
  for (const run of ledger.runs) {
    const period = periods.get(run?.periodId);
    need(run && typeof run.id === 'string' && hash.test(run.id) && !runIds.has(run.id) && period &&
      integer(run.maxUnits) && run.maxUnits > 0 && integer(run.reservedAt) && integer(run.plannedEnd) &&
      run.reservedAt >= period.start && run.reservedAt < run.plannedEnd && run.plannedEnd <= period.end &&
      integer(run.snapshot?.usedUnits) && integer(run.snapshot?.confirmedAt) && run.snapshot.confirmedAt <= run.reservedAt &&
      (run.settlement === null || integer(run.settlement?.actualUnits) &&
        integer(run.settlement.finishedAt) && run.settlement.finishedAt >= run.reservedAt &&
        typeof run.settlement.receiptSha256 === 'string' && hash.test(run.settlement.receiptSha256)), invalid);
    runIds.add(run.id);
  }
}

function periodFor(ledger, scope, at) {
  const { period } = scope;
  need(integer(at) && at >= period.start && at < period.end, 'BUDGET_BILLING_PERIOD_OUTSIDE_CONFIRMED_RANGE');
  const last = ledger.periods.at(-1);
  if (last?.id === period.id) {
    need(last.start === period.start && last.end === period.end, 'BUDGET_BILLING_PERIOD_CONFLICT');
    return last;
  }
  need(!last || period.start >= last.end && !ledger.periods.some(({ id }) => id === period.id), 'BUDGET_BILLING_PERIOD_CONFLICT');
  return null;
}

function totals(ledger, scope, snapshot, at, maxUnits) {
  let unresolvedUnits = 0, unsettledCount = 0, unreflectedUnits = 0, dailyUnits = 0;
  for (const run of ledger.runs) {
    if (!run.settlement) {
      unresolvedUnits += run.maxUnits;
      unsettledCount++;
    } else {
      const { actualUnits, finishedAt } = run.settlement;
      // Late settlement that crosses a billing boundary is conservatively visible in both periods.
      if ((run.periodId === scope.period.id || finishedAt >= scope.period.start) &&
          (snapshot?.reflectedThrough == null || finishedAt > snapshot.reflectedThrough)) unreflectedUnits += actualUnits;
      if (day(run.reservedAt) === day(at) || day(finishedAt) === day(at)) dailyUnits += actualUnits;
    }
  }
  const periodProjectedUnits = snapshot ? snapshot.usedUnits + unreflectedUnits + unresolvedUnits + maxUnits + scope.safetyReserveUnits : null;
  const dailyProjectedUnits = dailyUnits + unresolvedUnits + maxUnits;
  need((periodProjectedUnits === null || integer(periodProjectedUnits)) && integer(dailyProjectedUnits), 'BUDGET_LEDGER_INTEGRITY');
  return { provider: scope.provider, accountId: scope.accountId, billingPeriod: scope.period.id, metering: 'CALLER_REPORTED',
    snapshot: snapshot ?? null, unresolvedUnits, unsettledCount, unreflectedUnits, dailyUnits, proposedUnits: maxUnits,
    periodLimitUnits: scope.periodLimitUnits, safetyReserveUnits: scope.safetyReserveUnits, dailyLimitUnits: scope.dailyLimitUnits,
    periodProjectedUnits, dailyProjectedUnits };
}

export function openBudgetLedger(root, config) {
  const scope = budgetConfig(config);
  const folder = join(root, digest(`${scope.provider}\0${scope.accountId}`));
  const path = join(folder, 'ledger.json');
  const pending = join(folder, 'ledger.pending');
  const lock = join(folder, 'ledger.lock');
  const absent = async (file) => lstat(file).then(() => false, (error) => {
    if (error.code === 'ENOENT') return true;
    throw error;
  });
  async function load() {
    try {
      need((await lstat(folder)).isDirectory(), 'BUDGET_LEDGER_INTEGRITY');
      const file = await lstat(path);
      need(file.isFile() && file.size <= maxLedgerBytes && await absent(pending), 'BUDGET_LEDGER_INTEGRITY');
      const envelope = JSON.parse(await readFile(path, 'utf8'));
      need(envelope.sha256 === digest(json(envelope.ledger)), 'BUDGET_LEDGER_INTEGRITY');
      validateLedger(envelope.ledger, scope);
      return envelope.ledger;
    } catch { throw fail('BUDGET_LEDGER_INTEGRITY'); }
  }
  async function save(ledger) {
    validateLedger(ledger, scope);
    const bytes = json({ ledger, sha256: digest(json(ledger)) }) + '\n';
    need(Buffer.byteLength(bytes) <= maxLedgerBytes, 'BUDGET_LEDGER_SIZE_LIMIT');
    const file = await open(pending, 'wx');
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await rename(pending, path);
  }
  async function transaction(update) {
    if (await absent(folder)) throw fail('BUDGET_LEDGER_NOT_INITIALIZED');
    need((await lstat(folder)).isDirectory(), 'BUDGET_LEDGER_INTEGRITY');
    const claim = await open(lock, 'wx').catch((error) => {
      if (error.code === 'EEXIST') throw fail('BUDGET_LEDGER_BUSY_OR_INTERRUPTED');
      throw error;
    });
    try { return await update(await load()); }
    finally { try { await claim.close(); } finally { await unlink(lock); } }
  }
  return {
    reflectedThrough: scope.reflectedThrough,
    async initialize() {
      await mkdir(root, { recursive: true });
      await mkdir(folder).catch((error) => { if (error.code === 'EEXIST') throw fail('BUDGET_LEDGER_ALREADY_INITIALIZED'); throw error; });
      await save({ version: 1, provider: scope.provider, accountId: scope.accountId, periods: [], runs: [] });
    },
    async preview(maxUnits, at) {
      return transaction(async (ledger) => {
        need(integer(maxUnits), 'BUDGET_RESERVATION_INVALID');
        return totals(ledger, scope, periodFor(ledger, scope, at)?.snapshot, at, maxUnits);
      });
    },
    reserve({ id, maxUnits, plannedEnd, at, usedUnits, confirmedAt }) {
      return transaction(async (ledger) => {
        need(typeof id === 'string' && hash.test(id) && integer(maxUnits) && maxUnits > 0 && integer(plannedEnd) &&
          integer(at) && integer(confirmedAt) && integer(usedUnits) && at < plannedEnd && confirmedAt <= at &&
          confirmedAt >= scope.period.start && plannedEnd <= scope.period.end && day(plannedEnd - 1) === day(at),
        'BUDGET_RESERVATION_INVALID');
        need(!ledger.runs.some((run) => run.id === id), 'BUDGET_RESERVATION_ALREADY_EXISTS');
        const previous = periodFor(ledger, scope, at);
        need(!previous || (confirmedAt >= previous.snapshot.confirmedAt && usedUnits >= previous.snapshot.usedUnits &&
          (confirmedAt !== previous.snapshot.confirmedAt || usedUnits === previous.snapshot.usedUnits)),
          'BUDGET_SNAPSHOT_STALE_OR_DECREASED');
        const reflectedThrough = scope.reflectedThrough ?? previous?.snapshot.reflectedThrough ?? null;
        need(reflectedThrough === null || (reflectedThrough >= (previous?.snapshot.reflectedThrough ?? scope.period.start) &&
          reflectedThrough <= confirmedAt), 'BUDGET_SNAPSHOT_CUTOFF_INVALID');
        const snapshot = { usedUnits, confirmedAt, reflectedThrough };
        if (previous) previous.snapshot = snapshot;
        else ledger.periods.push({ ...scope.period, snapshot });
        const budget = totals(ledger, scope, snapshot, at, maxUnits);
        const blocker = budget.periodProjectedUnits > scope.periodLimitUnits ? 'BUDGET_PERIOD_LIMIT' :
          budget.dailyProjectedUnits > scope.dailyLimitUnits ? 'BUDGET_DAILY_LIMIT' : null;
        if (!blocker) ledger.runs.push({ id, periodId: scope.period.id, maxUnits, reservedAt: at, plannedEnd, snapshot, settlement: null });
        await save(ledger);
        return { ...budget, status: blocker ? 'BLOCKED' : 'RESERVED', blocker };
      });
    },
    settle(id, settlement) {
      return transaction(async (ledger) => {
        const run = ledger.runs.find((item) => item.id === id);
        need(run && settlement && integer(settlement.actualUnits) && isHash(settlement.receiptSha256) &&
          integer(settlement.finishedAt) && settlement.finishedAt >= run.reservedAt,
        'BUDGET_SETTLEMENT_INVALID');
        // Keep only documented fields; callers supply usage and the receipt digest.
        settlement = { actualUnits: settlement.actualUnits, finishedAt: settlement.finishedAt, receiptSha256: settlement.receiptSha256 };
        if (run.settlement) {
          need(json(run.settlement) === json(settlement), 'BUDGET_SETTLEMENT_CONFLICT');
          return { status: 'ALREADY_SETTLED', ...settlement, overrunUnits: Math.max(0, settlement.actualUnits - run.maxUnits) };
        }
        run.settlement = settlement;
        await save(ledger);
        return { status: 'SETTLED', ...settlement, overrunUnits: Math.max(0, settlement.actualUnits - run.maxUnits) };
      });
    },
  };
}
