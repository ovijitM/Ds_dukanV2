import { describe, expect, it } from 'vitest';
import { FulfillmentMode, InputFieldType, ProductType } from '../src/enums';
import { createProductSchema, inputSchemaFieldSchema } from '../src/schemas/catalog.schema';

describe('Catalog Zod schemas', () => {
  it('rejects malformed regular expressions in inputSchemaFieldSchema', () => {
    const res = inputSchemaFieldSchema.safeParse({
      key: 'player_id',
      label: 'Player ID',
      type: InputFieldType.TEXT,
      required: true,
      validationRegex: '[unclosed',
      isSensitive: false,
      stepOrder: 1,
    });
    expect(res.success).toBe(false);
  });

  it('accepts valid regular expressions and rejects duplicate inputSchema keys', () => {
    const valid = inputSchemaFieldSchema.safeParse({
      key: 'player_id',
      label: 'Player ID',
      type: InputFieldType.NUMBER,
      required: true,
      validationRegex: '^[0-9]{6,12}$',
      isSensitive: false,
      stepOrder: 1,
    });
    expect(valid.success).toBe(true);

    const dup = createProductSchema.safeParse({
      categoryId: '507f1f77bcf86cd799439011',
      name: 'MLBB Global',
      slug: 'mlbb-global',
      fallbackEmoji: '🎮',
      productType: ProductType.MANUAL_DIRECT,
      fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
      inputSchema: [
        {
          key: 'user_id',
          label: 'User ID',
          type: InputFieldType.NUMBER,
          required: true,
          isSensitive: false,
          stepOrder: 1,
        },
        {
          key: 'user_id',
          label: 'Duplicate User ID',
          type: InputFieldType.NUMBER,
          required: true,
          isSensitive: false,
          stepOrder: 2,
        },
      ],
    });
    expect(dup.success).toBe(false);
  });
});
