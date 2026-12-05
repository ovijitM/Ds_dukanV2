import { StaffRole } from '@dsdukan/shared';
import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TELEGRAM_EMOJI_FETCHER,
  TelegramEmojiService,
} from '../src/modules/catalog/telegram-emoji.service';
import { StaffService } from '../src/modules/staff/staff.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

type InjectResponse = Awaited<ReturnType<NestFastifyApplication['inject']>>;

function getCookieHeader(res: InjectResponse): string {
  return res.cookies
    .filter((c) => Boolean(c.value))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeBytesResponse(bytes: Uint8Array, status = 200): Response {
  return new Response(Buffer.from(bytes), {
    status,
    headers: { 'content-type': 'application/octet-stream' },
  });
}

describe('TelegramEmojiService (unit)', () => {
  const SECRET_TOKEN = '999999:SUPER_SECRET_BOT_TOKEN_XYZ';

  function createService(fetcher: typeof fetch, token: string | undefined = SECRET_TOKEN) {
    const configService = {
      get: (key: string) => (key === 'CUSTOMER_BOT_TOKEN' ? token : undefined),
    } as unknown as ConfigService;
    return new TelegramEmojiService(configService, fetcher);
  }

  it('parses bare pack names and Telegram URLs, and rejects invalid inputs with 400', () => {
    const svc = createService(vi.fn() as unknown as typeof fetch);

    expect(svc.parseEmojiPackName('FreeFireGaming')).toBe('FreeFireGaming');
    expect(svc.parseEmojiPackName('  https://t.me/addemoji/FreeFireGaming?foo=bar#top  ')).toBe(
      'FreeFireGaming',
    );
    expect(svc.parseEmojiPackName('t.me/addstickers/GamingPack_1')).toBe('GamingPack_1');
    expect(svc.parseEmojiPackName('tg://addemoji?set=TgDeepLinkPack')).toBe('TgDeepLinkPack');

    for (const bad of ['', '   ', '../secret', '123startsWithDigit', 'bad space', 'a'.repeat(65)]) {
      expect(() => svc.parseEmojiPackName(bad)).toThrow(BadRequestException);
    }
  });

  it('resolves getStickerSet, caches metadata & fileIds, prefers thumbnail for animated/video, and never leaks bot token', async () => {
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
    const webpBytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46]);

    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/getStickerSet')) {
        return makeJsonResponse({
          ok: true,
          result: {
            name: 'GamingIcons',
            title: 'Gaming Icons',
            sticker_type: 'custom_emoji',
            stickers: [
              {
                custom_emoji_id: '5368324170671202286',
                emoji: '🎮',
                is_animated: false,
                is_video: false,
                file_id: 'file_static_1',
              },
              {
                custom_emoji_id: '5368324170671202287',
                emoji: '🔥',
                is_animated: true,
                is_video: false,
                file_id: 'file_anim_tgs',
                thumbnail: { file_id: 'file_anim_thumb_webp' },
              },
              {
                // Regular sticker without custom_emoji_id should be ignored
                emoji: '🚫',
                file_id: 'non_custom',
              },
            ],
          },
        });
      }
      if (url.includes('/getFile?file_id=file_anim_thumb_webp')) {
        return makeJsonResponse({
          ok: true,
          result: { file_id: 'file_anim_thumb_webp', file_path: 'thumbnails/thumb1.png' },
        });
      }
      if (url.includes('/getFile?file_id=file_static_1')) {
        return makeJsonResponse({
          ok: true,
          result: { file_id: 'file_static_1', file_path: 'stickers/icon1.webp' },
        });
      }
      if (url.includes(`/file/bot${SECRET_TOKEN}/thumbnails/thumb1.png`)) {
        return makeBytesResponse(pngBytes);
      }
      if (url.includes(`/file/bot${SECRET_TOKEN}/stickers/icon1.webp`)) {
        return makeBytesResponse(webpBytes);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const svc = createService(fetcher);

    const pack = await svc.getEmojiPack('https://t.me/addemoji/GamingIcons?ref=admin');
    expect(pack).toEqual({
      name: 'GamingIcons',
      title: 'Gaming Icons',
      stickerType: 'custom_emoji',
      emojis: [
        {
          customEmojiId: '5368324170671202286',
          fallbackEmoji: '🎮',
          isAnimated: false,
          isVideo: false,
          format: 'static',
          imageUrl: '/api/v1/catalog/emojis/5368324170671202286/image',
        },
        {
          customEmojiId: '5368324170671202287',
          fallbackEmoji: '🔥',
          isAnimated: true,
          isVideo: false,
          format: 'animated',
          imageUrl: '/api/v1/catalog/emojis/5368324170671202287/image',
        },
      ],
    });

    // Cached pack second call does not hit fetcher again
    await svc.getEmojiPack('GamingIcons');
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Animated emoji resolves using thumbnail file_id populated by getStickerSet
    const imgAnim = await svc.getCustomEmojiImage('5368324170671202287');
    expect(imgAnim.contentType).toBe('image/png');
    expect(Buffer.compare(imgAnim.bytes, Buffer.from(pngBytes))).toBe(0);

    // Cached image second call does not hit fetcher
    const callCountBeforeCached = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    await svc.getCustomEmojiImage('5368324170671202287');
    expect((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      callCountBeforeCached,
    );

    // Static emoji resolves webp
    const imgStatic = await svc.getCustomEmojiImage('5368324170671202286');
    expect(imgStatic.contentType).toBe('image/webp');
    expect(Buffer.compare(imgStatic.bytes, Buffer.from(webpBytes))).toBe(0);
  });

  it('falls back to getCustomEmojiStickers on cache miss, validates customEmojiId & file_path, and never leaks token on errors', async () => {
    const webpBytes = Uint8Array.from([1, 2, 3, 4]);
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/getCustomEmojiStickers')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { custom_emoji_ids?: string[] };
        if (parsed.custom_emoji_ids?.[0] === '5368324170671209999') {
          return makeJsonResponse({ ok: true, result: [] });
        }
        return makeJsonResponse({
          ok: true,
          result: [
            {
              custom_emoji_id: '5368324170671208888',
              emoji: '💎',
              is_animated: false,
              is_video: false,
              file_id: 'fallback_file_id',
            },
          ],
        });
      }
      if (url.includes('/getFile?file_id=fallback_file_id')) {
        return makeJsonResponse({
          ok: true,
          result: { file_id: 'fallback_file_id', file_path: 'stickers/gem.webp' },
        });
      }
      if (url.includes(`/file/bot${SECRET_TOKEN}/stickers/gem.webp`)) {
        return makeBytesResponse(webpBytes);
      }
      if (url.includes('/getStickerSet')) {
        return makeJsonResponse({ ok: false, error_code: 400, description: 'STICKERSET_INVALID' }, 400);
      }
      throw new Error(`Unexpected URL with ${SECRET_TOKEN}`);
    }) as unknown as typeof fetch;

    const svc = createService(fetcher);

    await expect(svc.getCustomEmojiImage('../etc/passwd')).rejects.toThrow(BadRequestException);
    await expect(svc.getCustomEmojiImage('123')).rejects.toThrow(BadRequestException);
    await expect(svc.getCustomEmojiImage('5368324170671209999')).rejects.toThrow(NotFoundException);

    const img = await svc.getCustomEmojiImage('5368324170671208888');
    expect(img.contentType).toBe('image/webp');
    expect(Buffer.compare(img.bytes, Buffer.from(webpBytes))).toBe(0);

    try {
      await svc.getEmojiPack('MissingPack');
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(NotFoundException);
      expect(String(err)).not.toContain(SECRET_TOKEN);
    }

    const noTokenSvc = createService(fetcher, '');
    await expect(noTokenSvc.getEmojiPack('GamingIcons')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('rejects path traversal in Telegram getFile file_path and never leaks token on download failure', async () => {
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/getCustomEmojiStickers')) {
        return makeJsonResponse({
          ok: true,
          result: [
            {
              custom_emoji_id: '5368324170671207777',
              emoji: '⚠️',
              file_id: 'bad_path_file',
            },
          ],
        });
      }
      if (url.includes('/getFile?file_id=bad_path_file')) {
        return makeJsonResponse({
          ok: true,
          result: { file_id: 'bad_path_file', file_path: '../secret/key' },
        });
      }
      return makeJsonResponse({ ok: false }, 500);
    }) as unknown as typeof fetch;

    const svc = createService(fetcher);
    await expect(svc.getCustomEmojiImage('5368324170671207777')).rejects.toThrow(NotFoundException);
    expect(fetcher).toHaveBeenCalledTimes(2); // did NOT call /file/bot...
  });

  it('maps Telegram 401/429/5xx errors in getEmojiPack, getCustomEmojiStickers, and getFile to 503 ServiceUnavailableException (not 404)', async () => {
    const unauthorizedFetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/getStickerSet')) {
        return makeJsonResponse({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
      }
      if (url.includes('/getCustomEmojiStickers')) {
        return makeJsonResponse(
          { ok: false, error_code: 429, description: 'Too Many Requests: retry after 5' },
          429,
        );
      }
      return makeJsonResponse({ ok: false, error_code: 502, description: 'Bad Gateway' }, 502);
    }) as unknown as typeof fetch;

    const svc = createService(unauthorizedFetcher);
    await expect(svc.getEmojiPack('GamingIcons')).rejects.toThrow(ServiceUnavailableException);
    await expect(svc.getCustomEmojiImage('5368324170671205555')).rejects.toThrow(
      ServiceUnavailableException,
    );

    const getFileFailFetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/getCustomEmojiStickers')) {
        return makeJsonResponse({
          ok: true,
          result: [
            {
              custom_emoji_id: '5368324170671206666',
              emoji: '🔥',
              file_id: 'rate_limited_file',
            },
          ],
        });
      }
      if (url.includes('/getFile')) {
        return makeJsonResponse(
          { ok: false, error_code: 401, description: 'Unauthorized' },
          401,
        );
      }
      return makeJsonResponse({ ok: false }, 500);
    }) as unknown as typeof fetch;

    const svc2 = createService(getFileFailFetcher);
    await expect(svc2.getCustomEmojiImage('5368324170671206666')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('aborts hanging Telegram API fetches using TELEGRAM_API_TIMEOUT_MS and maps timeout to 503 without leaking token', async () => {
    const hangingFetcher = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) {
            return;
          }
          if (signal.aborted) {
            reject(signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
            return;
          }
          signal.addEventListener(
            'abort',
            () => {
              reject(signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
            },
            { once: true },
          );
        }),
    ) as unknown as typeof fetch;

    const configService = {
      get: (key: string) => {
        if (key === 'CUSTOMER_BOT_TOKEN') return SECRET_TOKEN;
        if (key === 'TELEGRAM_API_TIMEOUT_MS') return '40';
        return undefined;
      },
    } as unknown as ConfigService;

    const svc = new TelegramEmojiService(configService, hangingFetcher);

    let packErr: unknown;
    try {
      await svc.getEmojiPack('HangingPack');
    } catch (err) {
      packErr = err;
    }
    expect(packErr).toBeInstanceOf(ServiceUnavailableException);
    expect((packErr as ServiceUnavailableException).getStatus()).toBe(503);
    expect(String(packErr)).not.toContain(SECRET_TOKEN);

    let imgErr: unknown;
    try {
      await svc.getCustomEmojiImage('5368324170671204444');
    } catch (err) {
      imgErr = err;
    }
    expect(imgErr).toBeInstanceOf(ServiceUnavailableException);
    expect((imgErr as ServiceUnavailableException).getStatus()).toBe(503);
    expect(String(imgErr)).not.toContain(SECRET_TOKEN);

    expect(hangingFetcher).toHaveBeenCalledTimes(2);
    for (const call of (hangingFetcher as unknown as ReturnType<typeof vi.fn>).mock.calls) {
      expect((call[1] as RequestInit | undefined)?.signal).toBeInstanceOf(AbortSignal);
    }
  });
});

describe('Catalog Telegram Emoji HTTP Endpoints & RBAC (e2e)', () => {
  const SECRET_TOKEN = '888888:E2E_SECRET_BOT_TOKEN';
  let ctx: TestApiContext;
  let managerCookie: string;
  let operatorCookie: string;
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    ctx = await createTestApiApp({
      env: {
        CUSTOMER_BOT_TOKEN: SECRET_TOKEN,
      },
    });

    const staffService = ctx.app.get(StaffService);
    const actor = { staffId: 'seed', staffEmail: 'seed@dsdukan.local' };

    await staffService.create(
      {
        email: 'emoji-mgr@dsdukan.local',
        name: 'Emoji Manager',
        password: 'ManagerPassword123!',
        role: StaffRole.MANAGER,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );
    await staffService.create(
      {
        email: 'emoji-op@dsdukan.local',
        name: 'Emoji Operator',
        password: 'OperatorPassword123!',
        role: StaffRole.OPERATOR,
        customPermissions: [],
        isActive: true,
      },
      actor,
    );

    managerCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'emoji-mgr@dsdukan.local', password: 'ManagerPassword123!' },
      }),
    );
    operatorCookie = getCookieHeader(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'emoji-op@dsdukan.local', password: 'OperatorPassword123!' },
      }),
    );
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (ctx) {
      await ctx.close();
    }
  });

  beforeEach(() => {
    const webpBytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]);
    fetchSpy = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('/getStickerSet?name=GamingPack')) {
        return makeJsonResponse({
          ok: true,
          result: {
            name: 'GamingPack',
            title: 'Gaming Pack',
            sticker_type: 'custom_emoji',
            stickers: [
              {
                custom_emoji_id: '5368324170671202286',
                emoji: '🎮',
                is_animated: false,
                is_video: false,
                file_id: 'e2e_file_1',
              },
            ],
          },
        });
      }
      if (url.includes('/getStickerSet?name=BrokenPack')) {
        return makeJsonResponse(
          { ok: false, error_code: 400, description: 'STICKERSET_INVALID' },
          400,
        );
      }
      if (url.includes('/getStickerSet?name=UnauthorizedPack')) {
        return makeJsonResponse({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
      }
      if (url.includes('/getStickerSet?name=RateLimitedPack')) {
        return makeJsonResponse(
          { ok: false, error_code: 429, description: 'Too Many Requests' },
          429,
        );
      }
      if (url.includes('/getFile?file_id=e2e_file_1')) {
        return makeJsonResponse({
          ok: true,
          result: { file_id: 'e2e_file_1', file_path: 'stickers/game.webp' },
        });
      }
      if (url.includes(`/file/bot${SECRET_TOKEN}/stickers/game.webp`)) {
        return makeBytesResponse(webpBytes);
      }
      return makeJsonResponse({ ok: false, error_code: 404, description: 'Not Found' }, 404);
    });
    vi.stubGlobal('fetch', fetchSpy);
  });

  it('enforces RBAC on /catalog/emojis/pack and /catalog/emojis/:id/image and proxies bytes cleanly without token leakage', async () => {
    expect(TELEGRAM_EMOJI_FETCHER).toBe('TELEGRAM_EMOJI_FETCHER');

    // Unauthenticated rejected
    const unauthPack = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/pack?name=GamingPack',
    });
    expect(unauthPack.statusCode).toBe(401);

    // OPERATOR lacks CATALOG_MANAGE -> 403 on /pack
    const opPack = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/pack?name=GamingPack',
      headers: { cookie: operatorCookie },
    });
    expect(opPack.statusCode).toBe(403);

    // MANAGER -> 200 on /pack
    const mgrPack = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/pack?name=https%3A%2F%2Ft.me%2Faddemoji%2FGamingPack',
      headers: { cookie: managerCookie },
    });
    expect(mgrPack.statusCode).toBe(200);
    const packJson = mgrPack.json();
    expect(packJson.name).toBe('GamingPack');
    expect(packJson.emojis).toHaveLength(1);
    expect(packJson.emojis[0].imageUrl).toBe('/api/v1/catalog/emojis/5368324170671202286/image');

    // OPERATOR has DASHBOARD_VIEW -> 200 on /emojis/:id/image
    const opImg = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/5368324170671202286/image',
      headers: { cookie: operatorCookie },
    });
    expect(opImg.statusCode).toBe(200);
    expect(opImg.headers['content-type']).toContain('image/webp');
    expect(opImg.headers['cache-control']).toBe('private, max-age=3600');
    expect(Buffer.compare(opImg.rawPayload, Buffer.from([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]))).toBe(
      0,
    );

    // Invalid pack error never exposes bot token
    const brokenRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/pack?name=BrokenPack',
      headers: { cookie: managerCookie },
    });
    expect(brokenRes.statusCode).toBe(404);
    expect(brokenRes.body).not.toContain(SECRET_TOKEN);

    // Telegram 401 / 429 failures return 503 (not 404) without exposing bot token
    const unauthBotRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/pack?name=UnauthorizedPack',
      headers: { cookie: managerCookie },
    });
    expect(unauthBotRes.statusCode).toBe(503);
    expect(unauthBotRes.body).not.toContain(SECRET_TOKEN);

    const rateLimitRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/pack?name=RateLimitedPack',
      headers: { cookie: managerCookie },
    });
    expect(rateLimitRes.statusCode).toBe(503);
    expect(rateLimitRes.body).not.toContain(SECRET_TOKEN);

    // Invalid customEmojiId returns 400
    const badIdRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/emojis/not-numeric/image',
      headers: { cookie: operatorCookie },
    });
    expect(badIdRes.statusCode).toBe(400);
  });
});
