import assert from 'node:assert/strict';
import test from 'node:test';
import { hasCertificateEstimate, hasDomainExpiry } from '../src/utils/expiry.js';

test('hides stale certificate metadata when SSL tracking is disabled', () => {
  assert.equal(hasCertificateEstimate({ check_ssl: 0, cert_expiry: '2022-07-13T00:00:00Z' }), false);
  assert.equal(hasCertificateEstimate({ check_ssl: 1, cert_expiry: '2027-03-02T00:00:00Z' }), true);
  assert.equal(hasCertificateEstimate({ check_ssl: 1, cert_expiry: 'invalid' }), false);
});

test('keeps domain expiry visibility independent from SSL tracking', () => {
  const monitor = { check_ssl: 0, cert_expiry: '2022-07-13T00:00:00Z', check_domain: 1, domain_expiry: '2028-01-01T00:00:00Z' };
  assert.equal(hasCertificateEstimate(monitor), false);
  assert.equal(hasDomainExpiry(monitor), true);
});
