'use client';

import { Check, ChevronDown, Search, X } from 'lucide-react';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  searchable?: boolean;
  searchPlaceholder?: string;
}

interface ParsedOption {
  value: string;
  label: string;
  disabled: boolean;
  group?: string;
}

function extractText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function parseOptions(children: React.ReactNode, group?: string): ParsedOption[] {
  const result: ParsedOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement<Record<string, unknown>>(child)) return;

    if (child.type === React.Fragment) {
      result.push(...parseOptions(child.props.children as React.ReactNode, group));
      return;
    }

    if (child.type === 'optgroup') {
      const label = typeof child.props.label === 'string' ? child.props.label : undefined;
      result.push(...parseOptions(child.props.children as React.ReactNode, label));
      return;
    }

    if (child.type === 'option') {
      const label = extractText(child.props.children as React.ReactNode).trim();
      const rawValue = child.props.value;
      const value = rawValue !== undefined && rawValue !== null ? String(rawValue) : label;
      result.push({
        value,
        label: label || value,
        disabled: Boolean(child.props.disabled),
        group,
      });
    }
  });
  return result;
}

interface PopoverPosition {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      className,
      children,
      value,
      defaultValue,
      onChange,
      onBlur,
      disabled,
      searchable = true,
      searchPlaceholder = 'Search...',
      ...props
    },
    forwardedRef,
  ) => {
    const selectRef = React.useRef<HTMLSelectElement | null>(null);
    const triggerRef = React.useRef<HTMLButtonElement | null>(null);
    const popoverRef = React.useRef<HTMLDivElement | null>(null);
    const searchInputRef = React.useRef<HTMLInputElement | null>(null);
    const optionRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
    const listboxId = React.useId();

    const options = React.useMemo(() => parseOptions(children), [children]);
    const isControlled = value !== undefined;

    const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(() => {
      if (defaultValue !== undefined && defaultValue !== null) return String(defaultValue);
      return options[0]?.value ?? '';
    });
    const [open, setOpen] = React.useState(false);
    const [query, setQuery] = React.useState('');
    const [highlightedIndex, setHighlightedIndex] = React.useState(0);
    const [position, setPosition] = React.useState<PopoverPosition | null>(null);

    const setMergedRef = React.useCallback(
      (node: HTMLSelectElement | null) => {
        selectRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
        if (node && !isControlled) {
          setUncontrolledValue(node.value);
        }
      },
      [forwardedRef, isControlled],
    );

    // Sync uncontrolled selects when options or external form.reset() changes selectRef.current.value
    React.useEffect(() => {
      if (!isControlled && selectRef.current && selectRef.current.value !== uncontrolledValue) {
        setUncontrolledValue(selectRef.current.value);
      }
    }, [isControlled, options, open, uncontrolledValue]);

    const selectedValue = isControlled ? String(value ?? '') : uncontrolledValue;
    const selectedOption =
      options.find((opt) => opt.value === selectedValue) ??
      (selectedValue === '' ? options.find((opt) => opt.value === '') : undefined) ??
      options[0];

    const filteredOptions = React.useMemo(() => {
      const needle = query.trim().toLowerCase();
      if (!needle) return options;
      return options.filter(
        (opt) =>
          opt.label.toLowerCase().includes(needle) ||
          (opt.group ? opt.group.toLowerCase().includes(needle) : false),
      );
    }, [options, query]);

    const updatePosition = React.useCallback(() => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const viewportW = window.innerWidth || 1024;
      const viewportH = window.innerHeight || 768;
      const width = Math.min(Math.max(rect.width, 220), viewportW - 16);
      const left = Math.max(8, Math.min(rect.left, viewportW - width - 8));
      const spaceBelow = viewportH - rect.bottom;
      const spaceAbove = rect.top;
      const openUpward = spaceBelow < 260 && spaceAbove > spaceBelow;

      setPosition(
        openUpward
          ? { bottom: Math.max(8, viewportH - rect.top + 6), left, width }
          : { top: Math.max(8, rect.bottom + 6), left, width },
      );
    }, []);

    const closeDropdown = React.useCallback((returnFocus = false) => {
      setOpen(false);
      setQuery('');
      if (returnFocus) {
        triggerRef.current?.focus();
      }
    }, []);

    const openDropdown = React.useCallback(() => {
      if (disabled) return;
      updatePosition();
      const currentIdx = options.findIndex((o) => o.value === selectedValue && !o.disabled);
      setHighlightedIndex(currentIdx >= 0 ? currentIdx : Math.max(0, options.findIndex((o) => !o.disabled)));
      setQuery('');
      setOpen(true);
    }, [disabled, options, selectedValue, updatePosition]);

    const commitSelection = React.useCallback(
      (opt: ParsedOption) => {
        if (opt.disabled) return;
        const selectEl = selectRef.current;
        if (selectEl) {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            HTMLSelectElement.prototype,
            'value',
          )?.set;
          nativeSetter?.call(selectEl, opt.value);
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (!isControlled) {
          setUncontrolledValue(opt.value);
        }
        closeDropdown(true);
      },
      [closeDropdown, isControlled],
    );

    // Focus search input when opening
    React.useEffect(() => {
      if (!open) return;
      if (searchable) {
        const raf = window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
        });
        return () => window.cancelAnimationFrame(raf);
      }
    }, [open, searchable]);

    // Reset highlighted index when search query changes
    React.useEffect(() => {
      if (!open) return;
      const firstEnabled = filteredOptions.findIndex((o) => !o.disabled);
      setHighlightedIndex(firstEnabled >= 0 ? firstEnabled : 0);
    }, [filteredOptions, open]);

    // Close on outside pointerdown, reposition on scroll/resize, trap Escape before parent Dialog
    React.useEffect(() => {
      if (!open) return;

      const handlePointerDown = (event: MouseEvent) => {
        const target = event.target as Node | null;
        if (
          target &&
          (triggerRef.current?.contains(target) || popoverRef.current?.contains(target))
        ) {
          return;
        }
        closeDropdown(false);
      };

      const handleCaptureKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeDropdown(true);
        }
      };

      const handleViewportChange = () => updatePosition();

      document.addEventListener('mousedown', handlePointerDown);
      window.addEventListener('keydown', handleCaptureKeyDown, true);
      window.addEventListener('resize', handleViewportChange);
      window.addEventListener('scroll', handleViewportChange, true);

      return () => {
        document.removeEventListener('mousedown', handlePointerDown);
        window.removeEventListener('keydown', handleCaptureKeyDown, true);
        window.removeEventListener('resize', handleViewportChange);
        window.removeEventListener('scroll', handleViewportChange, true);
      };
    }, [closeDropdown, open, updatePosition]);

    const moveHighlight = (delta: 1 | -1) => {
      if (filteredOptions.length === 0) return;
      let next = highlightedIndex;
      for (let i = 0; i < filteredOptions.length; i += 1) {
        next = (next + delta + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[next]?.disabled) {
          setHighlightedIndex(next);
          const btn = optionRefs.current[next];
          if (btn && typeof btn.scrollIntoView === 'function') {
            btn.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
      }
    };

    const handleListKeyDown = (event: React.KeyboardEvent) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!open) {
          openDropdown();
        } else {
          moveHighlight(1);
        }
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (!open) {
          openDropdown();
        } else {
          moveHighlight(-1);
        }
      } else if (event.key === 'Enter') {
        if (open) {
          event.preventDefault();
          const active = filteredOptions[highlightedIndex];
          if (active && !active.disabled) {
            commitSelection(active);
          }
        }
      } else if (event.key === 'Tab' && open) {
        closeDropdown(false);
      }
    };

    const popover =
      open && position && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              role="presentation"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'fixed',
                top: position.top,
                bottom: position.bottom,
                left: position.left,
                width: position.width,
              }}
              className="z-[100] overflow-hidden rounded-xl border border-border bg-surface shadow-2xl shadow-black/60 ring-1 ring-white/5"
            >
              {searchable && (
                <div className="flex items-center gap-2 border-b border-border bg-[#0B1120] px-2.5 py-2">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={handleListKeyDown}
                    placeholder={searchPlaceholder}
                    aria-label="Search options"
                    className="w-full bg-transparent text-xs text-ink placeholder:text-slate-500 focus:outline-none"
                  />
                  {query && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => {
                        setQuery('');
                        searchInputRef.current?.focus();
                      }}
                      className="rounded p-0.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}

              <div
                id={listboxId}
                role="listbox"
                className="max-h-60 overflow-y-auto p-1"
              >
                {filteredOptions.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-muted">No matching options</p>
                ) : (
                  filteredOptions.map((opt, index) => {
                    const isSelected = opt.value === selectedValue;
                    const isHighlighted = index === highlightedIndex;
                    const prevGroup = index > 0 ? filteredOptions[index - 1]?.group : undefined;
                    const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);

                    return (
                      <React.Fragment key={`${opt.group ?? ''}:${opt.value}:${index}`}>
                        {showGroupHeader && (
                          <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            {opt.group}
                          </div>
                        )}
                        <button
                          ref={(el) => {
                            optionRefs.current[index] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onMouseEnter={() => {
                            if (!opt.disabled) setHighlightedIndex(index);
                          }}
                          onClick={() => commitSelection(opt)}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                            opt.disabled
                              ? 'cursor-not-allowed text-slate-500 opacity-50'
                              : isSelected
                                ? 'bg-emerald-500/15 font-medium text-emerald-300'
                                : isHighlighted
                                  ? 'bg-surfaceElevated text-ink'
                                  : 'text-slate-200 hover:bg-surfaceElevated hover:text-ink',
                          )}
                        >
                          <span className="truncate">{opt.label}</span>
                          {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                        </button>
                      </React.Fragment>
                    );
                  })
                )}
              </div>
            </div>,
            document.body,
          )
        : null;

    return (
      <div className={cn('relative w-full', className)}>
        {/* Visually hidden native <select> preserves form submission, react-hook-form refs, labels & test compatibility */}
        <select
          ref={setMergedRef}
          tabIndex={-1}
          value={value}
          defaultValue={defaultValue}
          disabled={disabled}
          onChange={(e) => {
            if (!isControlled) setUncontrolledValue(e.target.value);
            onChange?.(e);
          }}
          onBlur={onBlur}
          onFocus={() => triggerRef.current?.focus()}
          className="sr-only"
          {...props}
        >
          {children}
        </select>

        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          onClick={() => (open ? closeDropdown(false) : openDropdown())}
          onKeyDown={handleListKeyDown}
          className={cn(
            'flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-border bg-[#0B1120] px-3 py-1.5 text-left text-sm text-ink transition-colors hover:border-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 disabled:cursor-not-allowed disabled:bg-slate-900/60 disabled:text-slate-500 disabled:hover:border-border',
            open && 'border-emerald-500/70 ring-2 ring-emerald-500/30',
            className,
          )}
        >
          <span className={cn('truncate', !selectedOption && 'text-slate-500')}>
            {selectedOption?.label ?? 'Select...'}
          </span>
          <ChevronDown
            className={cn(
              'h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150',
              open && 'rotate-180 text-emerald-400',
            )}
          />
        </button>

        {popover}
      </div>
    );
  },
);
Select.displayName = 'Select';
