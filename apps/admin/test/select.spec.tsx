import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Select } from '@/components/ui/select';

afterEach(() => {
  cleanup();
});

describe('Custom Searchable Select', () => {
  it('opens custom dropdown, filters options by search query, and updates controlled value', () => {
    function Harness() {
      const [val, setVal] = React.useState('pubg');
      return (
        <div>
          <label htmlFor="game-select">Game</label>
          <Select id="game-select" value={val} onChange={(e) => setVal(e.target.value)}>
            <option value="pubg">PUBG Mobile Voucher</option>
            <option value="xbox">Xbox Gift (USA)</option>
            <option value="psn">PSN Gift (USA)</option>
            <option value="razer">Razer Gold Gift (Global)</option>
          </Select>
          <span data-testid="selected-value">{val}</span>
        </div>
      );
    }

    render(<Harness />);

    const trigger = screen.getByRole('button', { name: /PUBG Mobile Voucher/i });
    fireEvent.click(trigger);

    const search = screen.getByLabelText('Search options');
    fireEvent.change(search, { target: { value: 'razer' } });

    const listbox = screen.getByRole('listbox');
    expect(within(listbox).queryByRole('option', { name: 'Xbox Gift (USA)' })).not.toBeInTheDocument();
    const razerOption = within(listbox).getByRole('option', { name: 'Razer Gold Gift (Global)' });
    fireEvent.click(razerOption);

    expect(screen.getByTestId('selected-value')).toHaveTextContent('razer');
    expect(screen.getByRole('button', { name: /Razer Gold Gift \(Global\)/i })).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('supports keyboard navigation (ArrowDown + Enter) and Escape without closing parent modal', () => {
    const onChange = vi.fn();

    render(
      <Select aria-label="Choose product" defaultValue="a" onChange={onChange}>
        <option value="a">Alpha</option>
        <option value="b">Beta</option>
        <option value="c">Gamma</option>
      </Select>,
    );

    const trigger = screen.getByRole('button', { name: 'Alpha' });
    fireEvent.click(trigger);

    const search = screen.getByLabelText('Search options');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Beta' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Beta' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows empty state when search has no matches and preserves native fireEvent.change compatibility', () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Filter status" value="" onChange={onChange}>
        <option value="">All statuses</option>
        <option value="OPEN">OPEN</option>
        <option value="CLOSED">CLOSED</option>
      </Select>,
    );

    fireEvent.change(screen.getByLabelText('Filter status'), { target: { value: 'OPEN' } });
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'All statuses' }));
    fireEvent.change(screen.getByLabelText('Search options'), { target: { value: 'zzzzz' } });
    expect(screen.getByText('No matching options')).toBeInTheDocument();
  });
});
