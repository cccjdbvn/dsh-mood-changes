import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('client.js no longer contains the custom settings tab or config endpoints', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.ok(!source.includes('settings.section'));
  assert.ok(!source.includes('settings.plugins.tab'));
  assert.ok(!source.includes('MoodSettingsTab'));
  assert.ok(!source.includes('/dsh-mood-changes/config'));
  assert.ok(!source.includes('/dsh-mood-changes/tuning'));
  assert.ok(source.includes('conversation.composer.dock'));
  assert.ok(source.includes('shell.overlay'));
});

test('client apply registers only the pill and overlay slots', async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false });
  let spec;
  globalThis.window = { __ModuleLoader__: { load(value) { spec = value; } } };
  try {
    const url = new URL('../client.js', import.meta.url);
    url.searchParams.set('client-test', String(Date.now()));
    await import(url.href);
  } finally {
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
  }

  assert.equal(spec.id, 'dsh-mood-changes');
  const React = {
    createElement: () => null,
    useState: (value) => [value, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
  };
  const mod = spec.factory((name) => {
    if (name === 'react') return React;
    throw new Error(`unexpected require: ${name}`);
  });

  const injects = [];
  const registered = [];
  let cleanup;
  const ctx = {
    slots: {
      inject(slot, fn) {
        injects.push(slot);
        fn();
      },
      register(args) {
        registered.push(args);
        return () => {};
      },
    },
    effect(fn) {
      cleanup = fn();
    },
    inject() {
      injects.push('ctx.inject');
    },
  };
  mod.apply(ctx);
  try {
    assert.deepEqual(injects, ['conversation.composer.dock', 'shell.overlay']);
    assert.deepEqual(registered.map((r) => r.name), ['conversation.composer.dock', 'shell.overlay']);
    assert.ok(!injects.includes('settings.section'));
    assert.ok(!injects.includes('settings.plugins.tab'));
  } finally {
    cleanup?.();
  }
});
