import { openBudgetLedger, budgetConfig, readBudgetConfig, type BudgetConfig } from 'budgetledger-review';
const config: BudgetConfig = {provider:'example', accountId:'demo',periodLimitUnits:100,dailyLimitUnits:20,safetyReserveUnits:1,billingPeriod:{id:'test',start:'2026-01-01T00:00:00Z',end:'2026-02-01T00:00:00Z'}};
const ledger=openBudgetLedger('demo',config);
const scope=budgetConfig(config); const period: number=scope.period.start;
const result=await ledger.reserve({id:'a'.repeat(64),maxUnits:10,at:period,plannedEnd:period+1000,usedUnits:0,confirmedAt:period});
if(result.status==='RESERVED'){const blocker:null=result.blocker; void blocker;}
// @ts-expect-error quantity must be numeric
await ledger.preview('10',period);
const loaded: BudgetConfig=await readBudgetConfig('config.json'); void loaded;
