import type { Bindings, Monitor } from './types';

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const MAX_JSON_BYTES = 128 * 1024;
const MAX_RDAP_REDIRECTS = 2;
export const MAX_EXPIRY_SUBREQUESTS = 2 + 1 + MAX_RDAP_REDIRECTS;
const RESPONSE_TOO_LARGE = Symbol('response too large');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const normalizeHostname = (hostname: string) => hostname.toLowerCase().replace(/\.$/, '');

function parseCertificateDate(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = '', timezone = 'Z'] = match;
  const y = Number(year), m = Number(month), d = Number(day);
  if (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()
    || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  const timestamp = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${fraction}${timezone}`);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function certificateNameMatches(nameValue: unknown, hostname: string): boolean {
  if (typeof nameValue !== 'string') return false;
  return nameValue.split(/\r?\n/).some(value => {
    const name = normalizeHostname(value.trim());
    if (name === hostname) return true;
    if (!name.startsWith('*.')) return false;
    const suffix = name.slice(2);
    if (!suffix || !hostname.endsWith(`.${suffix}`)) return false;
    const label = hostname.slice(0, -(suffix.length + 1));
    return label.length > 0 && !label.includes('.');
  });
}

export function selectCertificateExpiry(
  records: unknown[], hostname: string, now = Date.now(),
): string | null {
  const normalizedHostname = normalizeHostname(hostname);
  let latestExpiry = 0;
  for (const record of records) {
    if (!isRecord(record) || !certificateNameMatches(record.name_value, normalizedHostname)) continue;
    const notBefore = parseCertificateDate(record.not_before);
    const notAfter = parseCertificateDate(record.not_after);
    if (notBefore === null || notAfter === null || notBefore > now || notAfter <= now) continue;
    latestExpiry = Math.max(latestExpiry, notAfter);
  }
  return latestExpiry ? new Date(latestExpiry).toISOString() : null;
}

async function fetchJson(
  fetcher: Fetcher, url: string, timeoutMs: number, headers?: HeadersInit, redirects = 0,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const options: RequestInit = { headers, signal: controller.signal, redirect: 'manual' };
    let response = await fetcher(url, options);
    while (redirects > 0 && [301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('Location');
      if (!location) break;
      await response.body?.cancel();
      const target = new URL(location, url);
      if (target.protocol !== 'https:') return null;
      url = target.href;
      redirects--;
      response = await fetcher(url, options);
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return null;
    }

    const reader = response.body.getReader();
    const bytes = new Uint8Array(MAX_JSON_BYTES);
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > bytes.length - length) {
        void reader.cancel().catch(() => {});
        controller.abort();
        return RESPONSE_TOO_LARGE;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCertificateExpiry(
  hostname: string, fetcher: Fetcher, now: number, timeoutMs: number,
): Promise<string | null> {
  const queries = [hostname];
  const labels = hostname.split('.');
  if (labels.length > 2) queries.push(`%.${labels.slice(1).join('.')}`);

  const responses = await Promise.all(queries.map(query => {
    const url = new URL('https://crt.sh/');
    url.searchParams.set('q', query);
    url.searchParams.set('exclude', 'expired');
    url.searchParams.set('output', 'json');
    return fetchJson(fetcher, url.toString(), timeoutMs, { 'User-Agent': 'MonitorFlare certificate expiry lookup' });
  }));
  if (responses.includes(RESPONSE_TOO_LARGE)) return null;
  const records = responses.flatMap(response => Array.isArray(response) ? response : []);
  return selectCertificateExpiry(records, hostname, now);
}

export async function lookupExpiryInfo(
  monitoredUrl: string,
  checkSsl: boolean,
  checkDomain: boolean,
  fetcher: Fetcher = fetch,
  now = Date.now(),
  timeoutMs = 10_000,
): Promise<{ certExpiry: string | null; domainExpiry: string | null }> {
  let url: URL;
  try { url = new URL(monitoredUrl); } catch { return { certExpiry: null, domainExpiry: null }; }
  const hostname = normalizeHostname(url.hostname);
  if (!hostname || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) {
    return { certExpiry: null, domainExpiry: null };
  }

  const certPromise = checkSsl && url.protocol === 'https:'
    ? fetchCertificateExpiry(hostname, fetcher, now, timeoutMs)
    : Promise.resolve(null);
  const domainPromise = checkDomain
    ? fetchJson(fetcher, `https://rdap.org/domain/${encodeURIComponent(hostname)}`, timeoutMs, undefined, MAX_RDAP_REDIRECTS).then(data => {
        if (!isRecord(data) || !Array.isArray(data.events)) return null;
        for (const event of data.events) {
          if (isRecord(event) && typeof event.eventAction === 'string' && event.eventAction.includes('expiration')
            && typeof event.eventDate === 'string' && Number.isFinite(Date.parse(event.eventDate))) return event.eventDate;
        }
        return null;
      })
    : Promise.resolve(null);

  const [certExpiry, domainExpiry] = await Promise.all([certPromise, domainPromise]);
  return { certExpiry, domainExpiry };
}

export function isExpiryRefreshDue(monitor: Monitor, now = Date.now()): boolean {
  const lastAttempt = Date.parse(monitor.check_info_status?.split('|', 1)[0] || '');
  return monitor.type === 'http' && monitor.paused !== 1 && (monitor.check_ssl === 1 || monitor.check_domain === 1)
    && (!Number.isFinite(lastAttempt) || now - lastAttempt >= 86_400_000);
}

export async function updateDomainCertInfo(env: Bindings, monitor: Monitor): Promise<void> {
  const now = Date.now();
  if (!isExpiryRefreshDue(monitor, now)) return;
  // Keep the attempt timestamp and a unique owner in the existing column.
  const generation = `${new Date(now).toISOString()}|${crypto.randomUUID()}`;
  const configuration = [monitor.id, monitor.url, monitor.type, monitor.check_ssl, monitor.check_domain];
  const match = 'id = ? AND url = ? AND type = ? AND check_ssl IS ? AND check_domain IS ? AND check_info_status IS ?';
  try {
    const claim = await env.DB.prepare(`UPDATE monitors SET check_info_status = ? WHERE ${match} AND paused IS NOT 1`)
      .bind(generation, ...configuration, monitor.check_info_status).run();
    if (!claim.meta.changes) return;

    const { certExpiry, domainExpiry } = await lookupExpiryInfo(
      monitor.url, monitor.check_ssl === 1, monitor.check_domain === 1,
    );
    await env.DB.prepare(`UPDATE monitors SET cert_expiry = ?, domain_expiry = ? WHERE ${match}`)
      .bind(certExpiry, domainExpiry, ...configuration, generation).run();
  } catch (e) {
    console.error('updateDomainCertInfo failed:', e);
  }
}
