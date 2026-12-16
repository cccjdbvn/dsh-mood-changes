import test from 'node:test';
import assert from 'node:assert/strict';

import {
  textOf,
  ownerChannel,
  ownerFromSource,
  humanFromSource,
} from '../lib/source.js';

test('textOf accepts string content and joins only text blocks', () => {
  assert.equal(textOf({ content: '你好' }), '你好');
  assert.equal(textOf({ content: [{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }] }), 'ab');
  assert.equal(textOf({ content: [{ type: 'image' }] }), '');
  assert.equal(textOf(null), '');
});

test('desktop input sources count as owner; unknown non-plugin kinds do not', () => {
  assert.equal(ownerChannel('user', 'hi', []), 'desktop');
  assert.equal(ownerChannel('', 'hi', []), 'desktop');
  assert.equal(ownerChannel('rpc', 'hi', []), null);
  assert.equal(ownerChannel('action-cards', 'hi', []), null);
  assert.equal(ownerFromSource('user', 'hi', []), true);
});

test('QQ private message from a configured owner counts as qq', () => {
  const text = '[QQ · 私聊] 夏生：在吗';
  assert.equal(ownerChannel('plugin:bridge-to-world', text, ['夏生']), 'qq');
  assert.equal(ownerChannel('plugin:bridge-to-world', text, []), null);
  assert.equal(ownerChannel('plugin:bridge-to-world', text, ['别人']), null);
});

test('QQ group messages and non-owner private messages never count as owner', () => {
  assert.equal(ownerChannel('plugin:bridge-to-world', '[QQ · 群聊 369050673] 夏生：群里', ['夏生']), null);
  assert.equal(ownerChannel('plugin:bridge-to-world', '[QQ · 私聊] 别人：私聊', ['夏生']), null);
  assert.equal(ownerChannel('plugin:bridge-to-world', '没有 QQ 消息头', ['夏生']), null);
});

test('system, automated, other-plugin and self sources are rejected as owner', () => {
  for (const kind of [
    'runtime-context',
    'time-context',
    'schedule',
    'plugin:dsh-mood-changes',
    'subagent-settled',
  ]) {
    assert.equal(ownerChannel(kind, '[QQ · 私聊] 夏生：x', ['夏生']), null, kind);
  }
  assert.equal(ownerChannel('plugin:other', '普通注入', ['夏生']), null);
});

test('humanFromSource counts desk input and QQ private/group, but not scaffolds/schedule/self', () => {
  assert.equal(humanFromSource('user', 'x'), true);
  assert.equal(humanFromSource('', 'x'), true);
  assert.equal(humanFromSource('plugin:bridge-to-world', '[QQ · 群聊 1] 别人：x'), true);
  assert.equal(humanFromSource('plugin:bridge-to-world', '[QQ · 私聊] 夏生：x'), true);
  assert.equal(humanFromSource('schedule', 'x'), false);
  assert.equal(humanFromSource('runtime-context', 'x'), false);
  assert.equal(humanFromSource('plugin:dsh-mood-changes', '[QQ · 私聊] 夏生：x'), false);
  assert.equal(humanFromSource('plugin:other', '普通注入'), false);
});
