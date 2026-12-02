'use client';

import { useEffect, useMemo, useState } from 'react';

export interface LogEntry {
  id: string;
  project_id: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  message: string;
  stack_trace?: string | null;
  environment: string;
  metadata: Record<string, unknown>;
  timestamp: string;
}

const MAX_LOGS = 5000;

export function useLogStream(streamUrl: string, apiKey: string) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [filterLevel, setFilterLevel] = useState<'ALL' | LogEntry['level']>('ALL');
  const [filterEnv, setFilterEnv] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      try {
        const tokenResponse = await fetch(`${streamUrl.replace('/stream', '/stream-token')}`, {
          method: 'POST',
          headers: { 'X-API-Key': apiKey },
          cache: 'no-store',
        });

        if (!tokenResponse.ok) {
          throw new Error(`Unable to authorize log stream: ${tokenResponse.status}`);
        }

        const { token } = (await tokenResponse.json()) as { token: string };
        if (cancelled) return;

        eventSource = new EventSource(`${streamUrl}?token=${encodeURIComponent(token)}`);
        eventSource.onmessage = (event) => {
          try {
            const incomingLogs: LogEntry | LogEntry[] = JSON.parse(event.data);
            const newEntries = Array.isArray(incomingLogs) ? incomingLogs : [incomingLogs];

            setLogs((prev) => {
              const seen = new Set(prev.map((log) => log.id));
              const unique = newEntries.filter((log) => !seen.has(log.id));
              return [...unique, ...prev].slice(0, MAX_LOGS);
            });
          } catch (error) {
            console.error('Failed to parse SSE event data:', error);
          }
        };

        eventSource.onerror = () => {
          eventSource?.close();
          eventSource = null;
          if (!cancelled) {
            reconnectTimer = setTimeout(() => void connect(), 3000);
          }
        };
      } catch (error) {
        console.error('Unable to connect to LogLoom stream:', error);
        if (!cancelled) {
          reconnectTimer = setTimeout(() => void connect(), 3000);
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      eventSource?.close();
    };
  }, [streamUrl, apiKey]);

  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      const matchesLevel = filterLevel === 'ALL' || log.level === filterLevel;
      const matchesEnv = filterEnv === 'ALL' || log.environment === filterEnv;
      const matchesSearch =
        log.message.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (log.stack_trace?.toLowerCase().includes(searchQuery.toLowerCase()) ?? false);

      return matchesLevel && matchesEnv && matchesSearch;
    });
  }, [logs, filterLevel, filterEnv, searchQuery]);

  return {
    logs: filteredLogs,
    totalCount: logs.length,
    filterLevel,
    setFilterLevel,
    filterEnv,
    setFilterEnv,
    searchQuery,
    setSearchQuery,
  };
}
