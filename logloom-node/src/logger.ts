import { LogEntry, LogLoomOptions, LogLevel } from './types.js';

export class LogLoom {
  private apiKey: string;
  private endpointUrl: string;
  private batchSize: number;
  private flushIntervalMs: number;
  private environment: string;

  private buffer: LogEntry[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushPromise: Promise<void> | null = null;

  constructor(options: LogLoomOptions) {
    if (!options.apiKey) {
      throw new Error('[LogLoom] API key is required to initialize the logger.');
    }
    this.apiKey = options.apiKey;
    this.endpointUrl = options.endpointUrl || 'http://localhost:3000/api/v1/logs';
    this.batchSize = options.batchSize || 50;
    this.flushIntervalMs = options.flushIntervalMs || 5000;
    this.environment = options.environment || process.env.NODE_ENV || 'development';

    this.startFlushTimer();
    this.registerProcessHandlers();
  }

  private registerProcessHandlers(): void {
    process.on('unhandledRejection', (reason: unknown) => {
      const error = reason instanceof Error ? reason : new Error(String(reason));
      this.error(`Unhandled Promise Rejection: ${error.message}`, error);
      void this.flush();
    });

    process.on('uncaughtException', async (error: Error) => {
      this.error(`Uncaught Exception: ${error.message}`, error);
      await this.flush();
      process.exit(1);
    });

    process.on('beforeExit', async () => {
      await this.flush();
    });
  }

  public log(level: LogLevel, message: string, metadata?: Record<string, unknown>, error?: Error): void {
    const entry: LogEntry = {
      level,
      message,
      environment: this.environment,
      timestamp: new Date().toISOString(),
      metadata: metadata || {},
      stack_trace: error?.stack || undefined,
    };

    this.buffer.push(entry);

    if (this.buffer.length >= this.batchSize) {
      void this.flush();
    }
  }

  public info(message: string, metadata?: Record<string, unknown>): void {
    this.log('INFO', message, metadata);
  }

  public warn(message: string, metadata?: Record<string, unknown>): void {
    this.log('WARN', message, metadata);
  }

  public error(message: string, error?: Error, metadata?: Record<string, unknown>): void {
    this.log('ERROR', message, metadata, error);
  }

  public debug(message: string, metadata?: Record<string, unknown>): void {
    this.log('DEBUG', message, metadata);
  }

  private startFlushTimer(): void {
    if (this.timer) return;

    this.timer = setInterval(() => {
      if (this.buffer.length > 0) {
        void this.flush();
      }
    }, this.flushIntervalMs);

    this.timer.unref?.();
  }

  public async flush(): Promise<void> {
    if (this.flushPromise) {
      await this.flushPromise;
      return;
    }

    if (this.buffer.length === 0) return;

    this.flushPromise = (async () => {
      // Drain batches added while a previous request is in flight. If a request
      // fails, restore that batch to the front and let the next timer retry it.
      while (this.buffer.length > 0) {
        const batch = this.buffer.splice(0, this.batchSize);

        try {
          const response = await fetch(this.endpointUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-API-Key': this.apiKey,
            },
            body: JSON.stringify(batch),
          });

          if (!response.ok) {
            throw new Error(`HTTP ${response.status} ${response.statusText}`);
          }
        } catch (error) {
          this.buffer = [...batch, ...this.buffer];
          console.error('[LogLoom] Failed to transmit log batch; it will be retried.', error);
          break;
        }
      }
    })();

    try {
      await this.flushPromise;
    } finally {
      this.flushPromise = null;
    }
  }
}
