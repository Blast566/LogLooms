# LogLoom — Real-Time Log Observability Platform

LogLoom is a full-stack, real-time log observability platform built with TypeScript, Node.js, Express, PostgreSQL, Redis, and React. It combines a custom Node.js logging SDK, a log ingestion API, and a live dashboard that streams incoming logs using Server-Sent Events (SSE).

The project demonstrates custom SDK development, log batching, backend validation, bulk database writes, event-driven architecture, and real-time full-stack data flow.

## Architecture

```text
Client App
    |
    v
logloom-node SDK (batching and flushing)
    | HTTP POST
    v
Express Backend (validation and ingestion)
    |---------------------|
    v                     v
PostgreSQL             Redis Pub/Sub
(persistent logs)      (project-specific channels)
    |                     |
    |                     v
    |                Authenticated SSE
    |                     |
    +----------+----------+
               v
        React Dashboard
```

## Features

### Custom TypeScript SDK
- Configurable batch sizes and timer-based flushing.
- Serializes concurrent flushes and drains batches that arrive while a request is in flight.
- Restores failed batches to the front of the in-memory queue for a later retry.
- Hooks into Node.js process events to attempt a final flush during exceptional shutdown scenarios.

### Log Ingestion API
- Bulk PostgreSQL inserts using `pg-format`.
- Runtime payload validation with Zod.
- API-key authentication and request rate limiting.
- Persistent log storage in PostgreSQL.

### Real-Time Streaming
- Publishes each project's logs to a separate Redis channel.
- Exchanges the project API key for a short-lived, single-use stream ticket before opening SSE.
- Uses a dedicated Redis subscriber connection per SSE client and closes it when the browser disconnects.
- Reconnects the dashboard by requesting a fresh ticket.

### Interactive Dashboard
- Live log viewer and synthetic demo simulator.
- Client-side filtering by log level, environment, and search text.
- Next.js, React, and TypeScript.

## Tech Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js, React, Tailwind CSS, TypeScript |
| Backend | Node.js, Express, TypeScript |
| Validation | Zod |
| Database | PostgreSQL, `pg`, `pg-format` |
| Messaging | Redis Pub/Sub |
| Streaming | Server-Sent Events (SSE) |
| SDK | TypeScript, Fetch API, Node.js process events |

## Repository Structure

```text
LogLooms/
├── backend/             # Express API, PostgreSQL, Redis, and SSE
├── logloom-dashboard/   # Next.js dashboard
├── logloom-node/        # Custom TypeScript logging SDK
└── README.md
```

## Getting Started

### Prerequisites
- Docker and Docker Compose (recommended), or Node.js 22+, npm, PostgreSQL, and Redis.

### Run the full stack with Docker Compose

From the repository root:

```bash
docker compose up --build
```

Open the dashboard at `http://localhost:3001`. The backend health endpoint is `http://localhost:3000/health`.

Compose waits for PostgreSQL and Redis health checks before starting the backend, then waits for the backend health check before starting the dashboard. On a new database volume, PostgreSQL runs `backend/schema.sql` automatically.

The local setup seeds a `LogLoom Demo` project with the public API key `demo_api_key_123`. This key is only for synthetic portfolio-demo data. It is bundled into the public dashboard build, so never use it for real application logs or deploy it as a production credential. The dashboard exchanges it for a short-lived, single-use stream ticket; only the ticket is placed in the EventSource URL.

If you already have a database volume from an earlier version, apply the migration before starting the full stack:

```bash
docker compose up -d postgres
docker compose exec -T postgres psql -U logloom_user -d logloom_db < backend/migrations/001_reconcile_schema.sql
```

To stop the containers:

```bash
docker compose down
```

To also delete the PostgreSQL data volume and reset the database (this permanently deletes its data):

```bash
docker compose down -v
```

### Manual development setup

For manual development, start PostgreSQL and Redis, create a database, apply `backend/schema.sql`, and install dependencies in each package.

Backend:

```bash
cd backend
npm install
```

Create `backend/.env` with your local database and Redis connection details:

```env
PORT=3000
DATABASE_URL=postgresql://logloom_user:your_password@localhost:5432/logloom_db
REDIS_URL=redis://localhost:6379
FRONTEND_URL=http://localhost:3001
```

Then run:

```bash
npm run dev
```

Dashboard, in a second terminal:

```bash
cd logloom-dashboard
npm install
```

Create `logloom-dashboard/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:3000
NEXT_PUBLIC_DEMO_API_KEY=demo_api_key_123
```

Then run:

```bash
npm run dev -- --port 3001
```

### Try the pipeline
1. Open `http://localhost:3001`.
2. Open the **Demo Simulator**.
3. Click **Send All Event Types**.
4. Confirm the `INFO`, `WARN`, and `ERROR` events appear in the live log viewer.
5. Try the log-level, environment, and text filters.

### Verify the Node.js SDK

With the Docker Compose stack still running, open a second terminal:

```bash
cd logloom-test-app
npm test
```

This builds the local SDK, sends 12 sample log events through it using the synthetic demo API key, and flushes them to the backend. Confirm the new events appear in the dashboard. The demo key is only for local synthetic data.

## Engineering Decisions

### Project-scoped SSE authorization
The dashboard first sends its project API key to the stream-token endpoint. The backend creates a random ticket that expires after 60 seconds and can be consumed only once. The SSE endpoint consumes the ticket and subscribes only to `logs:stream:<project_id>`. Each connection gets its own Redis subscriber, which is closed when the browser disconnects. The demo key is public by design and is only suitable for synthetic data.

### SDK buffer draining and retries
The SDK removes a batch from the active buffer before sending it, allowing new log entries to accumulate while the request is in flight. Flushes are serialized. If transmission fails, the failed batch is restored to the front of the buffer and retried by a later flush. This queue is in memory, not durable; logs can still be lost if the process exits before a retry succeeds.

### Bulk database writes
The backend inserts a batch of log entries in one PostgreSQL operation rather than issuing one insert per event.

### Event-driven delivery
Redis Pub/Sub separates ingestion from dashboard delivery. PostgreSQL provides persistent storage, while project-specific Redis channels distribute new events to authorized SSE clients. Redis Pub/Sub is not durable, so disconnected clients may miss events published while they are offline.

### Crash-aware flushing
The SDK attempts to flush buffered entries during exceptional shutdown scenarios. This is best-effort: process termination or network failures can prevent asynchronous requests from completing, so delivery of every crash log is not guaranteed.

## What This Project Demonstrates
- Full-stack development with TypeScript and React.
- Backend API design, validation, and rate limiting.
- PostgreSQL integration and bulk data ingestion.
- Event-driven architecture with Redis Pub/Sub.
- Authenticated, project-scoped real-time streaming with SSE.
- Custom SDK design, batching, and failure-aware buffer management.
