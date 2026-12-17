/** Wrap an hour into [0, 24). */
export function wrapHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  if (hour >= 0 && hour < 24) return hour;
  const wrapped = hour % 24;
  return wrapped < 0 ? wrapped + 24 : wrapped;
}

/** Day-dial hour for a pointer angle from the dial's centre (0 is noon, clockwise), snapped to five minutes. */
export function dialHour(angle: number): number {
  const raw = wrapHour(angle * 12 / Math.PI + 36);
  return wrapHour(Math.round(raw * 20) / 20);
}
