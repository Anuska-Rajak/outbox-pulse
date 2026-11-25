# Outbox Pulse

Distributed email campaign scheduler built with **React (Vite + TypeScript + Tailwind CSS)**, **Express + TypeScript**, **BullMQ + Redis**, **Prisma**, and **Ethereal SMTP**.

---
Attached my google drive video : https://drive.google.com/file/d/1AI7ZFRUlTG53F49AVTycC5aHLMoI-eBb/view?usp=sharing
## 1. How to Run Backend (Express, Redis, DB, BullMQ Worker)

1. Install dependencies:
~~~bash
cd backend
npm install
~~~
2. Configure backend/.env using the template in Section 3.
3. Generate Prisma client and initialize the database:
~~~bash
npx prisma generate
npx prisma db push
~~~
4. Start the Express API and BullMQ worker (http://localhost:5000):
~~~bash
npm run dev
~~~

## 2. How to Run Frontend

1. Install dependencies and start Vite:
~~~bash
cd frontend
npm install
npm run dev
~~~
2. Open http://localhost:5173 in your browser and sign in with Google.

## 3. How to Set Up Ethereal Email & Environment Variables

1. Generate a free SMTP test account at https://ethereal.email/create (host: smtp.ethereal.email, port: 587).
2. Create backend/.env with:
~~~env
DATABASE_URL='file:./dev.db'
REDIS_HOST='your-redis-host'
REDIS_PORT='6379'
REDIS_PASSWORD='your-redis-password'
PORT=5000
FRONTEND_URL='http://localhost:5173'
JWT_SECRET='your-jwt-secret'
GOOGLE_CLIENT_ID='your-google-client-id'
GOOGLE_CLIENT_SECRET='your-google-client-secret'
GOOGLE_CALLBACK_URL='http://localhost:5000/api/auth/google/callback'
ETHEREAL_USER_1='your-ethereal-user@ethereal.email'
ETHEREAL_PASS_1='your-ethereal-password'
ETHEREAL_USER_2='your-ethereal-user@ethereal.email'
ETHEREAL_PASS_2='your-ethereal-password'
WORKER_CONCURRENCY=5
MIN_DELAY_MS=2000
MAX_EMAILS_PER_HOUR_PER_SENDER=200
~~~

## 4. Architecture Overview

- **How Scheduling Works:** POST /api/emails/schedule computes each recipient timestamp (startTime + index * delayBetweenSeconds), saves a SCHEDULED EmailJob record in Prisma, and enqueues a delayed BullMQ job (delay = max(0, scheduledAt - now)) in Redis.
- **How Persistence on Restart Is Handled:** Delayed jobs remain stored in Redis sorted sets alongside Prisma database state. When the server restarts, BullMQ resumes overdue and upcoming jobs automatically while deterministic jobId keys and status checks prevent duplicate sends.
- **How Rate Limiting & Concurrency Are Implemented:** The BullMQ worker runs with concurrency=5 and a global rate limiter (max 1 job per MIN_DELAY_MS=2000ms). Before sending, it atomically increments rate_limit:<senderId>:<YYYY-M-D-HH> in Redis; if hourlyLimit is exceeded, the job is marked RATE_LIMITED and rescheduled to the next UTC hour via job.moveToDelayed().

## 5. Features Implemented

### Backend (backend/)
- **Scheduler:** Single and bulk recipient scheduling with custom start time and inter-email delay.
- **Persistence:** Redis-backed BullMQ queue + Prisma ORM state surviving server restarts.
- **Rate Limiting:** Atomic Redis hourly counters per sender with automatic deferral to the next hour.
- **Concurrency:** Configurable multi-worker execution throttled by MIN_DELAY_MS.

### Frontend (frontend/)
- **Login:** Google OAuth 2.0 authentication displaying user name and avatar.
- **Dashboard:** Live Queued/Sent/Failed counters and search bar.
- **Compose:** Modal composer with manual input, .csv/.txt bulk upload, start time, delay, and hourly limit controls.
- **Tables:** Separate tabs for Scheduled (SCHEDULED, SENDING, RATE_LIMITED) and Sent & Failed (SENT, FAILED) jobs.

## 6. Assumptions, Shortcuts & Trade-offs

- **Database:** SQLite (file:./dev.db) is used for zero-setup local reproducibility; the Prisma schema is compatible with PostgreSQL.
- **Hourly Buckets:** Rate limits use fixed UTC hour buckets (YYYY-M-D-HH) in Redis for atomic INCR/EXPIRE enforcement across concurrent workers.
- **Polling:** The dashboard polls backend endpoints for live status updates to keep the API stateless.
