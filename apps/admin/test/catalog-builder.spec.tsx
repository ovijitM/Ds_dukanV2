import { FulfillmentMode, InputFieldType, InputSchemaFieldDto } from '@dsdukan/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputSchemaBuilder } from '../src/components/catalog/input-schema-builder';
import { PackageModal } from '../src/components/catalog/package-modal';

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

  it('locks maxQuantity to 1 for AUTO_API products and allows editing for MANUAL_GROUP and AUTO_STOCK', () => {
    render(
      <PackageModal
        open={true}
        onOpenChange={vi.fn()}
        productId="507f1f77bcf86cd799439011"
        fulfillmentMode={FulfillmentMode.AUTO_API}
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
        fulfillmentMode={FulfillmentMode.MANUAL_GROUP}
        editing={null}
        onSaved={vi.fn()}
      />,
    );

    const manualMaxQty = screen.getByLabelText(/Max quantity/i) as HTMLInputElement;
    expect(manualMaxQty.disabled).toBe(false);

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
});
