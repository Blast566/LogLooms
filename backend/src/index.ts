import express from 'express';
import cors from 'cors';
import { pool } from './db.js';
import { validateApiKey } from './middleware/auth.js';
import crypto from 'crypto';
import { z } from 'zod';
import format from 'pg-format';
import { ingestionRateLimiter } from './middleware/rateLimiter.js';
import { redisPublisher, redisSubscriber } from './redis.js';

const app = express();
const PORT = process.env.PORT || 3000;

const allowedOrigins = [
  'http://localhost:3000',
  'http://localhost:3001',
  process.env.FRONTEND_URL,
].filter(Boolean) as string[];

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json());

app.get('/health', async (_req, res) => {
  try {
    const dbResult = await pool.query('SELECT NOW()');
    await redisPublisher.ping();
    res.status(200).json({ status: 'ok', db_time: dbResult.rows[0].now, redis: 'ok' });
  } catch {
    res.status(500).json({ status: 'error', message: 'Database or Redis connection failed' });
  }
});

app.get('/api/v1/auth-test', validateApiKey, (req, res) => {
  res.status(200).json({ message: 'Authentication successful', projectId: req.projectId });
});

const createProjectSchema = z.object({
  name: z.string().min(1, 'Project name is required').max(255),
});

app.post('/api/v1/projects', async (req, res) => {
  try {
    const parsedBody = createProjectSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }

    const { name } = parsedBody.data;
    const apiKey = `ll_${crypto.randomBytes(30).toString('hex')}`;
    const result = await pool.query(
      'INSERT INTO projects (name, api_key) VALUES ($1, $2) RETURNING id, name, api_key, created_at',
      [name, apiKey]
    );

    res.status(201).json({ message: 'Project created successfully', project: result.rows[0] });
  } catch (error) {
    console.error('Project Creation Error:', error);
    res.status(500).json({ error: 'Failed to create project' });
  }
});

const singleLogSchema = z.object({
  level: z.enum(['INFO', 'WARN', 'ERROR', 'DEBUG']),
  message: z.string().min(1, 'Log message cannot be empty'),
  stack_trace: z.string().optional(),
  environment: z.string().default('production'),
  metadata: z.record(z.string(), z.any()).default({}),
  timestamp: z.string().datetime().optional(),
});

const logBatchSchema = z.array(singleLogSchema).min(1).max(500);

app.post('/api/v1/logs', ingestionRateLimiter, validateApiKey, async (req, res) => {
  try {
    const parsedBatch = logBatchSchema.safeParse(req.body);
    if (!parsedBatch.success) {
      res.status(400).json({
        error: 'Invalid log batch format',
        details: parsedBatch.error.flatten().fieldErrors,
      });
      return;
    }

    const projectId = req.projectId;
    if (!projectId) {
      res.status(401).json({ error: 'Project authentication required' });
      return;
    }

    const values = parsedBatch.data.map((log) => [
      projectId,
      log.level,
      log.message,
      log.stack_trace || null,
      log.environment,
      JSON.stringify(log.metadata || {}),
      log.timestamp || new Date().toISOString(),
    ]);

    const query = format(
      `INSERT INTO logs (project_id, level, message, stack_trace, environment, metadata, timestamp)
       VALUES %L RETURNING id, project_id, level, message, stack_trace, environment, metadata, timestamp`,
      values
    );

    const result = await pool.query(query);
    await redisPublisher.publish(`logs:stream:${projectId}`, JSON.stringify(result.rows));

    res.status(201).json({
      message: 'Logs ingested successfully',
      ingestedCount: result.rowCount ?? result.rows.length,
    });
  } catch (error) {
    console.error('Log Ingestion Error:', error);
    res.status(500).json({ error: 'Failed to ingest log batch' });
  }
});

// EventSource cannot attach custom request headers. Exchange the project API key
// for a short-lived, single-use ticket before opening the SSE connection.
app.post('/api/v1/logs/stream-token', ingestionRateLimiter, validateApiKey, async (req, res) => {
  try {
    if (!req.projectId) {
      res.status(401).json({ error: 'Project authentication required' });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    await redisPublisher.set(`stream-ticket:${token}`, req.projectId, 'EX', 60, 'NX');
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ token, expiresIn: 60 });
  } catch (error) {
    console.error('Stream Token Error:', error);
    res.status(500).json({ error: 'Failed to create stream token' });
  }
});

app.get('/api/v1/logs/stream', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    res.status(401).json({ error: 'A valid stream token is required' });
    return;
  }

  try {
    // GETDEL makes each ticket single-use, preventing replay and cross-project access.
    const projectId = await redisPublisher.getdel(`stream-ticket:${token}`);
    if (!projectId) {
      res.status(401).json({ error: 'Stream token is invalid or expired' });
      return;
    }

    const channel = `logs:stream:${projectId}`;
    const subscriber = redisSubscriber.duplicate();
    subscriber.on('error', (error) => console.error('[Redis] SSE subscriber error:', error.message));
    let closed = false;

    const messageHandler = (receivedChannel: string, message: string) => {
      if (receivedChannel === channel && !res.writableEnded) {
        res.write(`data: ${message}\n\n`);
      }
    };

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    subscriber.on('message', messageHandler);
    res.on('close', () => {
      closed = true;
      subscriber.removeListener('message', messageHandler);
      void subscriber.unsubscribe(channel).finally(() => subscriber.quit());
    });

    await subscriber.subscribe(channel);
    if (closed) {
      subscriber.removeListener('message', messageHandler);
      await subscriber.unsubscribe(channel);
      await subscriber.quit();
    }
  } catch (error) {
    console.error('SSE Stream Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to open log stream' });
    } else {
      res.end();
    }
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
