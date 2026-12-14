import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openBudgetLedger } from '../src/index.mjs';
const exec = promisify(execFile);
const worker = fileURLToPath(new URL('./fixtures/worker.mjs', import.meta.url));
const config = {provider:'example-api',accountId:'process-test',periodLimitUnits:1000,dailyLimitUnits:500,safetyReserveUnits:0,billingPeriod:{id:'period-a',start:'2026-12-01T00:00:00Z',end:'2027-01-01T00:00:00Z'}};
const at = Date.parse('2026-12-15T01:00:00Z');
const input = (i, maxUnits=100) => ({id:createHash('sha256').update(String(i)).digest('hex'),maxUnits,at,plannedEnd:at+1000,usedUnits:0,confirmedAt:at});
async function fixture(t) { const root=await mkdtemp(join(tmpdir(),'budget-process-')); t.after(()=>rm(root,{recursive:true,force:true})); const ledger=openBudgetLedger(root,config); await ledger.initialize(); return {root,ledger}; }
const run = (root,i,mode='',folder='') => exec(process.execPath,[worker,root,JSON.stringify(config),JSON.stringify(input(i)),mode,folder],{timeout:45000});
test('Twelve independent processes admit exactly five reservations under a shared daily cap', async t=>{
 const {root,ledger}=await fixture(t);
 const outcomes=await Promise.allSettled(Array.from({length:12},(_,i)=>run(root,i).then(x=>JSON.parse(x.stdout))));
 const results=outcomes.map(outcome=>{if(outcome.status==='rejected') throw outcome.reason; return outcome.value;});
 assert.equal(results.filter(x=>x.status==='RESERVED').length,5);
 assert.equal(results.filter(x=>x.blocker==='BUDGET_DAILY_LIMIT').length,7);
 assert.equal((await ledger.preview(0,at)).unresolvedUnits,500);
});
test('A process exiting with an exclusive lock leaves admission blocked; offline lock removal preserves reservations',async t=>{
 const {root,ledger}=await fixture(t); await ledger.reserve(input(0)); const [folder]=await readdir(root);
 const path=join(root,folder,'ledger.json'); const before=await readFile(path,'utf8');
 await assert.rejects(run(root,1,'crash',folder),{code:42});
 await assert.rejects(ledger.reserve(input(1)),{code:'BUDGET_LEDGER_BUSY_OR_INTERRUPTED'});
 assert.equal(await readFile(path,'utf8'),before);
 // Test-owned isolated directory; the only child has exited and no other writer exists.
 await unlink(join(root,folder,'ledger.lock'));
 assert.equal((await ledger.preview(0,at)).unresolvedUnits,100);
});
test('Exact daily cap is admitted and one additional unit is blocked',async t=>{
 const {ledger}=await fixture(t); assert.equal((await ledger.reserve(input(0,500))).status,'RESERVED');
 assert.equal((await ledger.reserve(input(1,1))).blocker,'BUDGET_DAILY_LIMIT');
});
test('Reservation crossing UTC midnight is rejected',async t=>{
 const {ledger}=await fixture(t); const midnight=Date.parse('2026-12-16T00:00:00Z');
 await assert.rejects(ledger.reserve({...input(0),at:midnight-1,confirmedAt:midnight-1,plannedEnd:midnight+1}),{code:'BUDGET_RESERVATION_INVALID'});
});
