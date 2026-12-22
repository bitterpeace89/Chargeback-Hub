# Chargeback Hub

Allocate Cribl Stream, Edge, and Search usage, plus Cribl.Cloud credit consumption, to cost centers for chargeback reporting.

This README uses fixed section names and a fixed metadata table so it can be rendered as normal Markdown today and parsed into App Gallery components later.

## Summary

Chargeback Hub is a Cribl app that tracks resource usage across Worker Groups, Edge Fleets, Sources, and Search, and allocates Cribl.Cloud credit consumption by Workspace — all against one shared set of cost centers. It helps platform owners see who is using what, bill usage back to the right teams, and export statements for finance.

## What This App Does

* Primary purpose: unify infrastructure usage tracking (bytes/events) and Cribl.Cloud billing credits (dollars) into one cost-center model.
* Key capabilities:
  * Create cost centers and assign Worker Groups, Edge Fleets, Sources, Search Usage Groups, Teams, and Users to them.
  * View aggregated data throughput, event counts, and derived credits per cost center.
  * Connect to the Cribl.Cloud Billing API and allocate credit consumption to cost centers by Workspace, with percentage splits and an unallocated-usage policy.
  * Export cost-center summaries and credit chargeback statements as CSV or PDF.
* Intended users: platform owners, FinOps/finance analysts.
* Works with: Stream, Edge, Search, Cribl.Cloud.

## When To Use This App

* Billing internal teams or business units for their share of Cribl infrastructure usage.
* Reconciling Cribl.Cloud credit consumption against cost centers for finance reporting.
* Getting a single view of both infrastructure usage and credit spend by team.

## Before You Install

* Required Cribl product or deployment type: Cribl Stream and/or Edge; Cribl.Cloud for the credit-billing features (optional — the rest of the app works without Cribl.Cloud).
* Required permissions or roles: an admin must share the app (grants the policies in `config/policies.yml`); credit billing needs a Cribl.Cloud API Credential with the Billing Reader role.
* Required external systems or APIs: Cribl.Cloud management-plane Billing API (`gateway.cribl.cloud` / `gateway.cribl-staging.cloud`), only if using the Setup tab.
* Required configuration values: Cribl.Cloud Organization ID and an API Credential (Client ID/Secret), entered on the Setup tab — only needed for credit billing.
* Known limits: credit billing requires a Cribl.Cloud organization with billing enabled (organizations on the free tier report zero credit usage).

## Installation

**Latest version: 1.0.24**
Install link: https://github.com/bitterpeace89/Chargeback-Hub/releases/download/v1.0.24/Chargeback_Hub-1.0.24.tgz
Git repository: `git+https://github.com/bitterpeace89/Chargeback-Hub.git`

### Install from Git (recommended — upgrades don't need a new link)
1. In Cribl, go to Apps and choose the import from Git option.
2. Enter the repository `git+https://github.com/bitterpeace89/Chargeback-Hub.git`. Leave the version/ref empty to use the default branch (`main`), or enter a release tag such as `v1.0.24`.
3. Review the app details and complete installation.
4. Have an admin share the app with the users who need it. The app only gets its API access (see `config/policies.yml`) for users it has been shared with.

### Install from the link
1. In Cribl, go to Apps and choose the import from URL option.
2. Paste the install link above.
3. Review the app details, complete installation, and share the app as in step 4 above.

### Install from a downloaded file
1. Download the `.tgz` from the install link above (or from the [Releases page](https://github.com/bitterpeace89/Chargeback-Hub/releases)).
2. In Cribl, go to Apps and choose import from file.
3. Upload the downloaded `.tgz` file, review the app details, complete installation, and share the app as above.

### Upgrading
An app installed from Git remembers its repository: use the app's upgrade action in Cribl and it pulls the newer version from the same repository. Apps installed from a link or file are upgraded by importing the newer `.tgz`. Each release on the Releases page lists its own install link.

## Configuration

| Setting | Required | Description | Example | Scope |
|---|---|---|---|---|
| Cost centers | No | Created on the Cost Centers tab; everything else is optional until cost centers exist. | "Engineering" | shared |
| Cribl.Cloud Organization ID | Only for credit billing | From Cribl.Cloud Organization settings; one per environment (production/staging). | `happy-otter-x1y2z3` | shared |
| Billing API Credential | Only for credit billing | Client ID/Secret for a Cribl.Cloud API Credential with the Billing Reader role, entered on Setup. Stored encrypted; never shown again. | — | shared |
| Price per credit | Only for credit billing | Your contract's effective rate; defaults to 1 (list price). | `0.85` | shared |
| Workspace rules | Only for credit billing | Percent splits assigning each Workspace's credits to cost centers. | `main → Engineering 100%` | shared |

Settings are shared app-wide (stored in this app's KV store), not per-user. If credit billing fields are left blank, the Setup and Credit Report tabs show demo data instead of failing.

## How To Use

### Typical Workflow
1. Open the app from the Apps page.
2. Create cost centers on the Cost Centers tab and assign Worker Groups, Edge Fleets, Sources, Teams, or Users.
3. (Optional) On the Setup tab, connect a Cribl.Cloud Billing API credential and assign Workspaces to cost centers.
4. Review aggregated usage on the Summary tab and credit allocation on the Credit Report tab.
5. Export CSV/PDF statements as needed.

### First-Run Checklist
* Create at least one cost center.
* Assign Worker Groups/Edge Fleets/Sources to it.
* If billing credits are needed, enter an Organization ID and API Credential on Setup, then add Workspace rules.

## Permissions

The app uses only the Cribl product API paths declared in `config/policies.yml` (Worker Groups, Edge Fleets, Sources, Teams, Users, system metrics, and Search usage groups/datasets) — `policiesOnly` (Strict mode). If a call isn't covered (for example, Search Usage Groups on an on-prem deployment that doesn't have them), the app degrades gracefully and shows an empty section rather than failing.

### Cribl API Endpoints Used

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/products/stream/groups`, `/products/stream/groups/*` | List Worker Groups |
| GET | `/products/edge/groups`, `/products/edge/groups/*`, `/products/edge/workers` | List Edge Fleets and node counts |
| GET | `/m/*/system/inputs`, `/m/*/system/inputs/*` | List Sources per group |
| GET | `/system/teams`, `/system/teams/*`, `/system/teams/*/users` | List Teams and members |
| GET | `/system/users`, `/system/users/*` | List Users |
| POST | `/system/metrics/query` | Usage metrics for groups/sources (also used by the history capture) |
| GET | `/system-insights/ttl`, `/system-insights/metrics`, `/system/settings/insights` | Read-only Insights retention checks (Troubleshooting diagnostics) |
| POST | `/insights/metrics/query` | Read-only Insights history check (Troubleshooting diagnostics; Cribl.Cloud only) |
| POST/GET | `/m/default_search/search/jobs`, `.../jobs/*/results` | The history capture runs fixed, read-only, private Search jobs against the Lake dataset `cribl_metrics` (built only in backend code; `policies.yml` cannot restrict query text, so share this app only with people who manage chargeback). Also lists Search jobs for per-user usage |
| GET | `/search/usage-groups`, `/m/default_search/search/usage-groups` | Search Usage Groups (Cribl.Cloud only) |
| GET | `/search/datasets`, `/m/default_search/search/datasets` | Dataset usage stats |

## External API Access

### Default Configuration
* `default/proxies.yml` — declares `login.cribl.cloud`/`gateway.cribl.cloud` (and the staging equivalents), used only by the `billing-token` backend endpoint and the Setup/Credit Report tabs.
* `default/policies.yml` — the Cribl product API paths above.

### External Endpoints
* `login.cribl.cloud` / `login.cribl-staging.cloud` — OAuth2 token exchange for the Billing API credential (backend-only; the client secret never reaches the browser).
* `gateway.cribl.cloud` / `gateway.cribl-staging.cloud` — Cribl.Cloud management-plane Billing API (credit consumption, Workspace list).

If you never configure a Billing API credential, the app makes no external calls.

## Data And Storage

* Usage history: Cribl's live metrics store keeps full data for only about a day, but Cribl Lake's `cribl_metrics` dataset keeps about a month. A scheduled backend endpoint (`history-snapshot`, every 6 hours, or **Capture history now** under Setup > Troubleshooting) reads Lake with one fixed query and saves daily in/out bytes and events per Worker Group and Edge Fleet into KV keys `history/YYYY-MM`; days Lake doesn't have yet are never guessed. If Lake can't be read, only today and yesterday are saved from live metrics. Nothing else is saved (no sources, hostnames or users), and anything older than 1 year is deleted. Each run also compares Lake with live metrics over recent hours and shows the result under Setup > Troubleshooting. Time ranges longer than a day add the saved days, and the app shows a notice listing any days with no data.
* Search usage history: a second scheduled endpoint (`search-history-snapshot`, every 6 hours, also run by **Capture history now**) reads the Search job list and saves, per user per day, the number of jobs, CPU seconds and bytes scanned into KV keys `history-search/YYYY-MM`. User ids and display names (usually emails) are stored because per-user usage is what gets charged back; query text, datasets and results are not. Days are final one day after they end, and entries older than 1 year are deleted. **Reset app** clears all saved history.
* Cost center change log: every cost center records who created and last changed it, and the last 200 changes (create/update/delete/reset, user name and cost center name) are kept in KV key `audit/cost-centers` and listed under Setup > Recent cost center changes. **Reset app** keeps this log.
* Cost centers: KV keys under `cost-centers/<id>`, shared app-wide.
* Billing settings (data source, Organization IDs, credit rate, Workspace rules): KV key `billing/config`, shared app-wide.
* Billing API credential and bearer token: encrypted KV keys (`billingClientBasic[Staging]`, `billingToken[Staging]`), write-only from the browser — only the backend `billing-token` endpoint (refreshed every 12 hours, and on demand) and the platform proxy can read them.
* No data is sent anywhere outside Cribl and the declared Cribl.Cloud endpoints above.

## Support

### Internal Only
This app is intended for internal use. Contact: Adam Perry.

## Known Limitations

* Saved history covers Worker Group / Edge Fleet totals and per-user Search usage; per-source figures still come from live data. Saved history uses whole UTC days, so a range edge that falls mid-day uses live data for that partial day. Search history starts when this version is installed and can only capture jobs Cribl still lists at that point. Per-source figures cover only about the last day. History before the first day in Lake (about a month before install) cannot be recovered.
* The app reads at most 3,000 Search jobs per time range live (6 pages of 500); beyond that it says so, and days already saved are used instead.
* The Search Usage "By Dataset" view and the Summary tab's byte/event figures are illustrative pending real usage-metrics wiring (`/system/metrics/query`) — see code comments for the exact gaps.
* Credit billing requires a Cribl.Cloud organization with billing enabled; free-tier organizations report zero credits.
* Cost centers, billing settings and the billing credential are shared app-wide, and anyone the app is shared with can change them or use **Reset app**. The app has no per-user permissions or audit trail, so share it only with people you trust to manage chargeback data. Changes to cost centers are listed under Setup.
* Edge node counts are not yet broken out per cost center. The Edge Fleets "Nodes" column comes from the nodes API; when that returns nothing, from the edge node summary filtered per fleet (used only if the per-fleet counts add up to the overall total); otherwise it shows "—". Use Setup > Troubleshooting diagnostics to see what your environment reports.

## Troubleshooting

### The App Opens But Some Features Do Not Work
Possible causes:
* Missing permissions (admin hasn't shared the app, or Strict mode is off and the signed-in user lacks the underlying role)
* No cost centers created yet
* On-prem deployment without Search Usage Groups (Cribl.Cloud-only feature)

### The App Cannot Connect To The Billing API
Check:
* The Organization ID and environment (production/staging) on Setup
* The API Credential has the Billing Reader role
* Use "Test connection" on the Setup tab for a specific error

### The App Works Locally But Not In Cribl
Check:
* `config/proxies.yml`/`config/policies.yml` match what's declared in this README
* The backend endpoint built successfully (`npm run build` runs `apps build`)

## Development

```bash
npm install
npm run dev
npm test
npm run package
```

* Source lives in `src/` (frontend) and `backend/` (the `billing-token` endpoint).
* Shared billing/credit-allocation logic lives in `src/lib/chargeback/` and `src/lib/billing/`; it's covered by `vitest` unit tests (`npm test`).
* Releases: publish the tarball's SHA-256 (`shasum -a 256 build/Chargeback_Hub-X.Y.Z.tgz`) in the release notes so installs can be verified, and install from a release tag rather than `main`.
* `npm run build` runs `apps build`, which bundles the backend endpoint into one file before packaging.
* For local development against the real Billing API outside Cribl, copy `.env.example` to `.env.local` and fill in a Cribl.Cloud API Credential; see `vite.config.ts`.

## Project Layout

```text
src/
  App.tsx
  api.ts                 Cribl product API calls (groups, sources, teams, users, cost centers)
  hooks.ts               Data-fetching hooks for the tabs above
  lib/
    billing/             Cribl.Cloud Billing API client, auth/token flow, demo data
    chargeback/          Cost-center allocation engine, settings, CSV export
    env.ts, kv.ts, usage.ts, format.ts
  components/            Dashboard tabs (Summary, Cost Centers, Setup, Credit Report, ...)
shared/
  cloudEnv.ts             Cribl.Cloud environment (production/staging) constants, shared by frontend and backend
backend/
  billingToken.ts         Refreshes the Billing API bearer token server-side
config/
  backend.yml             Backend endpoint declaration
  policies.yml            Cribl API access grants
  proxies.yml             External domain declarations (login/gateway.cribl.cloud)
  schedules.yml           12-hour token-refresh schedule
```

## Versioning And Releases

`npm run package` increments the patch version by default (`--minor`/`--major`/`--version X.Y.Z` to choose otherwise). Each packaged `.tgz` under `build/` is a reproducible install artifact.

Set the version first (`npm pkg set version=X.Y.Z`), then run `npm run build` and `npx apps package --version X.Y.Z`, so the version shown in the app matches the package. To keep Git installs working, after packaging run `rm -rf default static && tar -xzf build/Chargeback_Hub-X.Y.Z.tgz default static` and commit the refreshed `default/` and `static/` folders at the repo root with the release.

## License

Internal use only; no LICENSE file is shipped with this app.

## App Metadata

| Field | Value |
|---|---|
| App Name | Chargeback Hub |
| App ID | Chargeback_Hub |
| Version | see `package.json` |
| Author | Adam Perry, Justin Des Lauriers |
| Support Model | internal-only |
| Support Label | Internal Only |
| Support Contact | Adam Perry, Justin Des Lauriers |
| License | Internal use only |
| Product Tags | stream, edge, search |
| Category | FinOps / Chargeback |
| Audience | platform-owner, analyst |
| Availability | internal |
| Requires External Access | yes (Cribl.Cloud Billing API, only when configured) |
| README Schema Version | 1.0 |
