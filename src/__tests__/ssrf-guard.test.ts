import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateAddress, assertPublicUrl } from '../lib/ssrf-guard.js';

describe('isPrivateAddress', () => {
  it('flags loopback and link-local IPv4', () => {
    assert.equal(isPrivateAddress('127.0.0.1'), true);
    assert.equal(isPrivateAddress('127.255.255.255'), true);
    assert.equal(isPrivateAddress('169.254.169.254'), true); // AWS metadata
  });

  it('flags RFC1918 ranges', () => {
    assert.equal(isPrivateAddress('10.0.0.5'), true);
    assert.equal(isPrivateAddress('172.16.5.5'), true);
    assert.equal(isPrivateAddress('172.31.255.255'), true);
    assert.equal(isPrivateAddress('192.168.1.1'), true);
  });

  it('does NOT flag boundary public IPs', () => {
    assert.equal(isPrivateAddress('11.0.0.0'), false);
    assert.equal(isPrivateAddress('172.32.0.0'), false);
    assert.equal(isPrivateAddress('192.169.0.0'), false);
    assert.equal(isPrivateAddress('8.8.8.8'), false);
    assert.equal(isPrivateAddress('1.1.1.1'), false);
  });

  it('flags IPv6 loopback / link-local / ULA', () => {
    assert.equal(isPrivateAddress('::1'), true);
    assert.equal(isPrivateAddress('fe80::1'), true);
    assert.equal(isPrivateAddress('fd12:3456:789a::1'), true);
    assert.equal(isPrivateAddress('fc00::1'), true);
  });

  it('flags IPv4-mapped private addresses', () => {
    assert.equal(isPrivateAddress('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateAddress('::ffff:10.0.0.1'), true);
  });
});

describe('assertPublicUrl', () => {
  it('rejects malformed URLs', async () => {
    await assert.rejects(() => assertPublicUrl('not a url'), /Invalid URL/);
  });

  it('rejects non-http schemes', async () => {
    await assert.rejects(() => assertPublicUrl('ftp://example.com'), /http\(s\)/);
  });

  it('rejects literal private IPs without DNS lookup', async () => {
    await assert.rejects(() => assertPublicUrl('http://127.0.0.1/abc'), /private\/reserved/);
    await assert.rejects(() => assertPublicUrl('http://169.254.169.254/'), /private\/reserved/);
    await assert.rejects(() => assertPublicUrl('http://[::1]/'), /private\/reserved/);
  });

  it('accepts a literal public IP', async () => {
    const url = await assertPublicUrl('http://1.1.1.1/');
    assert.equal(url.hostname, '1.1.1.1');
  });
});

describe('assertPublicUrl with ALLOW_PRIVATE_TARGETS', () => {
  it('accepts private hosts only when explicitly opted in', async () => {
    const previous = process.env.ALLOW_PRIVATE_TARGETS;
    try {
      delete process.env.ALLOW_PRIVATE_TARGETS;
      await assert.rejects(() => assertPublicUrl('http://127.0.0.1:4000'), /private/);

      process.env.ALLOW_PRIVATE_TARGETS = 'true';
      const url = await assertPublicUrl('http://127.0.0.1:4000');
      assert.equal(url.hostname, '127.0.0.1');
      // Scheme validation still applies when private targets are allowed.
      await assert.rejects(() => assertPublicUrl('file:///etc/passwd'), /Only http/);
    } finally {
      if (previous === undefined) delete process.env.ALLOW_PRIVATE_TARGETS;
      else process.env.ALLOW_PRIVATE_TARGETS = previous;
    }
  });
});
