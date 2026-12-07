import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { lookupExpiryInfo, selectCertificateExpiry, updateDomainCertInfo } from '../src/expiry.ts';

const now = Date.parse('2026-12-07T12:00:00Z');
const record = (name_value: string, not_after = '2027-03-02 10:00:00', not_before = '2026-12-02 10:00:00') => ({
  name_value, not_before, not_after,
});

test('selects valid exact and single-label wildcard certificate names', () => {
  assert.equal(selectCertificateExpiry([record('api.example.com')], 'api.example.com', now), '2027-03-02T10:00:00.000Z');
  assert.equal(selectCertificateExpiry([record('*.example.com')], 'api.example.com', now), '2027-03-02T10:00:00.000Z');
  assert.equal(selectCertificateExpiry([record('example.com\nsibling.example.com')], 'api.example.com', now), null);
  assert.equal(selectCertificateExpiry([record('*.example.com')], 'deep.api.example.com', now), null);
});

test('rejects expired, future, and malformed certificate dates', () => {
  assert.equal(selectCertificateExpiry([record('api.example.com', '2022-07-13 00:00:00')], 'api.example.com', now), null);
  assert.equal(selectCertificateExpiry([record('api.example.com', undefined, '2027-01-01 00:00:00')], 'api.example.com', now), null);
  assert.equal(selectCertificateExpiry([record('api.example.com', 'not-a-date')], 'api.example.com', now), null);
});

test('selects the matching valid certificate with the latest expiry', () => {
  const expiry = selectCertificateExpiry([
    record('api.example.com', '2027-01-01 00:00:00'),
    record('api.example.com', '2027-04-01T00:00:00Z'),
  ], 'api.example.com', now);
  assert.equal(expiry, '2027-04-01T00:00:00.000Z');
});

test('queries exact and applicable wildcard names and handles an empty response', async () => {
  const queries: string[] = [];
  const fetcher = async (input: RequestInfo | URL) => {
    const url = new URL(input.toString());
    queries.push(url.searchParams.get('q') || '');
    assert.equal(url.searchParams.get('exclude'), 'expired');
    return Response.json([]);
  };
  assert.deepEqual(await lookupExpiryInfo('https://api.example.com', true, false, fetcher, now), {
    certExpiry: null, domainExpiry: null,
  });
  assert.deepEqual(queries.sort(), ['%.example.com', 'api.example.com']);
});

test('handles failed and timed-out certificate requests', async () => {
  const failed = () => Promise.reject(new Error('network failure'));
  assert.equal((await lookupExpiryInfo('https://api.example.com', true, false, failed, now)).certExpiry, null);

  const timedOut = (_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  assert.equal((await lookupExpiryInfo('https://api.example.com', true, false, timedOut, now, 1)).certExpiry, null);
});

test('skips SSL when disabled while keeping domain expiry independent', async () => {
  const requested: string[] = [];
  const fetcher = async (input: RequestInfo | URL) => {
    const url = input.toString();
    requested.push(url);
    return Response.json({ events: [{ eventAction: 'expiration', eventDate: '2028-01-01T00:00:00Z' }] });
  };
  const result = await lookupExpiryInfo('https://api.example.com', false, true, fetcher, now);
  assert.deepEqual(result, { certExpiry: null, domainExpiry: '2028-01-01T00:00:00Z' });
  assert.equal(requested.length, 1);
  assert.match(requested[0], /^https:\/\/rdap\.org\//);
});

test('skips SSL certificate lookup for non-HTTPS URLs', async () => {
  let requests = 0;
  await lookupExpiryInfo('http://api.example.com', true, false, async () => {
    requests++;
    return Response.json([]);
  }, now);
  assert.equal(requests, 0);
});

const domainEvent = { eventAction: 'expiration', eventDate: '2028-01-01T00:00:00Z' };
const cert = record('example.com');
const expected = { certExpiry: '2027-03-02T10:00:00.000Z', domainExpiry: domainEvent.eventDate };
const isRdap = (input: RequestInfo | URL) => new URL(input.toString()).hostname === 'rdap.org';

test('ignores null and malformed provider records and still uses valid records', async () => {
  const result = await lookupExpiryInfo('https://example.com', true, true, async input => {
    const invalid = [null, 42, 'invalid', [], { name_value: {}, eventAction: 'expiration', eventDate: 'invalid' }];
    return Response.json(isRdap(input) ? { events: [...invalid, domainEvent] } : [...invalid, cert]);
  }, now);
  assert.deepEqual(result, expected);
});

test('provider failures leave the other provider result intact', async () => {
  const ctFailed = await lookupExpiryInfo('https://example.com', true, true, async input =>
    isRdap(input) ? Response.json({ events: [domainEvent] }) : new Response('invalid json'), now);
  assert.deepEqual(ctFailed, { ...expected, certExpiry: null });
  const rdapFailed = await lookupExpiryInfo('https://example.com', true, true, async input =>
    isRdap(input) ? new Response(null, { status: 503 }) : Response.json([cert]), now);
  assert.deepEqual(rdapFailed, { ...expected, domainExpiry: null });
});

test('cancels oversized streams despite a small advertised length', async () => {
  let cancelled = false;
  const fetcher = async (input: RequestInfo | URL) => {
    if (isRdap(input)) return Response.json({ events: [domainEvent] });
    if (new URL(input.toString()).searchParams.get('q') === 'api.example.com') {
      return Response.json([record('api.example.com')]);
    }
    return new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); },
      cancel() { cancelled = true; },
    }), { headers: { 'Content-Length': '1' } });
  };
  assert.deepEqual(await lookupExpiryInfo('https://api.example.com', true, true, fetcher, now), {
    ...expected, certExpiry: null,
  });
  assert.equal(cancelled, true);
});

test('follows RDAP HTTPS redirects within the metadata subrequest budget', async () => {
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(init?.redirect, 'manual');
    return isRdap(input)
      ? Response.redirect('https://registry.example/domain/example.com')
      : Response.json({ events: [domainEvent] });
  };
  assert.equal((await lookupExpiryInfo('https://example.com', false, true, fetcher, now)).domainExpiry, domainEvent.eventDate);

  let requests = 0;
  const redirectLoop = async () => {
    requests++;
    return Response.redirect('https://rdap.org/domain/example.com');
  };
  assert.equal((await lookupExpiryInfo('https://example.com', false, true, redirectLoop, now)).domainExpiry, null);
  assert.equal(requests, 3);
});

test('only the refresh owner can write across overlapping checks and configuration changes', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  db.exec("INSERT INTO monitors (name, url, check_domain) VALUES ('Test', 'https://example.com', 0)");
  const env = { DB: { prepare: (sql: string) => ({
    bind: (...args: Parameters<ReturnType<DatabaseSync['prepare']>['run']>) => ({
      run: async () => ({ meta: db.prepare(sql).run(...args) }),
    }),
  }) } };
  const readMonitor = () => db.prepare('SELECT * FROM monitors').get();
  const initial = readMonitor();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const mockedFetch = t.mock.method(globalThis, 'fetch', async () => {
    started.resolve();
    return response.promise;
  });
  const oldRefresh = updateDomainCertInfo(env, initial);
  await started.promise;
  await updateDomainCertInfo(env, initial);
  assert.equal(mockedFetch.mock.callCount(), 1);

  db.exec("UPDATE monitors SET url = 'https://example.net', check_info_status = NULL, cert_expiry = NULL");
  const newExpiry = new Date(Date.now() + 172_800_000).toISOString();
  const issued = new Date(Date.now() - 172_800_000).toISOString();
  mockedFetch.mock.mockImplementation(async () => Response.json([record('example.net', newExpiry, issued)]));
  await updateDomainCertInfo(env, readMonitor());
  const refreshed = readMonitor();
  assert.equal(refreshed.cert_expiry, newExpiry);

  response.resolve(Response.json([record('example.com', new Date(Date.now() + 86_400_000).toISOString(), issued)]));
  await oldRefresh;
  assert.deepEqual(readMonitor(), refreshed);
});
