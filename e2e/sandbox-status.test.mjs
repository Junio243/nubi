import test from 'node:test';
import assert from 'node:assert/strict';
import { sandboxUnavailable } from './sandbox-status.mjs';

test('a nonzero command can report active Linux confinement', () => {
  const result = JSON.stringify({exitCode: 7, sandbox: 'linux-landlock'});
  assert.equal(sandboxUnavailable({messages: [{content: result}], sendError: {detail: result}}), false);
});

test('user text cannot diagnose host capabilities', () => {
  assert.equal(sandboxUnavailable({messages: [{content: 'sandbox unavailable'}]}), false);
});

test('a kernel refusal remains a blocker', () => {
  assert.equal(sandboxUnavailable({sendError: {detail: 'Security: This Linux kernel has no Landlock support (5.13+ required)'}}), true);
});
test('command output cannot impersonate a sandbox refusal', () => {
  const detail = 'The command did not finish successfully, so the request is not complete. sandbox unavailable';
  assert.equal(sandboxUnavailable({sendError: {detail}}), false);
});
