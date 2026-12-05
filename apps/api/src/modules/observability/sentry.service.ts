import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Sentry from '@sentry/node';

const SENSITIVE_KEY_REGEX =
  /cookie|authorization|x-telegram-bot-api-secret-token|password|secret|token|apikey|api_key/i;
const TELEGRAM_BOT_TOKEN_REGEX = /bot\d+:[A-Za-z0-9_-]{10,}/g;
const BEARER_TOKEN_REGEX = /Bearer\s+[A-Za-z0-9._-]+/gi;

function scrubString(input: string): string {
  return input
    .replace(TELEGRAM_BOT_TOKEN_REGEX, 'bot[REDACTED]')
    .replace(BEARER_TOKEN_REGEX, 'Bearer [REDACTED]');
}

/** Recursively redacts credentials, cookies, headers, and Telegram bot tokens from error payloads. */
export function scrubSensitiveEventData<T>(value: T): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return scrubString(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubSensitiveEventData(item)) as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_REGEX.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = scrubSensitiveEventData(entry);
      }
    }
    return out as T;
  }
  return value;
}

@Injectable()
export class SentryService implements OnModuleInit {
  private enabled = false;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit(): void {
    const dsn = this.configService.get<string>('SENTRY_DSN')?.trim();
    if (!dsn || process.env.NODE_ENV === 'test') {
      return;
    }

    Sentry.init({
      dsn,
      environment: this.configService.get<string>('SENTRY_ENVIRONMENT') ?? 'production',
      tracesSampleRate: 0.1,
      beforeSend(event) {
        return scrubSensitiveEventData(event);
      },
    });
    this.enabled = true;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  captureException(error: unknown, context?: Record<string, unknown>): void {
    if (!this.enabled) {
      return;
    }
    Sentry.captureException(error, {
      extra: context ? scrubSensitiveEventData(context) : undefined,
    });
  }
}
