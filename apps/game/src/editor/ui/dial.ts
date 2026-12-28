import { wrapHour } from "../../model/schema.ts";
export { wrapHour };

/** Day-dial hour for a pointer angle from the dial's centre (0 is noon, clockwise), snapped to five minutes. */
export function dialHour(angle: number): number {
  const raw = wrapHour(angle * 12 / Math.PI + 36);
  return wrapHour(Math.round(raw * 20) / 20);
}
