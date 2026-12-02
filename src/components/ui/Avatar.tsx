import { cx } from '../../lib/cx';
import { avatarTone } from '../../lib/colors';
import { initials } from '../../lib/format';

const sizes = {
  xs: 'size-6 text-[10px]',
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-12 text-base',
  xl: 'size-16 text-xl',
} as const;

export interface AvatarProps {
  name: string;
  id?: string;
  size?: keyof typeof sizes;
  className?: string;
  /** Decorative avatars next to a visible name are hidden from screen readers. */
  decorative?: boolean;
}

export function Avatar({ name, id, size = 'md', className, decorative = true }: AvatarProps) {
  return (
    <span
      className={cx(
        'inline-grid shrink-0 place-items-center rounded-full font-semibold tracking-tight',
        avatarTone(id ?? name),
        sizes[size],
        className,
      )}
      aria-hidden={decorative || undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({
  people,
  max = 4,
  size = 'sm',
}: {
  people: { id: string; name: string }[];
  max?: number;
  size?: keyof typeof sizes;
}) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span className="flex -space-x-2" aria-label={people.map((p) => p.name).join(', ')} role="img">
      {shown.map((person) => (
        <Avatar key={person.id} name={person.name} id={person.id} size={size} className="ring-2 ring-surface" />
      ))}
      {extra > 0 && (
        <span
          className={cx(
            'inline-grid shrink-0 place-items-center rounded-full bg-surface-3 font-semibold text-ink-muted ring-2 ring-surface',
            sizes[size],
          )}
          aria-hidden="true"
        >
          +{extra}
        </span>
      )}
    </span>
  );
}
