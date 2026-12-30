# BunkMaster Pro

**Know exactly how many lectures you can skip, and what to study when you can't.**

BunkMaster is a web app for college students. It keeps track of attendance as it happens, so you don't have to wait for the monthly defaulters' list to find out where you stand. It also turns past papers, notes and the syllabus into an exam plan.

Use it on your own, or with your whole class.

**Live app:** [bunkmaster-pro.vercel.app](https://bunkmaster-pro.vercel.app)

## Why I built it

Attendance carries marks, but students usually find out they're short of it too late. Lectures get cancelled at the last minute, timetables change mid-semester, rooms move, and extra lectures appear on Saturdays. A simple counter can't keep up with that.

BunkMaster is built around how a college week really goes.

## Two ways to use it

| | Just for me | With my class |
|---|---|---|
| Who marks attendance | You | You or your class rep (the rep's mark is final) |
| Who sets the timetable | You | The class rep (CR or SR) |
| Notes and past papers | Only you see them | Shared with the class, or kept private |
| How to start | Sign up and add your subjects | Join with a code, or create a class |

You can have both on one account. They never mix.

## Features

### Attendance
- Percentage for every subject, and how many lectures you can still skip
- Your own target, such as 75% or 90%
- Timetable upload from a PDF or photo, which you check before it's saved
- Lab batches, two-hour labs, extra lectures and online lectures
- Cancelled lectures, make-up classes, holidays and days off
- New timetables that start from a chosen date, so past days stay correct
- Semesters: put the old one away and start fresh

### For class reps
- Mark the whole class by typing only the absent (or present) roll numbers
- Post tests, deadlines and notices
- Change a teacher, or a room for one day
- Review marks that students have flagged as wrong
- Type changes in plain words, such as *"no college tomorrow"* or *"DT sir isn't coming on Monday"*. You see a preview, and nothing is saved until you confirm.

### Exam prep
- Upload past papers, notes, books and the syllabus (PDF, Word, PowerPoint or photos, including scans)
- See which topics keep coming back, and where your notes cover them
- Split one big file of past papers into separate subjects
- Get a day-by-day study plan that adjusts to your exam dates and free time
- Print practice papers

> Topic predictions are based on past papers. They're a guide for what to study first, not a promise of what will be asked.

### Accounts
- Forgot your password? Get a reset link by email and choose a new one
- Class reps can also give a classmate a one-time password if the email doesn't arrive

## How it works

```mermaid
flowchart LR
    A[React app on Vercel] -->|REST API| B[Express server on Render]
    B -->|Prisma| C[(PostgreSQL on Supabase)]
    B --> D[File reader: PDF text and OCR]
    D --> C
    B -->|Reset emails| E[Brevo]
```

- **Reading files:** uploads are read in a separate process, one at a time, so a large scan doesn't block everyone else.
- **Finding topics:** questions are grouped by similarity using TF-IDF and clustering. This needs no AI service.
- **Understanding commands:** the assistant follows fixed rules instead of an AI model, so the same sentence always means the same thing.

## Built with

| Part | Tools |
|---|---|
| Frontend | React 18, Vite, React Router |
| Backend | Node.js 22, Express, Prisma |
| Database | PostgreSQL |
| Reading files | PDF.js, Tesseract.js (OCR), Mammoth |
| Hosting | Vercel, Render, Supabase |

## Run it on your computer

You need **Node.js 22** and a **PostgreSQL** database. Use a separate test database, never the live one.

**1. Get the code**

```bash
git clone https://github.com/Xenia2311/bunkmaster-pro.git
cd bunkmaster-pro
```

**2. Start the backend**

```bash
cd bunkmaster-backend
cp .env.example .env
```

Open `.env` and fill in `DATABASE_URL` and `JWT_SECRET`. Then run:

```bash
npm install
npx prisma migrate deploy
npm run dev
```

**3. Start the frontend** in a second terminal, from the `bunkmaster-pro` folder

```bash
cd bunkmaster-frontend
cp .env.example .env
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) and create an account.

### Settings

| Backend setting | Needed? | What it's for |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | A long random string that keeps logins secure |
| `CORS_ORIGIN` | Yes | The address of the frontend |
| `BREVO_API_KEY`, `MAIL_FROM`, `APP_URL` | For reset emails | Sends "Forgot password" emails through Brevo |
| `MAX_UPLOAD_MB`, `CLASS_STORAGE_MB`, `PERSONAL_STORAGE_MB` | No | Upload and storage limits |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | No | Optional AI answer outlines. Everything else works without them. |

The frontend needs only `VITE_API_URL`, the address of the backend.

Never commit your `.env` files.

## Tests

From `bunkmaster-backend`:

```bash
npm test
```

This checks the attendance rules, timetable reading, exam prep logic and assistant commands. `npm run test:api` tests the full API and needs a running test server.

## Project structure

```
bunkmaster-pro/
├── bunkmaster-backend/
│   ├── prisma/            database tables and migrations
│   ├── src/
│   │   ├── routes/        API endpoints
│   │   ├── prep/          file reading, topics and study plans
│   │   ├── assistant/     understands typed commands
│   │   └── utils/         shared attendance and timetable code
│   └── tests/
└── bunkmaster-frontend/
    └── src/
        ├── pages/         one file for each screen
        ├── components/    shared pieces
        └── api/           calls to the backend
```

## Good to know

- Lecture times are currently set for an 8:30 to 5:15 college day, Monday to Friday. Weekend lectures are added as extra lectures.
- Handwritten notes and blurry photos may not be read correctly.
- The backend runs on a free server, so the first visit after a quiet spell can take a minute.

## What's next

- Compare your own attendance record with your class's, and see which lectures don't match
- Move a personal space into a class when your class joins
- Lecture times that each college can set

## Author

Made by [Xenia](https://github.com/Xenia2311).

Found a problem or have an idea? [Open an issue](https://github.com/Xenia2311/bunkmaster-pro/issues).
