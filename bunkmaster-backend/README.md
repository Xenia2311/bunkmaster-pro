# BunkMaster backend

Setup, deployment and tests are in the [SETUP.md](SETUP.md).

Every route except `/auth/register`, `/auth/login` and `/health` needs `Authorization: Bearer <token>`.
"Rep" means a CR or SR of that class.

| Area | Routes | Who |
|---|---|---|
| Account | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/change-password` | anyone |
| Classes | `POST /sections`, `POST /sections/join`, `GET /sections/:id`, `PATCH /sections/:id/me` (own batch) | members |
| | `PATCH /sections/:id`, `PATCH /sections/:id/members/:userId`, `POST /sections/:id/bulk-import` | rep |
| | `DELETE /sections/:id/members/:userId` | yourself, or rep |
| Subjects, timetable, holidays, notices | `/sections/:id/subjects`, `/timetable`, `/holidays`, `/announcements` | read: members, change: rep |
| Attendance | `GET .../attendance/stats`, `GET .../attendance/:date`, `PATCH .../attendance/:recordId` | own records |
| | `PATCH .../attendance/bulk`, `GET .../attendance/class/:date`, `GET .../attendance/report`, `PATCH .../attendance/catchup/:userId` | rep |
| Cancelled classes | `/sections/:id/cancellations`, `/:cid/reschedule-options`, `/:cid/reschedule`, `/:cid/unschedule` | read: members, change: rep |
| Exam prep | `GET, POST /sections/:id/prep/documents`, `GET .../documents/:did/file`, `/documents/:did/questions` | members; edit: uploader or rep |
| | `GET .../prep/subjects/:sid/analysis?examType=end`, `PUT .../prep/prepared`, `POST .../prep/subjects/:sid/guide` | members |

Exam prep code lives in `src/prep`: `extractWorker.js` (reading files), `parsePaper.js` (questions), `analysis.js` (topics and the check), `guide.js` (optional AI).
