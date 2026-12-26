# Truehrs HR frontend

Standalone React JS and Vite project. Backend contracts follow [HR](https://github.com/Mrphysico/Truehrs/blob/main/server/src/routes/hr.ts), [users](https://github.com/Mrphysico/Truehrs/blob/main/server/src/routes/users.ts) and [authentication](https://github.com/Mrphysico/Truehrs/blob/main/server/src/routes/auth.ts).

## Run

Use Node 22.12+ and run `npm ci` followed by `npm run dev`. Open the printed address with `/login` to sign in. The development proxy forwards `/api/` requests to localhost port 4000. The server must include the updated HR routes.

- To start directly at sign-in during development, copy .env.example to .env.local.
- For a separate API host set VITE_API_BASE_URL to its full URL including /api and restart or rebuild. Allow the frontend origin in the API's CORS configuration. Keep credentials out of environment variables exposed to the browser.
- Without this variable the development home page shows the original offline demo. Settings → Connect API opens sign-in. The demo keeps fictional records in localStorage and never uploads them. Demo portraits come from [Random User](https://randomuser.me/photos).
- Run `npm run build` for the production dist folder. Production opens sign-in. Serve the assets with an index.html fallback for /login and route /api to the server unless a separate API URL is configured.

## Connected workspace

Login and rotating tokens use sessionStorage. Admins can add and edit people and manage companies, plants, sections, departments, designations and contractors. Managers have read-only access to the directory and organization settings. Members see their own history and attendance corrections.

### Approvals

Admins and managers can open Approvals to review leave requests, contractor bills and attendance corrections, manage exception flags and filter the audit trail. Members can request a correction from their account page and contractors from Corrections in their portal. The server must enforce role and ownership checks, prevent self-review, update attendance and write audit records.

The client expects the nine routes under /api/approvals, plus the existing sessions, contractor and users APIs. The browser fixtures in approvals.spec.js assume lists return data and pagination.totalPages, the inbox includes pendingCorrections, pendingLeaves, submittedBills and openFlagCount, and correction reviews accept status and optional reviewNote. Verify these fields and the flag enums in approvals.jsx against the deployed routes before release.

Overview shows workforce and active master counts. Card sparklines are decorative. List requests read all pages in batches of 100 for local sorting, filtering and CSV export. Employee IDs displayed in the table are employee codes. Requests use database IDs.

Use an employee profile for transfers, promotions, exits, reactivation or chronological history. Organization selectors follow company → plant → section → department. Dates entered in forms are sent at midnight UTC. An empty event date uses the server time. The server applies changes immediately even if an event date is in the future. Deleting a parent organization record also deletes its child units.

## Tests

Run `npm test` with Edge installed on Windows or Playwright Chromium elsewhere. The browser tests intercept requests using response fixtures and never require live credentials.

[Desktop demo](preview.png) · [Mobile demo](mobile.png)

## This Windows workstation

Run `./start-local.ps1` from PowerShell to start missing services. The local PostgreSQL 19 cluster in %LOCALAPPDATA%/Truehrs-dev/data listens on 127.0.0.1 port 55432. The sibling server checkout provides the compiled Express app on 127.0.0.1 port 4000. The frontend at http://localhost:5173 uses .env.local and proxies /api/ to that app. Local sign-in details are in %LOCALAPPDATA%/Truehrs-dev/login.txt. Keep that file and server/.env private.

The database already has 128 fictional workforce records plus the seeded admin. The initial import script seed-local.mjs is only for a fresh local database containing the admin alone.

Run `node --env-file=../server/.env verify-local.mjs` from this folder to check the running stack with Edge. This separate integration check sends actual writes to the local database, uses uniquely named temporary records, removes them and compares the overview before and after. See [local results](local-results.md). Do not point the development proxy at a shared or production server when running this test.

## Master list, salary structures and payroll

In connected mode, open Master list to filter the roster, select an employee for details, or download all matching records. Admins can set monthly amounts under Salary structures. Payroll lists periods and lets you open a month and select an employee for the full payslip. Managers can view and export the roster and payroll. Only admins can set salaries, generate drafts, approve or mark paid. Marking paid records a status and does not send money.

After updating the server, run `npm run prisma:deploy` and `npm run build` in the server folder and restart the API. For the local integration check run `node --env-file=../server/.env verify-payroll.mjs`. This test requires the local database, running services, seeded data and an unused November 2099. It creates and removes two test accounts and a temporary run. See [payroll results](payroll-results.md).

## Contractor portal

Contractor logins open the portal directly. HR admins and managers can select **Contractor portal** in the sidebar, then choose a contractor. Use the account icon to sign out.

- Workers and Wage rates cover registration, deployment, activation, daily pay and overtime rates. HR uses the full organization tree. Contractor accounts can reuse their own workers' existing assignments because the HR directory endpoints require HR permissions. HR can provide an initial assignment.
- Shift rosters support worker and date filters. Saving the same worker and date replaces that shift.
- Contractors submit leave requests and monthly bills. Admins and managers review them. Rejected bills can be revised and resubmitted. Recording payment does not initiate a funds transfer.
- The current server computes bill wages using present, late and excused attendance records multiplied by the current daily rate. Overtime is stored separately. The API does not expose attendance approval, supporting documents or an immutable submission history. The frontend separates submission and review roles. The server does not record creator IDs for these requests, so it cannot independently enforce different creators and reviewers for all API clients.

With a local server and the contractor migration applied, run `node --env-file=../server/.env verify-contractor.mjs` to exercise the [17 contractor operations](contractor-results.md). This writes temporary records and requires seeded organization data, localhost services and Edge. Use only the local test database.
