import { ProductType } from './enums';

export const XBOX_DEFAULT_SECOND_MAIL_LINK = 'http://mail.hc0210.top/mail/';

export type LoadedAccountKind = 'itunes' | 'xbox' | 'psn';

export interface ItunesLoadedAccountPayload {
  __loadedAccount: 'itunes';
  email: string;
  password: string;
  codeCollectLink: string;
}

export interface XboxLoadedAccountPayload {
  __loadedAccount: 'xbox';
  details?: string;
  email?: string;
  password?: string;
  secondMailLink?: string;
}

export interface PsnLoadedAccountPayload {
  __loadedAccount: 'psn';
  details?: string;
  email?: string;
  verificationKey?: string;
}

export type LoadedAccountPayload =
  | ItunesLoadedAccountPayload
  | XboxLoadedAccountPayload
  | PsnLoadedAccountPayload;

export function resolveLoadedAccountKind(product: {
  productType?: string | null;
  slug?: string | null;
  name?: string | null;
}): LoadedAccountKind | null {
  const slug = (product.slug ?? '').toLowerCase();
  const isLoadedProduct =
    product.productType === ProductType.LOADED_ACCOUNT ||
    slug.includes('loaded-account');
  if (!isLoadedProduct) return null;

  const haystack = `${slug} ${(product.name ?? '').toLowerCase()}`;
  if (haystack.includes('xbox')) return 'xbox';
  if (haystack.includes('psn')) return 'psn';
  if (haystack.includes('itunes') || haystack.includes('icloud') || haystack.includes('apple')) {
    return 'itunes';
  }
  return null;
}

export function getLoadedAccountWarrantyHours(kind: LoadedAccountKind): 12 | 48 | 72 {
  switch (kind) {
    case 'itunes':
      return 12;
    case 'xbox':
      return 48;
    case 'psn':
      return 72;
  }
}

export function serializeLoadedAccountPayload(payload: LoadedAccountPayload): string {
  switch (payload.__loadedAccount) {
    case 'itunes':
      return JSON.stringify({
        __loadedAccount: 'itunes',
        email: payload.email.trim(),
        password: payload.password.trim(),
        codeCollectLink: payload.codeCollectLink.trim(),
      });
    case 'xbox':
      if (typeof payload.details === 'string' && payload.details.trim()) {
        return JSON.stringify({
          __loadedAccount: 'xbox',
          details: payload.details.trim(),
        });
      }
      return JSON.stringify({
        __loadedAccount: 'xbox',
        email: (payload.email ?? '').trim(),
        password: (payload.password ?? '').trim(),
        secondMailLink: (payload.secondMailLink ?? '').trim() || XBOX_DEFAULT_SECOND_MAIL_LINK,
      });
    case 'psn':
      if (typeof payload.details === 'string' && payload.details.trim()) {
        return JSON.stringify({
          __loadedAccount: 'psn',
          details: payload.details.trim(),
        });
      }
      return JSON.stringify({
        __loadedAccount: 'psn',
        email: (payload.email ?? '').trim(),
        verificationKey: (payload.verificationKey ?? '').trim(),
      });
  }
}

export function parseLoadedAccountPayload(raw: string): LoadedAccountPayload | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('__loadedAccount')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.__loadedAccount === 'itunes') {
      const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
      const password = typeof parsed.password === 'string' ? parsed.password.trim() : '';
      const codeCollectLink =
        typeof parsed.codeCollectLink === 'string' ? parsed.codeCollectLink.trim() : '';
      if (!email || !password || !codeCollectLink) return null;
      return { __loadedAccount: 'itunes', email, password, codeCollectLink };
    }
    if (parsed.__loadedAccount === 'xbox') {
      const details = typeof parsed.details === 'string' ? parsed.details.trim() : '';
      if (details) {
        return { __loadedAccount: 'xbox', details };
      }
      const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
      const password = typeof parsed.password === 'string' ? parsed.password.trim() : '';
      const secondMailLink =
        typeof parsed.secondMailLink === 'string' && parsed.secondMailLink.trim()
          ? parsed.secondMailLink.trim()
          : XBOX_DEFAULT_SECOND_MAIL_LINK;
      if (!email || !password) return null;
      return { __loadedAccount: 'xbox', email, password, secondMailLink };
    }
    if (parsed.__loadedAccount === 'psn') {
      const details = typeof parsed.details === 'string' ? parsed.details.trim() : '';
      if (details) {
        return { __loadedAccount: 'psn', details };
      }
      const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
      const verificationKey =
        typeof parsed.verificationKey === 'string' ? parsed.verificationKey.trim() : '';
      if (!email || !verificationKey) return null;
      return { __loadedAccount: 'psn', email, verificationKey };
    }
    return null;
  } catch {
    return null;
  }
}

export function parseLoadedAccountLine(
  kind: LoadedAccountKind,
  rawLine: string,
  _defaultSecondMailLink = XBOX_DEFAULT_SECOND_MAIL_LINK,
): { ok: true; payload: LoadedAccountPayload } | { ok: false; error: string } {
  const trimmed = rawLine.trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty line' };
  }

  const existingJson = parseLoadedAccountPayload(trimmed);
  if (existingJson) {
    if (existingJson.__loadedAccount !== kind) {
      return {
        ok: false,
        error: `Account type mismatch: expected ${kind.toUpperCase()} but received ${existingJson.__loadedAccount.toUpperCase()}`,
      };
    }
    return { ok: true, payload: existingJson };
  }

  if (kind === 'xbox' || kind === 'psn') {
    return {
      ok: true,
      payload: { __loadedAccount: kind, details: trimmed },
    };
  }

  const parts = (trimmed.includes('|') ? trimmed.split('|') : trimmed.split('\t')).map((p) =>
    p.trim(),
  );

  const [email, password, codeCollectLink] = parts;
  if (!email || !password || !codeCollectLink) {
    return {
      ok: false,
      error: 'iTunes format must be: Email | Password | Code Collect Link',
    };
  }
  return {
    ok: true,
    payload: { __loadedAccount: 'itunes', email, password, codeCollectLink },
  };
}

function maskEmail(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at > 0) {
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at);
    const prefix = local.length <= 3 ? local.slice(0, 1) : local.slice(0, 3);
    return `${prefix}***${domain}`;
  }
  if (trimmed.length <= 4) return '****';
  return `${trimmed.slice(0, 3)}***${trimmed.slice(-2)}`;
}

function maskRawDetails(details: string): string {
  const emailMatch = details.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (emailMatch?.[0]) {
    return maskEmail(emailMatch[0]);
  }
  const firstLine =
    details
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? details.trim();
  if (firstLine.length <= 4) return '****';
  return `${firstLine.slice(0, 3)}***${firstLine.slice(-3)}`;
}

export function maskLoadedAccountPayload(payload: LoadedAccountPayload): string {
  switch (payload.__loadedAccount) {
    case 'itunes':
      return `iTunes: ${maskEmail(payload.email)}`;
    case 'xbox':
      return `Xbox: ${payload.details ? maskRawDetails(payload.details) : maskEmail(payload.email ?? '')}`;
    case 'psn':
      return `PSN: ${payload.details ? maskRawDetails(payload.details) : maskEmail(payload.email ?? '')}`;
  }
}

export function formatLoadedAccountPlaintext(payload: LoadedAccountPayload): string {
  switch (payload.__loadedAccount) {
    case 'itunes':
      return [
        `iCloud Mail : ${payload.email}`,
        `Password  : ${payload.password}`,
        `Code Collect Link : ${payload.codeCollectLink}`,
      ].join('\n');
    case 'xbox':
      if (payload.details) return payload.details;
      return [
        `Email : ${payload.email ?? ''}`,
        `Password : ${payload.password ?? ''}`,
        `2nd Mail Login Link : ${payload.secondMailLink ?? XBOX_DEFAULT_SECOND_MAIL_LINK}`,
      ].join('\n');
    case 'psn':
      if (payload.details) return payload.details;
      return [
        `Email : ${payload.email ?? ''}`,
        `Verification Key : ${payload.verificationKey ?? ''}`,
      ].join('\n');
  }
}
