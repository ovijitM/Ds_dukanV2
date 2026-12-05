import { FulfillmentMode, InputFieldType, InputSchemaFieldDto } from '@dsdukan/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomEmojiBadge } from '../src/components/catalog/custom-emoji-badge';
import { InputSchemaBuilder } from '../src/components/catalog/input-schema-builder';
import { PackageModal } from '../src/components/catalog/package-modal';
import { TelegramEmojiPicker } from '../src/components/catalog/telegram-emoji-picker';

function BuilderHarness() {
  const [fields, setFields] = useState<InputSchemaFieldDto[]>([
    {
      key: 'player_id',
      label: 'Player ID',
      type: InputFieldType.NUMBER,
      required: true,
      validationRegex: '',
      isSensitive: false,
      stepOrder: 1,
    },
  ]);

  return <InputSchemaBuilder fields={fields} onChange={setFields} />;
}

describe('Catalog InputSchemaBuilder & PackageModal', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('flags malformed regex syntax and evaluates sample input against valid regex', () => {
    render(<BuilderHarness />);

    const regexInput = screen.getByLabelText(/Validation regex/i);
    fireEvent.change(regexInput, { target: { value: '[bad' } });
    expect(screen.getByText(/Invalid regular expression/i)).toBeInTheDocument();

    fireEvent.change(regexInput, { target: { value: '^[0-9]{6,12}$' } });
    expect(screen.queryByText(/Invalid regular expression/i)).not.toBeInTheDocument();

    const sampleInput = screen.getByLabelText(/Test sample input/i);
    fireEvent.change(sampleInput, { target: { value: '51234567' } });
    expect(screen.getByText(/^Matches$/i)).toBeInTheDocument();

    fireEvent.change(sampleInput, { target: { value: 'abc' } });
    expect(screen.getByText(/Does not match/i)).toBeInTheDocument();
  });

  it('locks maxQuantity to 1 for non-AUTO_STOCK products and allows editing for AUTO_STOCK', () => {
    render(
      <PackageModal
        open={true}
        onOpenChange={vi.fn()}
        productId="507f1f77bcf86cd799439011"
        fulfillmentMode={FulfillmentMode.MANUAL_GROUP}
        editing={null}
        onSaved={vi.fn()}
      />,
    );

    const lockedMaxQty = screen.getByLabelText(/Max quantity/i) as HTMLInputElement;
    expect(lockedMaxQty.disabled).toBe(true);
    expect(lockedMaxQty.value).toBe('1');

    cleanup();

    render(
      <PackageModal
        open={true}
        onOpenChange={vi.fn()}
        productId="507f1f77bcf86cd799439011"
        fulfillmentMode={FulfillmentMode.AUTO_STOCK}
        editing={null}
        onSaved={vi.fn()}
      />,
    );

    const editableMaxQty = screen.getByLabelText(/Max quantity/i) as HTMLInputElement;
    expect(editableMaxQty.disabled).toBe(false);
  });

  it('CustomEmojiBadge renders proxy image for valid numeric ID and falls back to Unicode emoji on image error', () => {
    const { rerender } = render(
      <CustomEmojiBadge customEmojiId="5368324170671202286" fallbackEmoji="🎮" size="md" />,
    );

    const img = screen.getByRole('img', { name: '🎮' }) as HTMLImageElement;
    expect(img).toHaveAttribute('src', '/api/v1/catalog/emojis/5368324170671202286/image');

    fireEvent.error(img);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('🎮')).toBeInTheDocument();

    rerender(
      <CustomEmojiBadge customEmojiId="5368324170671209999" fallbackEmoji="💎" size="sm" />,
    );
    const nextImg = screen.getByRole('img', { name: '💎' }) as HTMLImageElement;
    expect(nextImg).toHaveAttribute('src', '/api/v1/catalog/emojis/5368324170671209999/image');
  });

  it('TelegramEmojiPicker loads pack via API, populates selected emoji, and supports clearing selection', async () => {
    localStorage.clear();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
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
              customEmojiId: '5368324170671202888',
              fallbackEmoji: '💎',
              isAnimated: true,
              isVideo: false,
              format: 'animated',
              imageUrl: '/api/v1/catalog/emojis/5368324170671202888/image',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const onSelect = vi.fn();
    const onClear = vi.fn();

    render(
      <TelegramEmojiPicker
        selectedCustomEmojiId="5368324170671202286"
        onSelect={onSelect}
        onClear={onClear}
      />,
    );

    const packInput = screen.getByPlaceholderText(/t\.me\/addemoji/i);
    fireEvent.change(packInput, { target: { value: 'https://t.me/addemoji/GamingIcons' } });
    fireEvent.click(screen.getByRole('button', { name: /Load Pack/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/catalog/emojis/pack?name=https%3A%2F%2Ft.me%2Faddemoji%2FGamingIcons',
        expect.objectContaining({ credentials: 'include' }),
      );
    });

    const gemBtn = await screen.findByRole('button', {
      name: /Select emoji 💎 \(5368324170671202888\)/i,
    });
    fireEvent.click(gemBtn);
    expect(onSelect).toHaveBeenCalledWith({
      customEmojiId: '5368324170671202888',
      fallbackEmoji: '💎',
    });
    expect(localStorage.getItem('dsdukan:last-emoji-pack')).toBe(
      'https://t.me/addemoji/GamingIcons',
    );

    fireEvent.click(screen.getByRole('button', { name: /Clear custom emoji/i }));
    expect(onClear).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
  });

  it('PackageModal submits customEmojiId when creating a package', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: 'pkg-1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const onSaved = vi.fn();
    render(
      <PackageModal
        open={true}
        onOpenChange={vi.fn()}
        productId="507f1f77bcf86cd799439011"
        fulfillmentMode={FulfillmentMode.AUTO_STOCK}
        editing={null}
        onSaved={onSaved}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Package name/i), { target: { value: '60 UC' } });
    fireEvent.change(screen.getByLabelText(/Selling price/i), { target: { value: '1.2500' } });
    fireEvent.change(screen.getByLabelText(/Cost price/i), { target: { value: '1.0000' } });
    fireEvent.change(screen.getByLabelText(/Custom Emoji ID/i), {
      target: { value: '5368324170671202888' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Create package/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/catalog/packages',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"customEmojiId":"5368324170671202888"'),
        }),
      );
    });
    expect(onSaved).toHaveBeenCalledTimes(1);

    vi.unstubAllGlobals();
  });

  it('TelegramEmojiPicker loads a curated online product emoji pack in one click', async () => {
    localStorage.clear();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          name: 'game_emoji_z1vert1k',
          title: 'Game Emoji',
          stickerType: 'custom_emoji',
          emojis: [
            {
              customEmojiId: '5344059671328105373',
              fallbackEmoji: '🔫',
              isAnimated: true,
              isVideo: false,
              format: 'animated',
              imageUrl: '/api/v1/catalog/emojis/5344059671328105373/image',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const onSelect = vi.fn();
    render(<TelegramEmojiPicker onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'Game Logos' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/catalog/emojis/pack?name=game_emoji_z1vert1k',
        expect.objectContaining({ credentials: 'include' }),
      );
    });

    const pubgBtn = await screen.findByRole('button', {
      name: /Select emoji 🔫 \(5344059671328105373\)/i,
    });
    fireEvent.click(pubgBtn);
    expect(onSelect).toHaveBeenCalledWith({
      customEmojiId: '5344059671328105373',
      fallbackEmoji: '🔫',
    });

    vi.unstubAllGlobals();
  });
});
