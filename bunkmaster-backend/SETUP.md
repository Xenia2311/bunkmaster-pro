# BunkMaster

Attendance and exam prep for a college class.

- **Attendance:** how many classes you can skip, per subject. Class reps mark the whole class, handle cancellations, make-up classes, labs and holidays.
- **Exam prep:** upload past papers, notes, books and the syllabus. See which topics keep coming back, where to read them, a day-by-day plan and printable practice papers.

`bunkmaster-backend` is Express + PostgreSQL (Prisma). `bunkmaster-frontend` is React (Vite).

## Run it on your computer

Needs Node 22 and a PostgreSQL database. **Use a separate test database**, not the live one.

```bash
cd bunkmaster-backend
cp .env.example .env        # then fill in DATABASE_URL and JWT_SECRET
npm install
npx prisma migrate deploy   # creates or updates the tables
DEMO_SEED=yes npm run seed  # optional demo class (PowerShell: $env:DEMO_SEED="yes"; npm run seed)
npm run dev
```

```bash
cd bunkmaster-frontend
cp .env.example .env
npm install
npm run dev                 # http://localhost:5173
```

Demo logins: `asha@demo.example` (class rep) and `chitra@demo.example` (student), password `demo-pass-123`. The demo papers are invented for testing.

## Update the live app

Keep the same GitHub repo, Render service, Vercel project and Supabase database. Nothing needs to be created again.

1. **Change the leaked secrets.** Old commits contain the database password and `JWT_SECRET`. In Supabase, reset the database password. In Render, open the backend's Environment page and set:
   - `DATABASE_URL`: the new **Session pooler** string from Supabase (Connect > Session pooler, ends in port 5432)
   - `JWT_SECRET`: a new long random string (everyone logs in again once)
   - `CORS_ORIGIN`: `https://bunkmaster-pro.vercel.app` (leave as it is)

   Put the same `DATABASE_URL` and `JWT_SECRET` in your local `bunkmaster-backend/.env`. There, set `CORS_ORIGIN="http://localhost:5173"` so the app also works on your computer.
2. **Back up** the database. Supabase's Free plan has no automatic backups, so run this in the SQL Editor. It copies every table into a separate schema:
   ```sql
   create schema backup_before_update;
   do $$
   declare t record;
   begin
     for t in select tablename from pg_tables where schemaname = 'public' loop
       execute format('create table backup_before_update.%I as table public.%I', t.tablename, t.tablename);
     end loop;
   end $$;
   select count(*) as tables_backed_up from pg_tables where schemaname = 'backup_before_update';
   ```
3. **Copy the files.** Copy the two folders over the ones in your repo and choose Replace. Keep your `.git` folder and `.env` files. Delete `src/middleware/auth (2).js` and `src/middleware/errorHandler (2).js` in the backend.
4. **Update the tables**, before pushing. In `bunkmaster-backend`:
   ```bash
   npm install
   npx prisma migrate status   # lists what is still to be applied; the newest is room_changes
   npx prisma migrate deploy
   ```
   If `status` shows anything else, stop and sort that out first. The current live app keeps working after this step.
5. **Push on a branch first**, try it, then merge into `main`. Render and Vercel redeploy from `main` if auto-deploy is on.

If Supabase says port 6543 (Transaction pooler), Prisma needs `?pgbouncer=true` at the end and migrations won't run through it. The Session pooler avoids both problems.

**Memory:** reading a 34-page, 21 MB scanned bundle peaked at about 490 MB in testing for the server and its reader together. Render's Free and Starter plans have 512 MB, so it is a tight fit. Pages are saved as they are read, so if the server restarts it carries on from the last page. If a file still fails, split the PDF into two or three parts.

**Speed:** the same bundle took a little over two minutes on a normal computer. A free server is many times slower, so allow up to an hour and keep the page open, because free servers sleep when nobody is using them.

## A new semester

A class rep opens Admin > Start a new semester. Students, roll numbers, batches, reps and the join code stay. The old subjects, timetable, attendance, notices and files are either kept as a view-only semester (under Sections) or deleted for the whole class. "Undo" brings a kept semester back as long as the new one has no subjects.

Kept files still take space in the database, so delete very old semesters when it fills up.

## Teachers and rooms

- **A teacher assigned later:** Admin > Subjects and teachers lists subjects without one. Add the name there.
- **A teacher replaced:** Admin > A teacher changed. It covers lectures and labs together.
- **A room changed for a day:** Today > Something changed? > Room changed. It shows on everyone's Today page for that day only, and can go on the notice board.

## Forgot password emails

They go through Brevo's web API, because Render's free plan blocks normal mail ports.

1. Sign up at brevo.com with the app's support address. Under Senders, check that address is listed and verified.
2. Open SMTP & API > API keys and generate a key. Copy it once and never put it in the code or a chat.
3. If Brevo has "Authorized IPs" blocking on for API keys, turn that blocking off. Render's address changes, so a fixed list would stop the emails. The key is then the only protection, so keep it secret.
4. In Render > Environment, add `BREVO_API_KEY`, `MAIL_FROM` (the verified address) and `APP_URL` (`https://bunkmaster-pro.vercel.app`).

A link works once, for 30 minutes, at most 3 an hour per person. Mail sent from a Gmail address through another service can land in spam. A domain of your own fixes that.

## Timetable upload

Class reps open Timetable > Upload timetable. The reader finds the table's lines, the days and times, then `subject + teacher's initials` in lectures and `batch + subject + initials + room` in labs. Full names come from the list below the table. Everything is checked by the rep before it is saved, and marked attendance is kept. It also reads the layout with days as Mo to Sa, batches as class codes (DS31 to DS34, the last digit is the batch), and lab rows of room, subject and batch. "DTL" next to "DT" is read as the DT lab. PDFs and full-size screenshots of the test samples read perfectly; photos missed a class or two out of 42. It also reads aSc Timetables pages with the room and "/AM" style teacher codes in the corners and the key in columns below. PDFs of that layout read perfectly; screenshots missed 2 to 5 of 32, mostly small print. Pictures shrunk by a chat app are refused.

**A new timetable in the middle of the semester:** upload it and give its first day. Days before that keep the old one (`TimetableVersion`), so past attendance never changes. The review shows only what is different.

**When nobody follows the timetable any more:** Today > Something changed? > We've stopped following the timetable. From then on only lectures added with "Add lectures" count.

## How the exam analysis works

1. **Read:** text comes straight from PDF, Word and PowerPoint. Scans and photos go through OCR on your own server.
2. **Split:** each paper becomes questions with marks. Mistakes can be corrected under Files > Check questions.
3. **Group:** questions with similar wording become one topic (TF-IDF, cosine similarity, average-link clustering).
4. **Rank:** by how many papers a topic appears in, with each older paper worth 85% of the next, times its usual marks.
5. **Check:** recent papers are hidden and predicted from older ones, and compared with picking topics at random. The result is shown to students.

No AI is involved in those steps and no file leaves your server. With fewer than 3 papers it makes no claim about likelihood.

**Optional AI answer outlines:** set `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` in the backend. Past questions and matching note excerpts shared with the class are then sent to that provider. Private uploads, names and attendance never are.

## Tests

```bash
cd bunkmaster-backend
npm test                    # logic, no database needed
RATE_LIMIT_DISABLED=1 npm start            # on a throwaway database, then in another terminal:
TEST_API=http://localhost:4000 npm run test:api
```

## Personal spaces

"Just for me" is a `Section` with `personal = true` and one member. It uses the same attendance, timetable and exam prep code as a class. It can't be joined or imported into, and its owner can delete it. Each person can have 4, with `PERSONAL_STORAGE_MB` (default 40) of uploads each. The free Supabase database is small, so watch its size as people sign up.

## The assistant

Class reps type a sentence ("DT sir isn't coming tomorrow") on Dashboard, Today or the Assistant page. The backend reads it with plain rules in `src/assistant/`, replies with a preview, and saves nothing. The app makes the ordinary API calls only after the rep presses the button. No AI provider is involved and no key is needed.

When a sentence is misread, add it to `tests/commands.test.js`, then adjust the rules until `npm test` passes.

## Combined files and the study plan

- **Sorting:** when uploading past papers or a syllabus, choose "Several subjects: sort it for me". The file is split at each paper or course heading. The subject comes from the printed name, then the course code, then the wording. Nothing is saved until the uploader checks the result.
- **Upload the syllabus first.** Papers with no subject printed on them are recognised by comparing them with what each subject already contains.
- **Study plan:** worked out fresh each time from the topics left, the exam dates and the time per day. Topics come from past papers, then the syllabus, then headings in the notes.
- `MAX_OCR_PAGES_COMBINED` (default 120) limits how many scanned pages are read in a combined file.

## Known limits

- Accounts imported before this version may still use a phone number as password. Ask those students to change it.
- Class timings (08:30 to 17:15) and a Monday to Friday timetable are fixed in the code. Saturday and evening lectures are added with "Add lectures" on Today or in Extra lectures.
- Reset emails need a Brevo account. Until then, a rep gives classmates one-time passwords from Members.
- Handwritten papers and heavy maths or diagrams are not read reliably.
- Uploads are stored in the database: 25 MB per file and 200 MB per class by default.

- `PAGES_PER_RUN` (default 2) is how many scanned pages are prepared before the reader restarts with clean memory.
- `SCAN_WIDTH` (default 1700) is the width scans are read at. Lower uses less memory but misreads more.
