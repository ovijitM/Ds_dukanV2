import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const TELEGRAM_EMOJI_FETCHER = 'TELEGRAM_EMOJI_FETCHER';

export interface TelegramEmojiPackItem {
  customEmojiId: string;
  fallbackEmoji: string;
  isAnimated: boolean;
  isVideo: boolean;
  format: 'static' | 'animated' | 'video';
  imageUrl: string;
}

export interface TelegramEmojiPackView {
  name: string;
  title: string;
  stickerType: string;
  emojis: TelegramEmojiPackItem[];
}

interface TelegramStickerRaw {
  custom_emoji_id?: string;
  emoji?: string;
  is_animated?: boolean;
  is_video?: boolean;
  file_id?: string;
  thumbnail?: { file_id?: string };
}

interface TelegramApiResponse<T> {
  ok?: boolean;
  error_code?: number;
  description?: string;
  result?: T;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const PACK_NAME_REGEX = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const CUSTOM_EMOJI_ID_REGEX = /^\d{6,30}$/;
const PACK_CACHE_TTL_MS = 5 * 60 * 1000;
const FILE_ID_CACHE_TTL_MS = 60 * 60 * 1000;
const IMAGE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const IMAGE_CACHE_MAX_ENTRIES = 256;
const DEFAULT_TELEGRAM_API_TIMEOUT_MS = 8_000;

@Injectable()
export class TelegramEmojiService {
  private readonly packCache = new Map<string, CacheEntry<TelegramEmojiPackView>>();
  private readonly emojiFileCache = new Map<string, CacheEntry<string>>();
  private readonly imageCache = new Map<
    string,
    CacheEntry<{ bytes: Buffer; contentType: string }>
  >();

  constructor(
    private readonly configService: ConfigService,
    @Optional()
    @Inject(TELEGRAM_EMOJI_FETCHER)
    private readonly customFetcher?: typeof fetch,
  ) {}

  private getFetcher(): typeof fetch {
    return this.customFetcher ?? globalThis.fetch;
  }

  private getTimeoutMs(): number {
    const raw =
      this.configService.get<string | number>('TELEGRAM_API_TIMEOUT_MS') ??
      process.env.TELEGRAM_API_TIMEOUT_MS;
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      const parsed = Number(String(raw).trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.trunc(parsed);
      }
    }
    return DEFAULT_TELEGRAM_API_TIMEOUT_MS;
  }

  private isTimeoutError(err: unknown): boolean {
    if (typeof err !== 'object' || err === null || !('name' in err)) {
      return false;
    }
    const name = (err as { name?: unknown }).name;
    return name === 'TimeoutError' || name === 'AbortError';
  }

  private getBotTokenOrThrow(): string {
    const token = this.configService.get<string>('CUSTOMER_BOT_TOKEN')?.trim();
    if (!token) {
      throw new ServiceUnavailableException('CUSTOMER_BOT_TOKEN is not configured');
    }
    return token;
  }

  /** Parses bare pack names, `t.me/addemoji/<name>`, `t.me/addstickers/<name>`, or `tg://addemoji?set=<name>`. */
  parseEmojiPackName(input: string): string {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new BadRequestException('Invalid Telegram emoji pack name or URL');
    }

    let candidate = trimmed;

    if (/^tg:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.hostname === 'addemoji' || parsed.hostname === 'addstickers') {
          candidate = parsed.searchParams.get('set') ?? '';
        } else {
          candidate = '';
        }
      } catch {
        candidate = '';
      }
    } else {
      const linkMatch = /^(?:https?:\/\/)?(?:t|telegram)\.me\/(?:addemoji|addstickers)\/([^/?#]+)/i.exec(
        trimmed,
      );
      if (linkMatch) {
        candidate = linkMatch[1] ?? '';
      } else {
        candidate = trimmed.split(/[?#]/)[0] ?? '';
      }
    }

    candidate = candidate.trim();
    if (!PACK_NAME_REGEX.test(candidate)) {
      throw new BadRequestException('Invalid Telegram emoji pack name or URL');
    }
    return candidate;
  }

  /** Resolves a Telegram custom emoji pack via `getStickerSet` and warms the file ID cache. */
  async getEmojiPack(packInput: string): Promise<TelegramEmojiPackView> {
    const name = this.parseEmojiPackName(packInput);
    const now = Date.now();
    const cached = this.packCache.get(name);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const token = this.getBotTokenOrThrow();
    const url = `https://api.telegram.org/bot${token}/getStickerSet?name=${encodeURIComponent(name)}`;

    let res: Response;
    try {
      res = await this.getFetcher()(url, {
        signal: AbortSignal.timeout(this.getTimeoutMs()),
      });
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram Bot API request timed out');
      }
      throw new ServiceUnavailableException('Unable to reach Telegram Bot API');
    }

    let payload: TelegramApiResponse<{
      name?: string;
      title?: string;
      sticker_type?: string;
      stickers?: TelegramStickerRaw[];
    }> | null = null;
    try {
      payload = (await res.json()) as TelegramApiResponse<{
        name?: string;
        title?: string;
        sticker_type?: string;
        stickers?: TelegramStickerRaw[];
      }>;
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram Bot API request timed out');
      }
      payload = null;
    }

    if (!res.ok || !payload?.ok || !payload.result) {
      if (this.isTelegramNotFound(res, payload)) {
        throw new NotFoundException(`Telegram emoji pack "${name}" was not found`);
      }
      throw new ServiceUnavailableException('Telegram Bot API returned an unexpected error');
    }

    const stickers = Array.isArray(payload.result.stickers) ? payload.result.stickers : [];
    const emojis: TelegramEmojiPackItem[] = [];

    for (const sticker of stickers) {
      const customEmojiId = sticker.custom_emoji_id?.trim();
      if (!customEmojiId) {
        continue;
      }

      const isAnimated = Boolean(sticker.is_animated);
      const isVideo = Boolean(sticker.is_video);
      const format: TelegramEmojiPackItem['format'] = isVideo
        ? 'video'
        : isAnimated
          ? 'animated'
          : 'static';

      emojis.push({
        customEmojiId,
        fallbackEmoji: sticker.emoji?.trim() || '⭐',
        isAnimated,
        isVideo,
        format,
        imageUrl: `/api/v1/catalog/emojis/${customEmojiId}/image`,
      });

      const preferredFileId = this.pickPreferredFileId(sticker);
      if (preferredFileId) {
        this.emojiFileCache.set(customEmojiId, {
          value: preferredFileId,
          expiresAt: now + FILE_ID_CACHE_TTL_MS,
        });
      }
    }

    const view: TelegramEmojiPackView = {
      name: payload.result.name ?? name,
      title: payload.result.title ?? name,
      stickerType: payload.result.sticker_type ?? 'custom_emoji',
      emojis,
    };

    this.packCache.set(name, { value: view, expiresAt: now + PACK_CACHE_TTL_MS });
    return view;
  }

  /** Fetches and caches the image bytes for a single Telegram custom emoji ID. */
  async getCustomEmojiImage(
    customEmojiId: string,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    const trimmedId = customEmojiId.trim();
    if (!CUSTOM_EMOJI_ID_REGEX.test(trimmedId)) {
      throw new BadRequestException('Invalid customEmojiId');
    }

    const now = Date.now();
    const cachedImage = this.imageCache.get(trimmedId);
    if (cachedImage && cachedImage.expiresAt > now) {
      this.imageCache.delete(trimmedId);
      this.imageCache.set(trimmedId, cachedImage);
      return cachedImage.value;
    }

    const token = this.getBotTokenOrThrow();
    const fileId = await this.resolveFileId(trimmedId, token, now);
    const filePath = await this.resolveFilePath(fileId, token);

    const fileUrl = `https://api.telegram.org/file/bot${token}/${filePath}`;
    let downloadRes: Response;
    try {
      downloadRes = await this.getFetcher()(fileUrl, {
        signal: AbortSignal.timeout(this.getTimeoutMs()),
      });
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram emoji download timed out');
      }
      throw new ServiceUnavailableException('Unable to download Telegram emoji file');
    }

    if (!downloadRes.ok) {
      if (downloadRes.status === 400 || downloadRes.status === 404) {
        throw new NotFoundException('Custom emoji image could not be downloaded');
      }
      throw new ServiceUnavailableException('Unable to download Telegram emoji file');
    }

    let bytes: Buffer;
    try {
      bytes = Buffer.from(await downloadRes.arrayBuffer());
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram emoji download timed out');
      }
      throw new ServiceUnavailableException('Unable to download Telegram emoji file');
    }
    const contentType = this.inferContentType(filePath);
    const entry = { bytes, contentType };

    this.setCachedImage(trimmedId, entry, now + IMAGE_CACHE_TTL_MS);
    return entry;
  }

  private isTelegramNotFound(res: Response, payload?: { error_code?: number } | null): boolean {
    return (
      res.status === 400 ||
      res.status === 404 ||
      payload?.error_code === 400 ||
      payload?.error_code === 404
    );
  }

  private pickPreferredFileId(sticker: TelegramStickerRaw): string | null {
    if ((sticker.is_animated || sticker.is_video) && sticker.thumbnail?.file_id) {
      return sticker.thumbnail.file_id;
    }
    return sticker.file_id ?? sticker.thumbnail?.file_id ?? null;
  }

  private async resolveFileId(customEmojiId: string, token: string, now: number): Promise<string> {
    const cached = this.emojiFileCache.get(customEmojiId);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const url = `https://api.telegram.org/bot${token}/getCustomEmojiStickers`;
    let res: Response;
    try {
      res = await this.getFetcher()(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ custom_emoji_ids: [customEmojiId] }),
        signal: AbortSignal.timeout(this.getTimeoutMs()),
      });
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram Bot API request timed out');
      }
      throw new ServiceUnavailableException('Unable to reach Telegram Bot API');
    }

    let payload: TelegramApiResponse<TelegramStickerRaw[]> | null = null;
    try {
      payload = (await res.json()) as TelegramApiResponse<TelegramStickerRaw[]>;
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram Bot API request timed out');
      }
      payload = null;
    }

    if (!res.ok || !payload?.ok) {
      if (this.isTelegramNotFound(res, payload)) {
        throw new NotFoundException('Custom emoji not found');
      }
      throw new ServiceUnavailableException('Telegram Bot API returned an unexpected error');
    }

    if (!Array.isArray(payload.result) || payload.result.length === 0) {
      throw new NotFoundException('Custom emoji not found');
    }

    const sticker =
      payload.result.find((item) => item.custom_emoji_id === customEmojiId) ?? payload.result[0];
    const fileId = sticker ? this.pickPreferredFileId(sticker) : null;
    if (!fileId) {
      throw new NotFoundException('Custom emoji file was not found');
    }

    this.emojiFileCache.set(customEmojiId, {
      value: fileId,
      expiresAt: now + FILE_ID_CACHE_TTL_MS,
    });
    return fileId;
  }

  private async resolveFilePath(fileId: string, token: string): Promise<string> {
    const url = `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`;
    let res: Response;
    try {
      res = await this.getFetcher()(url, {
        signal: AbortSignal.timeout(this.getTimeoutMs()),
      });
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram Bot API request timed out');
      }
      throw new ServiceUnavailableException('Unable to reach Telegram Bot API');
    }

    let payload: TelegramApiResponse<{ file_path?: string }> | null = null;
    try {
      payload = (await res.json()) as TelegramApiResponse<{ file_path?: string }>;
    } catch (err: unknown) {
      if (this.isTimeoutError(err)) {
        throw new ServiceUnavailableException('Telegram Bot API request timed out');
      }
      payload = null;
    }

    if (!res.ok || !payload?.ok) {
      if (this.isTelegramNotFound(res, payload)) {
        throw new NotFoundException('Custom emoji file path not found');
      }
      throw new ServiceUnavailableException('Telegram Bot API returned an unexpected error');
    }

    const filePath = payload.result?.file_path?.trim();
    if (
      !filePath ||
      filePath.startsWith('/') ||
      filePath.includes('..') ||
      filePath.includes('\\') ||
      filePath.includes('://')
    ) {
      throw new NotFoundException('Custom emoji file path not found');
    }

    return filePath;
  }

  private inferContentType(filePath: string): string {
    const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
    switch (ext) {
      case 'webp':
        return 'image/webp';
      case 'png':
        return 'image/png';
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'webm':
        return 'video/webm';
      case 'tgs':
        return 'application/x-tgsticker';
      default:
        return 'application/octet-stream';
    }
  }

  private setCachedImage(
    key: string,
    value: { bytes: Buffer; contentType: string },
    expiresAt: number,
  ): void {
    const now = Date.now();
    if (this.imageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
      for (const [entryKey, entry] of this.imageCache.entries()) {
        if (entry.expiresAt <= now) {
          this.imageCache.delete(entryKey);
        }
      }
      while (this.imageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
        const oldestKey = this.imageCache.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        this.imageCache.delete(oldestKey);
      }
    }
    this.imageCache.set(key, { value, expiresAt });
  }
}
