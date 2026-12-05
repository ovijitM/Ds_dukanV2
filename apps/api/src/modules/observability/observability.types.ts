export const WORKER_HEARTBEAT_KEY = 'worker:heartbeat';
export const WORKER_HEARTBEAT_TTL_SECONDS = 45;
export const WORKER_HEARTBEAT_INTERVAL_MS = 15_000;

export type OpsAlertSeverity = 'info' | 'warning' | 'critical';

export interface OpsAlertInput {
  dedupKey: string;
  title: string;
  detail: string;
  severity?: OpsAlertSeverity;
  cooldownSeconds?: number;
}

export interface WorkerHeartbeatStatus {
  status: 'ok' | 'stale' | 'unknown';
  lastSeenAt: string | null;
}
