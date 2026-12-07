# Ferdium Status

[![Status Page](https://img.shields.io/badge/status-status.ferdium.org-blue)](https://status.ferdium.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

Official uptime monitoring and public status page for [Ferdium](https://ferdium.org), powered by [MonitorFlare](https://github.com/xusteve/MonitorFlare) and hosted entirely on the Cloudflare Free plan.

**Public status page: https://status.ferdium.org**

## Monitored services

| Service | Endpoint | Category |
|---|---|---|
| Ferdium Website | https://ferdium.org | Core Services |
| Ferdium API Server | https://api.ferdium.org | Core Services |
| Ferdium Debugger | https://debug.ferdium.org | Developer Services |
| Ferdium Translator | https://translator.ferdium.org/spec | Developer Services |

All services are monitored using HTTP requests.

The configured monitoring interval is 60 seconds. Due to the current MonitorFlare scheduling implementation, the observed effective interval is approximately two minutes.

## Features

- Automated service availability monitoring.
- Public uptime history and response time charts.
- Discord downtime and recovery notifications.
- Manual incident management.
- Scheduled maintenance announcements.
- Ferdium branding with light and dark themes.
- Native Cloudflare Git deployments.
- Automatic database point-in-time recovery.
- No GitHub Actions, dedicated servers or paid infrastructure.

## Architecture

```
                   status.ferdium.org
                           |
                   Cloudflare Pages
                    (Vue frontend)
                           |
                        /api/*
                           |
                    Service Binding
                           |
                   Cloudflare Worker
                    (Hono backend)
                     /           \
              Cloudflare D1    Cron Trigger
                                    |
                              Ferdium Services
                                    |
                            Discord Notifications
```

The backend Worker is not directly accessible through a public Worker URL. API requests are forwarded through the Pages Service Binding.

All infrastructure belongs to the Ferdium Cloudflare account.

### Cloudflare resources

| Resource | Name |
|---|---|
| Cloudflare account | `ferdium` |
| DNS zone | `ferdium.org` |
| Pages project | `ferdium-status` |
| Worker | `ferdium-status-worker` |
| D1 database | `ferdium-status-db` |
| D1 binding | `DB` |
| Service Binding | `BACKEND` |
| Cron Trigger | `* * * * *` |
| Production domain | `status.ferdium.org` |
| Alternative domain | `ferdium-status.pages.dev` |

The alternative Pages domain and its deployment subdomains are protected by Cloudflare Access.

## Deployment

Deployments are managed exclusively through Cloudflare's native Git integration.

GitHub Actions are intentionally disabled.

Changes pushed to the `main` branch trigger the applicable Cloudflare production builds according to their build watch configuration.

### Backend — Cloudflare Workers

| Setting | Value |
|---|---|
| Repository | `ferdium/ferdium-status` |
| Production branch | `main` |
| Root directory | `worker` |
| Build command | None |
| Deploy command | `npm run deploy` |
| Preview deployments | Disabled |
| workers.dev | Disabled |
| Preview URLs | Disabled |

The Worker configuration is tracked in `worker/wrangler.toml`.

Runtime secrets are configured directly in Cloudflare.

### Frontend — Cloudflare Pages

| Setting | Value |
|---|---|
| Repository | `ferdium/ferdium-status` |
| Production branch | `main` |
| Root directory | `frontend` |
| Framework | Vue / Vite |
| Build command | `npm run build` |
| Build output | `dist` |
| Preview builds | Disabled |

Production environment variables:

| Variable | Value |
|---|---|
| `VITE_FOOTER_AUTHOR` | `Ferdium` |
| `VITE_FOOTER_URL` | `https://ferdium.org` |

Production Service Binding:

- Variable: `BACKEND`
- Worker: `ferdium-status-worker`

The API proxy is implemented in `frontend/public/_worker.js`.

## Administration

The administration dashboard is available at:

https://status.ferdium.org/admin

Administrator authentication is managed by MonitorFlare.

### Secrets

The following administrator credentials are configured as Cloudflare Worker secrets:

- `ADMIN_API_KEY`
- `ADMIN_PASSWORD`

Both must remain confidential and must never be committed to this repository.

Discord notifications are configured through MonitorFlare's native notification channel settings. Webhook URLs are sensitive and must not be shared publicly.

### Incident management

The administration dashboard supports:

- Creating and updating incidents.
- Resolving incidents.
- Scheduling maintenance.
- Managing monitored services.
- Configuring and testing notification channels.

Incidents are managed manually. Automatic downtime detection and Discord notifications do not automatically create public incident records.

## Cost and resource limits

The deployment is designed to operate within the Cloudflare Free plan, with no additional recurring infrastructure cost.

Relevant limits as of December 2026:

| Resource | Free plan limit |
|---|---:|
| Worker requests | 100,000/day |
| Worker CPU time | 10 ms/invocation |
| Worker subrequests | 50/request |
| Cron Triggers | 5/account |
| D1 rows read | 5,000,000/day |
| D1 rows written | 100,000/day |
| D1 queries | 50/Worker invocation |
| D1 database size | 500 MB/database |
| D1 total storage | 5 GB/account |
| D1 Time Travel | 7 days |

Applicable account-level quotas are shared with other resources in the Ferdium Cloudflare account.

Monitor resource consumption regularly through the Cloudflare dashboard. Exceeding Free plan limits may interrupt monitoring or status page availability.

Do not upgrade to a paid plan without prior approval from Ferdium maintainers.

Official documentation:

- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [Cloudflare D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)

## Backup and recovery

Cloudflare D1 Time Travel is automatically enabled and provides seven days of point-in-time recovery on the Free plan.

To inspect the database and retrieve its current recovery bookmark:

```bash
cd worker
npm ci
npx --no-install wrangler d1 info ferdium-status-db
npx --no-install wrangler d1 time-travel info ferdium-status-db
```

Database restoration must only be performed by an authorized maintainer after reviewing the consequences.

Restoration overwrites the production database.

Independent database exports and restoration testing are currently deferred.

See [Cloudflare D1 Time Travel documentation](https://developers.cloudflare.com/d1/reference/time-travel/).

### Deployment rollback

Use the Cloudflare Pages and Workers deployment histories to identify and restore a known-good application deployment, or revert the relevant Git commit.

Application rollback does not automatically restore database contents or reverse schema changes.

Verify database compatibility, runtime configuration, service bindings and monitoring functionality after any rollback.

### Legacy status page

The previous Ferdium status page, powered by Upptime, is preserved at:

https://github.com/ferdium/ferdium-status-upptime

Its Git history, historical monitoring data and incident records are retained. GitHub Actions are disabled, and the legacy implementation is no longer actively monitoring Ferdium services.

The previous GitHub Pages DNS destination was `ferdium.github.io`. Its availability and custom domain configuration must be revalidated before attempting a DNS rollback.

## Local development

Requires Node.js 22 or later.

### Backend

```bash
cd worker
npm ci
npm run dev
```

### Frontend

```bash
cd frontend
npm ci
npm run dev
```

Use local development resources. Do not execute production database migrations or remote deployment commands unintentionally.

## Upstream synchronization

This repository is derived from MonitorFlare and retains its imported Git history.

Upstream repository:

https://github.com/xusteve/MonitorFlare

To inspect upstream changes:

```bash
git remote add upstream https://github.com/xusteve/MonitorFlare.git
git fetch upstream
git log --oneline main..upstream/main
```

Skip the first command if the upstream remote is already configured.

Review upstream changes in a separate branch before merging into production.

Preserve Ferdium-specific modifications, particularly:

- Native Cloudflare deployment configuration.
- Private Worker Service Binding.
- API proxy configuration.
- Ferdium branding and metadata.
- Disabled PWA service worker.
- Removal of GitHub Actions workflows.

Do not blindly merge upstream changes into the production branch.

## Known limitations and deferred improvements

- Dependency vulnerability remediation.
- Additional application security hardening.
- Administrator login rate limiting.
- Independent database backups.
- Database restoration testing.
- Full-day and long-term resource consumption validation.
- Effective monitoring interval of approximately two minutes.
- Potential notification retry issues during extended outages.
- Automatic public incident creation is not implemented.
- Offline PWA functionality is intentionally disabled.

The deployment has undergone functional and basic authorization testing, but has not received a comprehensive security audit.

## Upstream documentation

The original MonitorFlare documentation is preserved in [README.monitorflare.md](README.monitorflare.md).

Additional upstream documentation:

[中文](README.zh.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Español](README.es.md)

These documents describe the upstream project and may contain deployment procedures or features that are not applicable to Ferdium.

## License and credits

This project is distributed under the [MIT License](LICENSE).

Based on:

- [MonitorFlare](https://github.com/xusteve/MonitorFlare)
- [Uptime-Monitor](https://github.com/nianshu2022/Uptime-Monitor)

Ferdium branding is provided by the [Ferdium branding repository](https://github.com/ferdium/ferdium-branding) and remains subject to its applicable license.

Hosted using Cloudflare Workers, Pages and D1.