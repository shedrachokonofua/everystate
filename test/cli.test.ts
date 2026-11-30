// Command-line options: an option that is not one of TLC's is an error, as in TLC; a TLC option that would
// change the result and is not implemented is reported, not dropped silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const here = import.meta.dirname;
const bin = path.resolve(here, '../target/release/everystate');
const run = (...args: string[]) => spawnSync(bin, [...args, 'Counter.tla'], { cwd: path.resolve(here, '../examples'), encoding: 'utf8' });

test('an unknown option is an error', () => {
  const r = run('-bogus');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^Error: Error: unrecognized option: -bogus\n/);
});
test('-continue is reported as unsupported', () => {
  const r = run('-continue');
  assert.equal(r.status, 12);
  assert.match(r.stdout, /^Warning: the option -continue is not supported by everystate: the check stops at the first violation\.\n/);
});
test("TLC and Java options without an effect on the result are accepted silently", () => {
  const r = run('-cleanup', '-metadir', 'x', '-fp', '3', '-Dfoo=bar', '-XX:+UseParallelGC', '-terse', '-nowarning');
  assert.equal(r.status, 12);
  assert.doesNotMatch(r.stdout, /Warning|unrecognized/);
});

// Issue 8: the error trace and the edges of `-dump dot,actionlabels` name a step the same way. The command
// follows current TLC (`Run(TRUE)`), the Java stand-in, which presents itself as TLC 2.19, that release (`Run`).
test('a step has the same name in the trace and in the dot graph', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'everystate-names-'));
  fs.writeFileSync(path.join(dir, 'ActionName.tla'), "---- MODULE ActionName ----\nEXTENDS Naturals\nVARIABLE n\nRun(update) == n < 2 /\\ n' = n + 1\nRunWithUpdate == Run(TRUE)\nNext == RunWithUpdate\nInit == n = 0\nSmall == n < 1\n====\n");
  fs.writeFileSync(path.join(dir, 'ActionName.cfg'), 'INIT Init\nNEXT Next\nINVARIANT Small\nCHECK_DEADLOCK FALSE\n');
  for (const [pre, name] of [[[], 'Run(TRUE)'], [['java', '-cp', 'tla2tools.jar', 'tlc2.TLC'], 'Run']] as [string[], string][]) {
    const r = spawnSync(bin, [...pre, '-dump', 'dot,actionlabels', 'g.dot', 'ActionName.tla'], { cwd: dir, encoding: 'utf8' });
    assert.ok(r.stdout.includes(`State 2: <${name} line 4, col 16 to line 4, col 34 of module ActionName>`), r.stdout);
    assert.ok(fs.readFileSync(path.join(dir, 'g.dot'), 'utf8').includes(`[label="${name}",`));
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('lazy enumeration handles large SUBSET (|S| > 26), kSubset, and RecSet without full materialization', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'everystate-lazy-set-'));
  fs.writeFileSync(path.join(dir, 'LazySets.tla'), [
    '---- MODULE LazySets ----',
    'EXTENDS Naturals, FiniteSets, FiniteSetsExt, TLC',
    'Nodes == 1..6',
    'Edges == CHOOSE E \\in SUBSET (Nodes \\X Nodes) : Cardinality(E) = 2 /\\ \\A e \\in E : e[1] # e[2]',
    'ASSUME Cardinality(Edges) = 2',
    'ASSUME \\E s \\in SUBSET (1..30) : Cardinality(s) = 2',
    'ASSUME ~(\\A s \\in SUBSET (1..30) : Cardinality(s) > 0)',
    'ASSUME Cardinality(CHOOSE s \\in kSubset(10, 1..30) : 1 \\in s) = 10',
    'ASSUME \\E s \\in kSubset(10, 1..30) : 1 \\in s',
    'ASSUME Cardinality(RandomElement(kSubset(10, 1..30))) = 10',
    'ASSUME (CHOOSE r \\in [a: 1..1000, b: 1..1000, c: 1..1000] : r.a = 1).a = 1',
    '====',
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'LazySets.cfg'), '');
  const r = spawnSync(bin, ['LazySets.tla'], { cwd: dir, encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
});
