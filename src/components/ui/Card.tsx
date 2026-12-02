import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../../lib/cx';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'article' | 'aside';
  padded?: boolean;
  interactive?: boolean;
}

export function Card({ as: Tag = 'section', padded = true, interactive = false, className, children, ...rest }: CardProps) {
  return (
    <Tag
      className={cx(
        // min-w-0: cards are grid/flex items, whose default min-width is their content's min-content width.
        // Wide content (charts, sr-only data tables) then made the grid track wider than a phone screen.
        // relative: a containing block for sr-only text inside, which is position:absolute.
        'relative min-w-0 rounded-2xl border border-line bg-surface shadow-card',
        interactive && 'transition-shadow duration-200 hover:shadow-card-hover',
        padded && 'p-5 sm:p-6',
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  id?: string;
  className?: string;
  /** Heading level; defaults to h2. */
  level?: 2 | 3;
}

export function CardHeader({ title, description, action, icon, id, className, level = 2 }: CardHeaderProps) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <div className={cx('mb-4 flex items-start justify-between gap-3', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-400/10 dark:text-brand-200">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <Heading id={id} className="text-[15px] font-semibold tracking-tight text-ink">
            {title}
          </Heading>
          {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}
