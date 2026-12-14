import { openBudgetLedger } from '../../src/index.mjs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
const [root, configText, inputText, mode, folder] = process.argv.slice(2);
if (mode === 'crash') {
  await open(join(root, folder, 'ledger.lock'), 'wx');
  process.exit(42);
}
const ledger = openBudgetLedger(root, JSON.parse(configText));
const input = JSON.parse(inputText);
const deadline = performance.now() + 30000;
for (;;) {
  try { console.log(JSON.stringify(await ledger.reserve(input))); break; }
  catch (error) {
    if (error.code !== 'BUDGET_LEDGER_BUSY_OR_INTERRUPTED' || performance.now() >= deadline) throw error;
    await new Promise(resolve => setTimeout(resolve, 20 + Math.floor(Math.random() * 60)));
  }
}
