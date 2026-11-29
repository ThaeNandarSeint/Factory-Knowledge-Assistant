import { Badge, Tooltip } from '@mantine/core';
import { useEffect, useState } from 'react';
import { fetchHealth, type HealthResponse } from '../api/client';

const POLL_MS = 30_000;

export function HealthBadge() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ctrl = new AbortController();
    const check = (): void => {
      ctrl.abort();
      ctrl = new AbortController();
      fetchHealth(ctrl.signal)
        .then((h) => {
          setHealth(h);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!ctrl.signal.aborted)
            setError(err instanceof Error ? err.message : 'API unreachable');
        });
    };
    check();
    const timer = setInterval(check, POLL_MS);
    return () => {
      clearInterval(timer);
      ctrl.abort();
    };
  }, []);

  const ok = !error && health?.status === 'ok';
  const detail = error
    ? error
    : health
      ? `Database ${health.checks.db.ok ? 'ok' : 'down'} · read-only role ${health.checks.dbReadOnly.ok ? 'ok' : 'down'}` +
        (health.checks.db.pgvector ? ` · pgvector ${health.checks.db.pgvector}` : '')
      : 'Checking…';

  return (
    <Tooltip label={detail} withArrow>
      <Badge variant="dot" color={health || error ? (ok ? 'teal' : 'red') : 'gray'} size="lg">
        {health || error ? (ok ? 'Online' : 'Degraded') : 'Checking'}
      </Badge>
    </Tooltip>
  );
}
