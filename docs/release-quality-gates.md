# Release quality gates

The repository enforces the following checks before a production release:

- `npm run test:coverage` runs script, API, web, migration, shared-package, and Supabase tests. API and web coverage thresholds prevent regressions below the current baseline, with higher thresholds for critical middleware, services, hooks, and utilities.
- `npm run build` creates the production API Worker and web bundles.
- `npm run budget` checks gzip limits for the web entry bundle, CSS, lazy chunks, static assets, and API Worker.
- `npm run test:e2e` runs the local browser regression suite.
- `npm run audit:prod` rejects known production dependency vulnerabilities.

The 01 CI and Staging workflow provisions disposable accounts for requester, technician, approver, manager, administrator, and vendor journeys. It cleans those records up after the serial test suite, so permanent UAT credentials are not required. The workflow still requires the staging Supabase URL, anonymous key, service-role key, and Turnstile test configuration.

The 04 Maintenance workflow runs health checks manually against the selected environment, defaulting to staging. It reports failures in the run without creating or commenting on issues. See [workflows.md](workflows.md).

Required variables:

- `PRODUCTION_WEB_URL` — repository variable for the monitor, environment variable for the deploy workflow
- `PRODUCTION_API_URL` — repository variable for the monitor, environment variable for the deploy workflow

Optional overrides:

- `SLO_WEB_MAX_MS` (default: `3000`)
- `SLO_API_LIVE_MAX_MS` (default: `1500`)
- `SLO_API_READY_MAX_MS` (default: `3000`)
- `SLO_DATABASE_MAX_MS` (default: `1500`)
- `HEALTHCHECK_ATTEMPTS` (default: `3`)
- `HEALTHCHECK_TIMEOUT_MS` (default: `8000`)

Run the same production probe locally with `npm run health:production` after setting the two required URLs.

The manual backup operation retains storage/database integrity verification and encrypted recovery archives. Production release evidence is accepted only from delivery.yml after successful CI, all live tests and hosted staging deployment for the exact master SHA.
