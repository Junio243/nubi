import test from 'node:test';
import assert from 'node:assert/strict';
import { isRead } from './read-policy.mjs';

test('only an exact read of the approved URL is allowed', () => {
  const url = 'https://example.com/';
  const allowed = args => isRead({scope:'goal.browser',target:JSON.stringify(args)}, url);
  assert.equal(allowed({url, steps:[{op:'read'}]}), true);
  assert.equal(allowed({url:'https://example.org/'}), false);
  assert.equal(allowed({url, steps:[{op:'read'}, {op:'click'}]}), false);
  assert.equal(allowed({url, steps:[{op:'read', selector:'input'}]}), false);
  assert.equal(allowed({url, pdf:{file:'unexpected.pdf'}}), false);
  assert.equal(isRead({scope:'goal.run_command',target:url}, url), false);
});
