export interface BudgetConfig {
  provider: string;
  accountId: string;
  billingPeriod: { id: string; start: string; end: string };
  periodLimitUnits: number;
  dailyLimitUnits: number;
  safetyReserveUnits: number;
  reflectedThrough?: string | null;
}
export interface Snapshot { usedUnits: number; confirmedAt: number; reflectedThrough: number | null }
export interface BudgetTotals {
  provider: string; accountId: string; billingPeriod: string;
  metering: 'CALLER_REPORTED'; snapshot: Snapshot | null;
  unresolvedUnits: number; unsettledCount: number; unreflectedUnits: number;
  dailyUnits: number; proposedUnits: number; periodLimitUnits: number;
  safetyReserveUnits: number; dailyLimitUnits: number;
  periodProjectedUnits: number | null; dailyProjectedUnits: number;
}
export interface Reservation { id: string; maxUnits: number; plannedEnd: number; at: number; usedUnits: number; confirmedAt: number }
export type ReservationResult = BudgetTotals & ({ status: 'RESERVED'; blocker: null } | { status: 'BLOCKED'; blocker: 'BUDGET_PERIOD_LIMIT' | 'BUDGET_DAILY_LIMIT' });
export interface Settlement { actualUnits: number; finishedAt: number; receiptSha256: string }
export type SettlementResult = Settlement & { status: 'SETTLED' | 'ALREADY_SETTLED'; overrunUnits: number };
export interface BudgetLedger {
  reflectedThrough: number | null;
  initialize(): Promise<void>;
  preview(maxUnits: number, at: number): Promise<BudgetTotals>;
  reserve(input: Reservation): Promise<ReservationResult>;
  settle(id: string, settlement: Settlement): Promise<SettlementResult>;
}
export function budgetConfig(config: BudgetConfig): Omit<BudgetConfig, 'billingPeriod' | 'reflectedThrough'> & { period: { id: string; start: number; end: number }; reflectedThrough: number | null };
export function readBudgetConfig(path: string): Promise<BudgetConfig>;
export function openBudgetLedger(root: string, config: BudgetConfig): BudgetLedger;
