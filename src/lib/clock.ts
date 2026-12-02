// A single source of "now" so business rules and the mock backend can be tested at a fixed instant.

let override: (() => Date) | null = null;

export function now(): Date {
  return override ? override() : new Date();
}

/** Pin the clock (tests only). Pass `null` to restore the real clock. */
export function setClock(fn: (() => Date) | null): void {
  override = fn;
}
