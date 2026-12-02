// The colour system for leave types and statuses. Type colours are used everywhere a leave appears
// (cards, chips, calendar bars, charts) so a colour means the same thing on every screen. Text on
// these tints is always the 800/900 shade (light) or 200/300 shade (dark), which keeps AA contrast.

import type { LeaveStatus, LeaveTypeId } from '../types';

export interface TypeTone {
  /** Hex colour for charts and rings. */
  chart: string;
  chartDark: string;
  /** Solid dot / bar. */
  dot: string;
  /** Soft chip: background + text + ring. */
  chip: string;
  /** Calendar bar for approved leave. */
  bar: string;
  /** Icon tile. */
  tile: string;
}

export const TYPE_TONES: Record<LeaveTypeId, TypeTone> = {
  casual: {
    chart: '#0284c7',
    chartDark: '#38bdf8',
    dot: 'bg-sky-500',
    chip: 'bg-sky-50 text-sky-800 ring-sky-600/20 dark:bg-sky-400/10 dark:text-sky-200 dark:ring-sky-400/25',
    bar: 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-400/20 dark:text-sky-100 dark:border-sky-400/40',
    tile: 'bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300',
  },
  sick: {
    chart: '#e11d48',
    chartDark: '#fb7185',
    dot: 'bg-rose-500',
    chip: 'bg-rose-50 text-rose-800 ring-rose-600/20 dark:bg-rose-400/10 dark:text-rose-200 dark:ring-rose-400/25',
    bar: 'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-400/20 dark:text-rose-100 dark:border-rose-400/40',
    tile: 'bg-rose-100 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300',
  },
  earned: {
    chart: '#7c3aed',
    chartDark: '#a78bfa',
    dot: 'bg-violet-500',
    chip: 'bg-violet-50 text-violet-800 ring-violet-600/20 dark:bg-violet-400/10 dark:text-violet-200 dark:ring-violet-400/25',
    bar: 'bg-violet-100 text-violet-900 border-violet-300 dark:bg-violet-400/20 dark:text-violet-100 dark:border-violet-400/40',
    tile: 'bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300',
  },
};

export const STATUS_TONES: Record<LeaveStatus, { chip: string; dot: string }> = {
  pending: {
    chip: 'bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-400/10 dark:text-amber-200 dark:ring-amber-400/25',
    dot: 'bg-amber-500',
  },
  approved: {
    chip: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20 dark:bg-emerald-400/10 dark:text-emerald-200 dark:ring-emerald-400/25',
    dot: 'bg-emerald-500',
  },
  rejected: {
    chip: 'bg-red-50 text-red-800 ring-red-600/20 dark:bg-red-400/10 dark:text-red-200 dark:ring-red-400/25',
    dot: 'bg-red-500',
  },
  cancelled: {
    chip: 'bg-slate-100 text-slate-700 ring-slate-500/20 dark:bg-slate-400/10 dark:text-slate-300 dark:ring-slate-400/25',
    dot: 'bg-slate-400',
  },
};

export const HOLIDAY_TONE = {
  public: {
    chip: 'bg-amber-50 text-amber-900 ring-amber-600/25 dark:bg-amber-400/10 dark:text-amber-200 dark:ring-amber-400/25',
    cell: 'bg-amber-50/80 dark:bg-amber-400/[0.07]',
    dot: 'bg-amber-500',
    tile: 'bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300',
  },
  optional: {
    chip: 'bg-teal-50 text-teal-800 ring-teal-600/20 dark:bg-teal-400/10 dark:text-teal-200 dark:ring-teal-400/25',
    cell: '',
    dot: 'bg-teal-500',
    tile: 'bg-teal-100 text-teal-800 dark:bg-teal-400/15 dark:text-teal-300',
  },
} as const;

/** Stable avatar colours per person. */
const AVATAR_TONES = [
  'bg-indigo-100 text-indigo-800 dark:bg-indigo-400/20 dark:text-indigo-200',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-400/20 dark:text-emerald-200',
  'bg-amber-100 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200',
  'bg-rose-100 text-rose-800 dark:bg-rose-400/20 dark:text-rose-200',
  'bg-sky-100 text-sky-800 dark:bg-sky-400/20 dark:text-sky-200',
  'bg-violet-100 text-violet-800 dark:bg-violet-400/20 dark:text-violet-200',
  'bg-teal-100 text-teal-800 dark:bg-teal-400/20 dark:text-teal-200',
  'bg-orange-100 text-orange-900 dark:bg-orange-400/20 dark:text-orange-200',
];

export function avatarTone(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}
