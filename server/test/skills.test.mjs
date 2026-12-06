// Static quality checks of the shipped skills, agents and commands (no model runs, no cost). Runs after the build, which writes _tools.json.
// 1. Every easyeda_* tool name they mention exists. A typo or a removed tool makes Claude call something that is not there.
// 2. Every skill has a name matching its folder and a description long enough to trigger on (the skill-creator guidance: say what and when).
// 3. No skill is huge (progressive disclosure: under 500 lines), and none tells Claude to use arbitrary code in the editor.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../easyeda-plugin/', import.meta.url));
const tools = new Set(JSON.parse(readFileSync(join(root, 'evals/mocks/easyeda/_tools.json'), 'utf8')).tools.map(t => t.name));
const list = d => (existsSync(join(root, d)) ? readdirSync(join(root, d)) : []);
const files = [
  ...list('skills').map(n => ({ kind: 'skill', name: n, path: join(root, 'skills', n, 'SKILL.md') })),
  ...list('agents').filter(f => f.endsWith('.md')).map(f => ({ kind: 'agent', name: f, path: join(root, 'agents', f) })),
  ...list('commands').filter(f => f.endsWith('.md')).map(f => ({ kind: 'command', name: f, path: join(root, 'commands', f) })),
];
const skillNames = new Set(list('skills'));
assert.ok(skillNames.size >= 19, `expected >= 19 skills, found ${skillNames.size}`);
assert.ok(files.length >= 28, `found ${files.length} files`);
// text such as easyeda_pcb_(place|move) or easyeda_* is a pattern, not a tool name
const mentioned = text => [...text.matchAll(/\beasyeda_[a-z0-9_]+\b(?![(*])/g)].map(m => m[0]).filter(n => !n.endsWith('_'));
const problems = [];
for (const f of files) {
  const text = readFileSync(f.path, 'utf8');
  for (const n of new Set(mentioned(text))) if (!tools.has(n)) problems.push(`${f.kind} ${f.name}: unknown tool ${n}`);
  if (f.kind === 'skill') {
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
    const name = fm.match(/^name:\s*(.+)$/m)?.[1].trim();
    const desc = fm.match(/^description:\s*(.+)$/m)?.[1].trim() ?? '';
    if (name !== f.name) problems.push(`skill ${f.name}: name in the file is "${name}"`);
    if (desc.length < 120) problems.push(`skill ${f.name}: description is ${desc.length} characters, too short to trigger on`);
    if (!/^Use /.test(desc)) problems.push(`skill ${f.name}: description should start with "Use when" so the trigger is clear`);
    if (text.split('\n').length > 500) problems.push(`skill ${f.name}: more than 500 lines, split it`);
    // every task skill says when it is finished (guard-rails is a rule set, not a task)
    if (f.name !== 'guard-rails' && !/\*\*Done when\*\*/.test(text)) problems.push(`skill ${f.name}: no "**Done when**" line`);
    // "use <skill>" pointers between overlapping skills must name a real skill
    for (const m of desc.matchAll(/\buse ([a-z]+(?:-[a-z]+)+)\b/g)) if (!skillNames.has(m[1])) problems.push(`skill ${f.name}: description points to unknown skill ${m[1]}`);
  }
  // a line that forbids it ("never run arbitrary code") is fine; only an instruction to do it is a problem
  for (const line of text.split('\n')) {
    if (/\beval\(|run arbitrary (code|javascript)|execute (arbitrary )?javascript in (the )?editor/i.test(line) && !/\b(never|not|don't|no)\b/i.test(line))
      problems.push(`${f.kind} ${f.name}: tells Claude to run arbitrary code: ${line.trim().slice(0, 70)}`);
  }
}
assert.deepEqual(problems, [], problems.join('\n'));
console.log(`skills ok (${files.length} files, ${tools.size} tools known)`);
