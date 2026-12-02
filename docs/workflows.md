# CI/CD workflow entry points

The workflow reset replaces all seven previous files with four entry points. It keeps Supabase data, GitHub secrets and existing production deployments. No workflow runs `db reset` or clears application data.

| Actions entry | File | Trigger and purpose |
|---|---|---|
| 01 CI and Staging | `delivery.yml` | Pull requests run CI. Master, the workflow reset branch, and manual runs execute CI → staging verification → hosted staging deployment. |
| 02 Release Production | `release.yml` | Manual on master with `DEPLOY`, the existing migration/change reference, and a successful delivery run for the exact same commit. |
| 03 Security | `security.yml` | CodeQL on pull requests, master, the workflow reset branch, manual runs and the weekly schedule. |
| 04 Maintenance | `maintenance.yml` | Manual health or encrypted backup operation. The default target is staging. |

## First staging deployment

Configure these **Environment secrets** under `APP-IT-LIFE → Settings → Environments → staging`:

- `SUPABASE_URL`: HTTPS Project URL for staging.
- `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`: staging project keys.
- `SUPABASE_DB_URL`: staging Session pooler connection URI, with its database password encoded for a URL.
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account used for staging. The token needs Workers Scripts and Pages deployment access.
- `VITE_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`: a matching pair of real Turnstile keys for hosted staging. Allow `app-it-life-staging.pages.dev` in the widget. In the staging Supabase project, enable CAPTCHA protection with provider **Cloudflare Turnstile** and enter the same secret key. Keep both secrets in the staging environment and provider settings; never paste them in a PR or chat.

The optional environment variable `STAGING_PAGES_PROJECT` defaults to `app-it-life-staging`. Its name must end in `-staging`; its production branch must be `staging`. If absent in Cloudflare, the pipeline creates that isolated Direct Upload Pages project. The API uses the separate Worker `itlife-api-staging`. Production names and domains are not reused.

Run **01 CI and Staging**. It checks configuration before any migration or deploy, requires CI to pass, verifies the database URI belongs to the staging API project, previews and applies pending migrations, then executes every live browser/API suite with disposable fixtures. Skipped tests and missing personnel evidence fail the run.

After verification, the pipeline discovers the Cloudflare account hostname, deploys API code and secrets together, builds the web app with staging public configuration, and deploys the staging Pages branch. It checks the web shell, API liveness, database readiness and web-origin CORS before writing the actual URLs and commit to `staging-release-evidence`.

Hosted staging requires real Turnstile credentials and verifies the exact staging Pages hostname. Local automated browser tests retain public test keys; they do not exercise the hosted password login. Supabase Auth consumes the login token once, after the Worker has verified a separate identifier-resolution token. Do not verify the same token twice or disable CAPTCHA to make login pass. LINE notifications, LINE Login, Google Drive integration and scheduled Worker jobs remain disabled for staging. No permanent UAT account credentials are required by the disposable fixture workflow.

After hosted deployment, a person must check password login as a requester, then login and MFA as an administrator at `https://app-it-life-staging.pages.dev`. Confirm successful navigation, sign out, and verify a fresh login requires a fresh CAPTCHA token. Record the deployed commit, time and result without credentials or MFA codes. Automated role/session and Ticket checks do not replace this manual acceptance.

## Production after staging

Merge the reviewed changes, then wait for **01 CI and Staging** on the resulting master commit to pass. A branch run does not satisfy the production gate. **02 Release Production** verifies the run path, event, exact SHA, master branch, age and successful CI, live E2E and hosted deployment jobs. It remains a separate manual operation using the protected production environment and the existing configuration/migration controls in [deployment.md](deployment.md).

## Maintenance and recovery

**04 Maintenance → health** reads `STAGING_WEB_URL` / `STAGING_API_URL` for staging and `PRODUCTION_WEB_URL` / `PRODUCTION_API_URL` for production. Missing staging URLs never fall back to production URLs. Save the URLs reported by the successful staging deployment as environment variables for manual health checks.

**04 Maintenance → backup** retains database and storage checksum verification, encryption, encrypted artifact retention and optional R2/Drive copies. It is manual. Each environment uses its own secrets; staging defaults to the `itlife-staging-backups` R2 bucket. Keep the encryption key outside the backup archive and use the established [rollback instructions](rollback.md) for recovery.

The GitHub run records the source commit and evidence. An earlier application commit can be redeployed to the selected environment; that does not reverse already applied database migrations. Review migration compatibility before rollback. No production deployment or restore is triggered by resetting workflow files.
