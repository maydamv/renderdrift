import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, generateToken } from '../lib/password.js';

describe('password hashing', () => {
  it('round-trips a valid password', () => {
    const hash = hashPassword('Admin1234*');
    assert.ok(verifyPassword('Admin1234*', hash));
  });

  it('rejects the wrong password', () => {
    const hash = hashPassword('Admin1234*');
    assert.equal(verifyPassword('Admin1234', hash), false);
    assert.equal(verifyPassword('admin1234*', hash), false);
    assert.equal(verifyPassword('', hash), false);
  });

  it('produces different hashes for the same password (random salt)', () => {
    const a = hashPassword('same-password');
    const b = hashPassword('same-password');
    assert.notEqual(a, b);
    assert.ok(verifyPassword('same-password', a));
    assert.ok(verifyPassword('same-password', b));
  });

  it('handles malformed stored hashes without throwing', () => {
    assert.equal(verifyPassword('x', ''), false);
    assert.equal(verifyPassword('x', 'not-a-hash'), false);
    assert.equal(verifyPassword('x', 'md5:abc:def'), false);
  });
});

describe('generateToken', () => {
  it('returns 64 hex chars (256-bit entropy)', () => {
    const t = generateToken();
    assert.match(t, /^[0-9a-f]{64}$/);
  });

  it('returns different tokens each call', () => {
    assert.notEqual(generateToken(), generateToken());
  });
});
