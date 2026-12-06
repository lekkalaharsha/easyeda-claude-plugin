// Stands in for FreeRouting in the bridge test: reads -de <dsn>, writes -do <ses>.
import { readFileSync, writeFileSync } from 'node:fs';
const arg = f => process.argv[process.argv.indexOf(f) + 1];
const dsn = readFileSync(arg('-de'), 'utf8');
if (dsn.includes('SLOW')) await new Promise(r => setTimeout(r, 6000)); // long enough to test the lock, status and cancel
if (!dsn.includes('NOSES')) writeFileSync(arg('-do'), '(session fake)');
