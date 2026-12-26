# Local payroll integration results

All nine operations passed in Edge against the local Express API and PostgreSQL, using backend commit 43e8f62.

| Request | HTTP result | Checks |
| --- | --- | --- |
| GET /api/hr/master-list | 200 | Server pagination, search, employment type and active status, profile and salary summary |
| GET /api/hr/master-list/export.csv | 200 | Filtered file name, row count and net pay |
| GET /api/hr/salary-structures | 200 | Saved employee appears in the list |
| PUT /api/hr/salary-structures/:userId | 200 | Saved basic pay verified in PostgreSQL |
| POST /api/hr/payroll/run | 201, 200 | Created a draft and replaced it using the three attendance modes. Active employee count matched the database. Contractor excluded. |
| GET /api/hr/payroll/runs | 200 | Admin and manager views |
| GET /api/hr/payroll/runs/:id | 200 | Payslip details and net pay |
| PATCH /api/hr/payroll/runs/:id/status | 200 | Draft to approved to paid, verified in PostgreSQL |
| GET /api/hr/payroll/runs/:id/export.csv | 200 | Filename, employee count and test employee net pay |

The server returned 403 for restricted manager requests and 409 for payment before approval and reruns after approval or payment. Both CSV downloads worked as a manager.

The test used November 2099, with no recorded attendance. Prorated mode returned zero pay for the test employee. Automatic mode chose full pay. Full mode returned 24,200 net on 20,000 basic, 4,000 HRA, 500 allowances and 300 deductions. The test removed the run, its payslips and both temporary accounts.

The [original 29 operations](local-results.md) and 15 regression tests also passed.
