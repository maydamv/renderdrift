/**
 * ssrf-guard.js
 * Reject URLs whose host resolves to a private/loopback/link-local address.
 *
 * The tool now accepts arbitrary user-supplied sitemap and base URLs, so
 * an unguarded fetch could be used to probe internal services (cloud
 * metadata endpoints, Redis on localhost, internal admin panels). Every
 * outbound fetch driven by user input must run through `assertPublicUrl`
 * first.
 *
 * The guard resolves DNS and rejects when *any* resolved address is
 * private — defends against attacker-controlled DNS that pairs a public
 * A record with a private AAAA, or vice versa.
 */

import dns from 'dns/promises';
import net from 'net';

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, oct) => (acc << 8) + parseInt(oct, 10), 0) >>> 0;
}

function inCidr(ip, cidr) {
  const [range, bits] = cidr.split('/');
  const mask = bits === '0' ? 0 : (~0 << (32 - parseInt(bits, 10))) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(range) & mask);
}

const PRIVATE_V4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '224.0.0.0/4',
  '240.0.0.0/4',
];

function isPrivateV4(ip) {
  return PRIVATE_V4.some((c) => inCidr(ip, c));
}

function isPrivateV6(ip) {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fe80:') || lower.startsWith('fec0:')) return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  // IPv4-mapped: ::ffff:a.b.c.d
  const m = lower.match(/^::ffff:([0-9.]+)$/);
  if (m && net.isIPv4(m[1])) return isPrivateV4(m[1]);
  return false;
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return isPrivateV4(ip);
  if (net.isIPv6(ip)) return isPrivateV6(ip);
  return false;
}

/**
 * Throws if `urlString` is malformed, uses a non-http(s) scheme, or
 * resolves to any private address. Returns the parsed URL on success.
 */
export async function assertPublicUrl(urlString) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    throw new Error(`Invalid URL: ${urlString}`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Only http(s) URLs are allowed, got ${url.protocol}`);
  }

  // Opt-in escape hatch for self-hosted setups that QA sites on the same
  // network (localhost dev servers, staging behind a VPN). Off by default.
  if (process.env.ALLOW_PRIVATE_TARGETS === 'true') {
    return url;
  }

  // WHATWG URL keeps the brackets on IPv6 hosts (`[::1]`); strip them
  // so net.isIP / dns.lookup see a normal address.
  const host = url.hostname.replace(/^\[|\]$/g, '');

  // Literal IP in the URL — check it directly, no DNS.
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) {
      throw new Error(`URL host ${host} is in a private/reserved range`);
    }
    return url;
  }

  let addrs;
  try {
    addrs = await dns.lookup(host, { all: true, verbatim: true });
  } catch (err) {
    throw new Error(`DNS lookup failed for ${host}: ${err.message}`);
  }

  for (const a of addrs) {
    if (isPrivateAddress(a.address)) {
      throw new Error(`URL host ${host} resolves to private address ${a.address}`);
    }
  }

  return url;
}
