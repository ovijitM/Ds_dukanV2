export const FULFILLMENT_QUEUE_TRANSPORT = 'FULFILLMENT_QUEUE_TRANSPORT';
export const FULFILLMENT_API_QUEUE = 'fulfillment-api';
export const FULFILLMENT_SLA_QUEUE = 'fulfillment-sla';
export const FULFILLMENT_API_DISPATCH = 'api-dispatch';
export const FULFILLMENT_API_POLL = 'api-poll';
export const FULFILLMENT_API_RECONCILE = 'api-reconcile';
export const FULFILLMENT_MANUAL_DISPATCH = 'manual-dispatch';
export const FULFILLMENT_SLA_WARNING = 'manual-sla-warning';
export const FULFILLMENT_OTP_REMINDER = 'otp-reminder';
export const FULFILLMENT_OTP_TIMEOUT = 'otp-timeout';
export const FULFILLMENT_CREDENTIAL_PURGE = 'credential-purge';

export interface FulfillmentJob {
  orderId?: string;
  attempt?: number;
  delayMs?: number;
  requestedAtMs?: number;
  scheduleKey?: string | number;
}

export interface FulfillmentQueueTransport {
  enqueue(queue: 'api' | 'sla', name: string, data: FulfillmentJob, delayMs?: number): Promise<void>;
  close?(): Promise<void>;
}
