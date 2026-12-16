export type PlacementCategory = "home" | "shop" | "landmark" | "prop" | "boat";
type Properties = Record<string, string | number | boolean | null>;
export type EventSender = (name: string, properties: Properties) => void | Promise<void>;

/** No sender means all custom events are off. Gameplay never waits on analytics. */
export function createAnalytics(sender?: EventSender) {
  async function send(name: string, properties: Properties) {
    if (!sender) return;
    try { await sender(name, properties); }
    catch { /* A blocked or unavailable provider must not interrupt an edit. */ }
  }

  return {
    placement(category: PlacementCategory, type: string) {
      void send("Object Placed", { category, type });
    },
  };
}
