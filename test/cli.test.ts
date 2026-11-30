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

test('java shim tla2sany.SANY prints parse and semantic errors instead of swallowing them', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'everystate-sany-'));
  fs.writeFileSync(path.join(dir, 'Ok.tla'), '---- MODULE Ok ----\nVARIABLE x\nInit == x = 0\n====\n');
  fs.writeFileSync(path.join(dir, 'Bad.tla'), '---- MODULE Bad ----\nthis is not tla\n====\n');
  const ok = spawnSync(bin, ['java', '-cp', 'tla2tools.jar', 'tla2sany.SANY', 'Ok.tla'], { cwd: dir, encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, '');
  const bad = spawnSync(bin, ['java', '-cp', 'tla2tools.jar', 'tla2sany.SANY', 'Bad.tla'], { cwd: dir, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /line 2/);
  assert.match(bad.stdout, /\*\*\* Errors: 1/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('-json includes action parameter bindings on parameterized trace steps', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'everystate-json-params-'));
  fs.writeFileSync(path.join(dir, 'Params.tla'), '---- MODULE Params ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nBump(who, by) == x' + "' = x + by\nStep == Bump(\"acme\", 2)\nNext == Step\nSmall == x < 2\n====\n");
  fs.writeFileSync(path.join(dir, 'Params.cfg'), 'INIT Init\nNEXT Next\nINVARIANT Small\nCHECK_DEADLOCK FALSE\n');
  const r = spawnSync(bin, ['-json', 'Params.tla'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 12);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, 'invariant');
  assert.equal(out.trace[0].params, undefined);
  assert.equal(out.trace[1].action, 'Bump');
  assert.deepEqual(out.trace[1].params, { who: '"acme"', by: '2' });
  // Parameterless actions keep their existing shape (no empty params object).
  const plain = JSON.parse(run('-json').stdout);
  assert.equal(plain.trace[1].action, 'Next');
  assert.equal('params' in plain.trace[1], false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('-json setup-error includes module, line and col for parse and semantic errors', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'everystate-json-loc-'));
  fs.writeFileSync(path.join(dir, 'ParseErr.tla'), '---- MODULE ParseErr ----\nthis is not tla\n====\n');
  fs.writeFileSync(path.join(dir, 'ParseErr.cfg'), 'INIT Init\nNEXT Next\n');
  const p = spawnSync(bin, ['-json', 'ParseErr.tla'], { cwd: dir, encoding: 'utf8' });
  assert.equal(p.status, 150);
  const pj = JSON.parse(p.stdout);
  assert.equal(pj.status, 'setup-error');
  assert.equal(pj.kind, 'parse');
  assert.equal(pj.module, 'ParseErr');
  assert.equal(pj.line, 2);
  assert.ok(pj.col >= 1);

  fs.writeFileSync(path.join(dir, 'Dup.tla'), '---- MODULE Dup ----\nVARIABLE x\nInit == x = 0\nNext == x\' = x\nNext == TRUE\n====\n');
  fs.writeFileSync(path.join(dir, 'Dup.cfg'), 'INIT Init\nNEXT Next\n');
  const s = spawnSync(bin, ['-json', 'Dup.tla'], { cwd: dir, encoding: 'utf8' });
  assert.equal(s.status, 150);
  const sj = JSON.parse(s.stdout);
  assert.equal(sj.status, 'setup-error');
  assert.equal(sj.kind, 'semantic');
  assert.equal(sj.module, 'Dup');
  assert.equal(sj.line, 5);
  assert.ok(sj.col >= 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('single-worker initial-state invariant check streams without materializing all initial states', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'everystate-stream-init-'));
  // 10^12 initial states: eager enumeration would OOM/hang, streaming refutes on state #2.
  fs.writeFileSync(path.join(dir, 'BigInit.tla'), '---- MODULE BigInit ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x \\in 0..1000000 /\\ y \\in 0..1000000\nNext == UNCHANGED <<x, y>>\nInv == x + y = 0\n====\n');
  fs.writeFileSync(path.join(dir, 'BigInit.cfg'), 'INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\n');
  const r = spawnSync(bin, ['-json', '-workers', '1', 'BigInit.tla'], { cwd: dir, encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 12);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, 'invariant-init');
  assert.equal(out.name, 'Inv');
  assert.equal(out.generated, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('materializing oversized RecSet or Cross fails with an error instead of hanging until OOM', async () => {
  const fs = await import('node:fs'), os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'everystate-set-guard-'));
  for (const [name, expr] of [
    ['BigRec', 'UNION {[a: 1..1000, b: 1..1000, c: 1..1000]} = {}'],
    ['BigCross', 'UNION {(1..1000) \\X (1..1000) \\X (1..1000)} = {}'],
  ]) {
    fs.writeFileSync(path.join(dir, `${name}.tla`), `---- MODULE ${name} ----\nEXTENDS Naturals\nASSUME ${expr}\n====\n`);
    fs.writeFileSync(path.join(dir, `${name}.cfg`), '');
    const r = spawnSync(bin, [`${name}.tla`], { cwd: dir, encoding: 'utf8', timeout: 5000 });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /too large/);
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
