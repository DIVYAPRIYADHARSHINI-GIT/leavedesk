import { useTheme } from '../../context/ThemeContext';
import { useReducedMotion } from '../../hooks/useMediaQuery';
import { TYPE_TONES } from '../../lib/colors';
import type { LeaveTypeId } from '../../types';

export interface ChartTheme {
  grid: string;
  axis: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  cursor: string;
  typeColor: (type: LeaveTypeId) => string;
  brand: string;
  /** Recharts animation props: short, and off entirely for reduced motion. */
  animation: { isAnimationActive: boolean; animationDuration: number };
}

export function useChartTheme(): ChartTheme {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const dark = theme === 'dark';
  return {
    grid: dark ? '#253150' : '#e2e6ee',
    axis: dark ? '#a9b2c6' : '#475569',
    tooltipBg: dark ? '#18223a' : '#ffffff',
    tooltipBorder: dark ? '#354364' : '#e2e6ee',
    tooltipText: dark ? '#e6e9f2' : '#0f172a',
    cursor: dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(79, 70, 229, 0.06)',
    typeColor: (type) => (dark ? TYPE_TONES[type].chartDark : TYPE_TONES[type].chart),
    brand: dark ? '#818cf8' : '#4f46e5',
    animation: { isAnimationActive: !reduced, animationDuration: 550 },
  };
}
