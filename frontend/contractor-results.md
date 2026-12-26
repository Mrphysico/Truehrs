# Contractor portal local integration results

All 17 operations passed in Edge through React, Vite, Express and local PostgreSQL with server commit 459c87c.

| Area | API paths under /api/contractor | Checks |
| --- | --- | --- |
| Overview | GET /overview | Contractor scope and present count for today in India |
| Workers | GET and POST /workers, PATCH /workers/:id | Registration, worker type and contractor assignment, HR deployment through all four selectors |
| Shift rosters | GET and POST /rosters, DELETE /rosters/:id | Created a shift and changed its name for the same worker and date. Verified a single row before removal. |
| Leave | GET and POST /leaves, PATCH /leaves/:id/review | Contractor submission, contractor review denied with 403, manager approval |
| Wages | PUT /wages/:userId | Updated daily rate from 700 to 800 and stored overtime rate |
| Bills | POST /bills/generate, GET /bills, GET /bills/:id | One present attendance record, daily rate 800, service 55 and deduction 5 produced a net bill of 850. |
| Workflow | POST /bills/:id/submit, PATCH /bills/:id/review | Contractor review denied with 403. Manager rejection, contractor revision and resubmission, admin approval and paid status. Regeneration after payment returned 409. |
| Export | GET /bills/:id/export.csv | Confirmed filename and worker line containing one payable day and 800 wages. |

The test used temporary accounts, a worker, a contractor and attendance in a local test session. Test fixtures were removed. Marking paid only updates a local database record. No payment was sent.
