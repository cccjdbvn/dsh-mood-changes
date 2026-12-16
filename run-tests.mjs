#!/usr/bin/env node
// Unique test runner/manifest for dsh-mood-changes.
// Add every test file here with its expected top-level test count.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = dirname(fileURLToPath(import.meta.url));

const SUITES = [
  { file: 'test/source.test.mjs', tests: 6 },
  { file: 'test/tuning.test.mjs', tests: 7 },
  { file: 'test/missing.test.mjs', tests: 6 },
  { file: 'test/boredom.test.mjs', tests: 6 },
  { file: 'test/mood-store-log.test.mjs', tests: 6 },
  { file: 'test/memory-store.test.mjs', tests: 16 },
  { file: 'test/memory-feature.test.mjs', tests: 6 },
  { file: 'test/mood-feature.test.mjs', tests: 10 },
  { file: 'test/plugin-integration.test.mjs', tests: 8 },
  { file: 'test/client-ui.test.mjs', tests: 2 },
];

let failed = false;
let totalExpected = 0;
let totalPassed = 0;
let totalTests = 0;

for (const suite of SUITES) {
  totalExpected += suite.tests;
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', suite.file],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const stdout = result.stdout || '';
  const tests = Number((stdout.match(/^# tests (\d+)$/m) || [])[1] || 0);
  const pass = Number((stdout.match(/^# pass (\d+)$/m) || [])[1] || 0);
  const fail = Number((stdout.match(/^# fail (\d+)$/m) || [])[1] || 0);
  totalTests += tests;
  totalPassed += pass;
  const good = result.status === 0 && tests === suite.tests && pass === suite.tests && fail === 0;
  console.log(`${good ? 'PASS' : 'FAIL'}  ${suite.file}  ${pass}/${tests} (expected ${suite.tests})`);
  if (!good) {
    failed = true;
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
}

console.log(`\nTOTAL  ${totalPassed}/${totalTests} passed (manifest expects ${totalExpected})`);
if (!failed && totalTests !== totalExpected) {
  console.log('COUNT MISMATCH: manifest expected count differs from total tests run');
  failed = true;
}
process.exitCode = failed ? 1 : 0;
