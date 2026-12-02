// A generic, accessible data table: sortable column headers announce their sort order, rows can be
// selected with checkboxes, and on small screens each row can collapse into a card.

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cx } from '../../lib/cx';

export interface Column<T> {
  key: string;
  header: ReactNode;
  /** Plain-text header for screen readers and the mobile card labels when `header` is not a string. */
  headerLabel?: string;
  cell: (row: T) => ReactNode;
  /** Return a comparable value to make the column sortable. */
  sortValue?: (row: T) => string | number;
  align?: 'left' | 'right' | 'center';
  className?: string;
  headerClassName?: string;
  /** Hide on small screens in table mode. */
  hideBelow?: 'sm' | 'md' | 'lg';
}

export type SortState = { key: string; direction: 'asc' | 'desc' } | null;

export interface TableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption: string;
  /** Hide the caption visually (kept for screen readers). */
  captionHidden?: boolean;
  initialSort?: SortState;
  onRowClick?: (row: T) => void;
  rowLabel?: (row: T) => string;
  selectable?: boolean;
  selected?: ReadonlySet<string>;
  onSelectedChange?: (next: Set<string>) => void;
  isSelectable?: (row: T) => boolean;
  empty?: ReactNode;
  /** Render rows as cards below the `md` breakpoint. */
  mobileCard?: (row: T) => ReactNode;
  className?: string;
  dense?: boolean;
  testId?: string;
}

const hideClass = { sm: 'hidden sm:table-cell', md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' } as const;
const alignClass = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

export function Table<T>({
  columns,
  rows,
  rowKey,
  caption,
  captionHidden = true,
  initialSort = null,
  onRowClick,
  rowLabel,
  selectable = false,
  selected,
  onSelectedChange,
  isSelectable,
  empty,
  mobileCard,
  className,
  dense = false,
  testId,
}: TableProps<T>) {
  const [sort, setSort] = useState<SortState>(initialSort);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((c) => c.key === sort.key);
    if (!column?.sortValue) return rows;
    const factor = sort.direction === 'asc' ? 1 : -1;
    const value = column.sortValue;
    return [...rows].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor;
      return String(av).localeCompare(String(bv), undefined, { numeric: true }) * factor;
    });
  }, [rows, sort, columns]);

  const selectableRows = selectable ? sorted.filter((row) => (isSelectable ? isSelectable(row) : true)) : [];
  const selectedCount = selectableRows.filter((row) => selected?.has(rowKey(row))).length;
  const allSelected = selectableRows.length > 0 && selectedCount === selectableRows.length;

  const toggleAll = () => {
    if (!onSelectedChange) return;
    onSelectedChange(allSelected ? new Set() : new Set(selectableRows.map(rowKey)));
  };

  const toggleRow = (key: string) => {
    if (!onSelectedChange) return;
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectedChange(next);
  };

  const cycleSort = (key: string) => {
    setSort((current) => {
      if (!current || current.key !== key) return { key, direction: 'asc' };
      if (current.direction === 'asc') return { key, direction: 'desc' };
      return null;
    });
  };

  if (rows.length === 0 && empty) {
    return <div className={cx('rounded-2xl border border-line bg-surface shadow-card', className)}>{empty}</div>;
  }

  const cellPad = dense ? 'px-4 py-2.5' : 'px-4 py-3.5';

  return (
    <div className={cx('rounded-2xl border border-line bg-surface shadow-card', className)} data-testid={testId}>
      {mobileCard && (
        <ul className="divide-y divide-line md:hidden" aria-label={caption}>
          {sorted.map((row) => {
            const key = rowKey(row);
            return (
              <li key={key} className="relative">
                {mobileCard(row)}
              </li>
            );
          })}
        </ul>
      )}
      <div className={cx('ld-scroll overflow-x-auto', mobileCard && 'hidden md:block')}>
        <table className="w-full border-collapse text-sm">
          <caption className={captionHidden ? 'sr-only' : 'px-4 pt-4 text-left text-sm font-semibold'}>{caption}</caption>
          <thead>
            <tr className="border-b border-line bg-surface-2/60">
              {selectable && (
                <th scope="col" className="w-10 py-3 pl-4 pr-0">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-line-strong accent-brand-600"
                    checked={allSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = selectedCount > 0 && !allSelected;
                    }}
                    onChange={toggleAll}
                    disabled={selectableRows.length === 0}
                    aria-label={allSelected ? 'Deselect all rows' : 'Select all rows'}
                  />
                </th>
              )}
              {columns.map((column) => {
                const active = sort?.key === column.key ? sort.direction : null;
                const ariaSort = active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : column.sortValue ? 'none' : undefined;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={ariaSort}
                    className={cx(
                      'whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wide text-ink-muted',
                      alignClass[column.align ?? 'left'],
                      column.hideBelow && hideClass[column.hideBelow],
                      column.headerClassName,
                    )}
                  >
                    {column.sortValue ? (
                      <button
                        type="button"
                        onClick={() => cycleSort(column.key)}
                        className={cx(
                          'group inline-flex items-center gap-1 rounded uppercase tracking-wide hover:text-ink',
                          column.align === 'right' && 'flex-row-reverse',
                        )}
                      >
                        {column.header}
                        {active === 'asc' ? (
                          <ArrowUp className="size-3.5 text-ink" aria-hidden="true" />
                        ) : active === 'desc' ? (
                          <ArrowDown className="size-3.5 text-ink" aria-hidden="true" />
                        ) : (
                          <ChevronsUpDown className="size-3.5 opacity-50 group-hover:opacity-100" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const key = rowKey(row);
              const checked = selected?.has(key) ?? false;
              const canSelect = isSelectable ? isSelectable(row) : true;
              return (
                <tr
                  key={key}
                  className={cx(
                    'border-b border-line transition-colors last:border-0',
                    onRowClick && 'cursor-pointer hover:bg-surface-2/70',
                    checked && 'bg-brand-50/60 dark:bg-brand-400/[0.06]',
                  )}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  data-row-key={key}
                >
                  {selectable && (
                    <td className="w-10 py-3 pl-4 pr-0" onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="size-4 rounded border-line-strong accent-brand-600"
                        checked={checked}
                        disabled={!canSelect}
                        onChange={() => toggleRow(key)}
                        aria-label={`Select ${rowLabel ? rowLabel(row) : key}`}
                      />
                    </td>
                  )}
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={cx(
                        cellPad,
                        'align-middle text-ink',
                        alignClass[column.align ?? 'left'],
                        column.hideBelow && hideClass[column.hideBelow],
                        column.className,
                      )}
                    >
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
