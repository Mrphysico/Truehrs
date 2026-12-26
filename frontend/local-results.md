# Truehrs local integration check

2026-12-26T08:37:27.161Z

29 operations passed through React, Vite, Express and PostgreSQL. All temporary records were removed.

| Request | HTTP status |
| --- | --- |
| DELETE /api/hr/companies/:id | 204 |
| DELETE /api/hr/contractors/:id | 204 |
| DELETE /api/hr/departments/:id | 204 |
| DELETE /api/hr/designations/:id | 204 |
| DELETE /api/hr/plants/:id | 204 |
| DELETE /api/hr/sections/:id | 204 |
| GET /api/hr/companies | 200 |
| GET /api/hr/contractors | 200 |
| GET /api/hr/departments | 200 |
| GET /api/hr/designations | 200 |
| GET /api/hr/org-tree | 200 |
| GET /api/hr/overview | 200 |
| GET /api/hr/plants | 200 |
| GET /api/hr/sections | 200 |
| GET /api/users/:id/history | 200 |
| PATCH /api/hr/companies/:id | 200 |
| PATCH /api/hr/contractors/:id | 200 |
| PATCH /api/hr/departments/:id | 200 |
| PATCH /api/hr/designations/:id | 200 |
| PATCH /api/hr/plants/:id | 200 |
| PATCH /api/hr/sections/:id | 200 |
| POST /api/hr/companies | 201 |
| POST /api/hr/contractors | 201 |
| POST /api/hr/departments | 201 |
| POST /api/hr/designations | 201 |
| POST /api/hr/plants | 201 |
| POST /api/hr/sections | 201 |
| POST /api/users/:id/exit | 200 |
| POST /api/users/:id/transfer | 200 |