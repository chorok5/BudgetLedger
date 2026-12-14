// Offline simulated API quota: one unit per request, no network calls.
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBudgetLedger } from '../src/index.mjs';
const root=await mkdtemp(join(tmpdir(),'quota-budget-'));
const hash=s=>createHash('sha256').update(s).digest('hex');
const at=Date.parse('2026-01-01T12:00:00Z');
try {
 const ledger=openBudgetLedger(root,{provider:'example-data',accountId:'collector',periodLimitUnits:1000,dailyLimitUnits:100,safetyReserveUnits:20,billingPeriod:{id:'jan',start:'2026-01-01T00:00:00Z',end:'2026-02-01T00:00:00Z'}});
 await ledger.initialize();
 for(let i=0;i<3;i++){
   const now=at+i*1000,id=hash(`batch-${i}`);
   const result=await ledger.reserve({id,maxUnits:40,at:now,plannedEnd:now+500,usedUnits:900,confirmedAt:now});
   if(result.status==='BLOCKED'){console.log('Stopped:',result.blocker);break;}
   await ledger.settle(id,{actualUnits:30,finishedAt:now+100,receiptSha256:hash(`mock-batch-${i}`)});
   console.log('Simulated batch settled:',i);
 }
} finally {await rm(root,{recursive:true,force:true});}
