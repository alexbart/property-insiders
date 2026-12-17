import assert from 'node:assert/strict';
import test from 'node:test';
import { isDarajaSandboxSuccess } from './daraja-sandbox-response.mjs';

test('accepts both regular and zero-padded Daraja sandbox success codes', () => {
  for (const ResponseCode of [0, '0', '00000000']) {
    assert.equal(isDarajaSandboxSuccess({ ok: true }, { ResponseCode }), true);
  }
});

test('rejects HTTP failures, missing codes and nonzero Daraja codes', () => {
  assert.equal(isDarajaSandboxSuccess({ ok: false }, { ResponseCode: '00000000' }), false);
  for (const body of [null, {}, { ResponseCode: '' }, { ResponseCode: '00000001' }, { ResponseCode: '400.003.02' }]) {
    assert.equal(isDarajaSandboxSuccess({ ok: true }, body), false);
  }
});
