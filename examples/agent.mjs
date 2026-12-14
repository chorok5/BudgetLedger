// Offline simulated agent: integer units are estimated token credits.
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBudgetLedger } from '../src/index.mjs';
const root = await mkdtemp(join(tmpdir(), 'agent-budget-'));
const hash = s => createHash('sha256').update(s).digest('hex');
const at = Date.parse('2026-01-01T12:00:00Z');
try {
  const ledger = openBudgetLedger(root,{provider:'example-ai',accountId:'agent',periodLimitUnits:1000,dailyLimitUnits:400,safetyReserveUnits:100,billingPeriod:{id:'jan',start:'2026-01-01T00:00:00Z',end:'2026-02-01T00:00:00Z'}});
  await ledger.initialize();
  for (let i=0;i<3;i++) {
    const now=at+i*1000, id=hash(`job-${i}`);
    const result=await ledger.reserve({id,maxUnits:200,at:now,plannedEnd:now+500,usedUnits:0,confirmedAt:now});
    if(result.status==='BLOCKED'){ console.log('Stopped:',result.blocker); break; }
    // A real integration would invoke its API here, and retain the reservation if usage is unknown.
    await ledger.settle(id,{actualUnits:160,finishedAt:now+100,receiptSha256:hash(`mock-receipt-${i}`)});
    console.log('Simulated job settled:',i);
  }
} finally { await rm(root,{recursive:true,force:true}); }
