// Pocket field-guide plates. Fixed inks on a light wash keep their contrast on selected buttons.
const ink = "#423c33", chalk = "#f5e4c1", sand = "#d5b88b", wood = "#b58760";
const tile = "#bd7964", sea = "#80a6a0", leaf = "#879773", berry = "#b37184", gold = "#dfb664";
const shape = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
const pen = (d: string) => `<path d="${d}" fill="none"/>`;
const dot = (x: number, y: number, r: number, fill: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const ripple = pen("M5 26q3 1.8 7 .3m3 2q4 1.3 8-.2m11-1.4q4 1 8-1");
const post = (x: number, y: number) => shape(`M${x} ${y}l1.8-.4.4 ${27-y}h-2z`, wood);
const barrel = shape("M0 1q5-2 10 0 2.5 7 0 14-5 2-10 0-2.6-7 0-14z", wood)
  + pen("M0 2q4.5 2 10 0M-1 5q5 2 12 0m-12 6q6 2 12 0M3 4q-1 6 0 10");

const plates: Record<string, string> = {
  cottage: shape("M10 16l8-8 9 7v10l-16 1z", chalk) + shape("M27 15l11-3v11l-11 2z", sand)
    + shape("M8 16l10-10 14-2 9 9-15 3-8-8-8 9z", tile) + shape("M15 26v-7l5-1v8z", sea)
    + pen("M30 18l4-1v3l-4 1zM22 8l8-1"),
  townhouse: shape("M15 10l7-7 7 7v17H15z", chalk) + shape("M29 10l6-3v18l-6 2z", sand)
    + shape("M13 11l9-9 7 1 8 5-8 3-7-7-7 8z", sea) + pen("M15 17h14m-11-6v3h3v-3zm6 0v3h2v-3z")
    + shape("M18 27v-7h5v7z", tile),
  terrace: shape("M9 14l23-3 7 3v10l-23 3-7-3z", chalk) + shape("M9 13l23-4 8 3-24 5z", sand)
    + shape("M9 10l7 3 24-4v4l-24 4-7-3z", chalk) + pen("M16 17v10m6-3v-5l4-.7v5zm9-4 4-.8v-3l-4 .8z")
    + shape("M25 10l-1-4 5-.6-1 4z", tile) + pen("M26.5 5.7l-2-2m2 2 2-3"),
  longhouse: shape("M6 15l35-1v10L8 26z", chalk) + shape("M4 16l10-9 18-1 12 9-15 2z", tile)
    + pen("M14 7l-2 8m20-9-3 11m-18 3h4v3h-4zm8-.4h4v3h-4zm14-.6h4v3h-4z") + shape("M26 25v-6h4v6z", wood),
  lookout: post(16, 13) + post(29, 13) + pen("M18 26l12-12m-12 0 12 12")
    + shape("M13 12l20-1v5l-20 1z", wood) + pen("M15 12V8m15 3V7m-9 5V7")
    + shape("M11 8l9-5 6-1 11 5-15 2z", sea) + pen("M22 9l4-7M34 15l4 12m-1-4-4 .5m3-4-4 .5"),
  tower: shape("M17 10l11-2 5 2v16l-12 2-5-2z", sand) + shape("M21 12l12-2v16l-12 2z", chalk)
    + shape("M14 10l10-8 11 7-14 4z", tile) + pen("M24 2l-3 11m4 4v-2l3-.5v2zm0 5v-2l3-.5v2zm-8 1 2 .7m9 2 4-.6"),
  market: post(10, 11) + post(35, 10) + shape("M7 14l6-8 22-1 6 8q-2 5-6 1-3 4-7 0-3 4-7 .5-3 4-7 0-4 4-7-.5z", chalk)
    + shape("M16 6h5l-1 8q-3 4-6 .5zm11-.5h5l3 8.5q-3 4-7 0z", sea)
    + dot(17, 19, 2, tile) + dot(21, 18, 2, gold) + dot(30, 18, 2.2, leaf) + shape("M9 20l29-1v6l-28 1z", wood) + pen("M13 23l20-1"),
  boatyard: shape("M7 13l9-8 14 1 6 7-16 2z", sea) + post(9, 14) + post(29, 14)
    + pen("M15 14v6m10-6v4m0 4 14 5m-19-4 14 6") + shape("M16 19q11 2 25-4-4 10-17 9z", wood) + pen("M23 21l12-3"),
  netYard: ripple + post(7, 9) + post(36, 5) + shape("M5 23l31-2 7 3-31 3z", wood)
    + shape("M9 12Q21 25 37 9Q29 30 9 12z", sea) + pen("M14 15l5 6 3-3 4 3 4-6m-18 0 3-2")
    + shape("M7 9Q24 14 37 5l4 6q-15 8-34 1z", chalk) + shape("M26 11l5-2 1 4-5 1z", tile) + dot(12, 16, 1.5, gold),
  bathhouse: shape("M3 25L7 12l9-6 17 2 10 15z", sand) + shape("M7 25v-9l6-4h23l5 5v8z", chalk)
    + shape("M19 25v-6a5 5 0 0 1 10 0v6z", sea) + shape("M10 23v-4a3 3 0 0 1 6 0v4zm22 0v-4a3 3 0 0 1 6 0v4z", gold)
    + pen("M16 12q6-8 15 0M20 7q3-2 0-5m6 5q-2-2 1-5M5 26h38M17 29h13"),
  storehouse: shape("M7 13h31v13H7z", wood) + shape("M4 14l8-7 20-1 9 7z", sea)
    + shape("M13 26V15l16-.5V26z", tile) + pen("M21 15v11m-7-10 6 8m8-8-6 8M19 11l4-7h16v9")
    + dot(38, 6, 2, sand) + shape("M36 14h6v6h-6z", gold),
  bakery: shape("M10 14l9-8 15 5 1 14-25 1z", chalk) + shape("M26 10V4h5v9z", wood)
    + shape("M7 15l11-10 11 4 9 6-19-5-9 7z", tile) + shape("M14 25v-4a5 5 0 0 1 10 0v4z", ink)
    + shape("M15 24q3-7 8-3l-.5 2z", gold) + pen("M27 17h5v4h-5zM28 2q4 1 6-.7"),
  hull: ripple + shape("M5 18q16 5 37-4-3 11-21 12-10 0-16-8z", wood)
    + shape("M15 18V12l17-2v8z", chalk) + shape("M12 12l7-5 12-1 4 5z", tile)
    + pen("M9 20V6l7 2-6 2m8 6v-2h3v2zm6-1v-2h3v2zm-10 6q10 2 21-3"),
  lighthouse: ripple + shape("M17 25l4-15h7l4 15q-7 3-15 0z", chalk) + shape("M19.5 16l10 2 1 4-12-2z", tile)
    + shape("M20 10V6h9v4z", gold) + shape("M18 6l6-4 7 4z", sea) + pen("M18 11h13m-7-5v4M9 7l7 1m17-1 6-2"),
  palm: shape("M18 27q8-9 6-16l3-1q2 10-4 17z", wood)
    + shape("M25 11Q18 0 12 5l7 4Q8 6 6 16q6-4 14-4-7 3-7 10 5-6 13-10 6 2 9 8 1-6-5-10l12 3Q37 4 28 8q1-4 6-5-7-2-9 8z", leaf) + pen("M22 22l3 1m-1-6 2 1"),
  bougainvillea: shape("M9 26l7-9q-5-6 4-7-2-8 6-6 6-4 8 3 8 2 1 9-2 6-10 3l-9 7z", leaf)
    + pen("M12 26l16-15m-8 8 3-9m1 6 9-3") + [[18,13],[24,8],[30,7],[32,13],[25,16]].map(([x,y]) =>
      shape(`M${x} ${y}q-5-1-3-4 2-1 3 1 2-3 4-1 1 2-4 4z`, berry)).join(""),
  scrub: shape("M9 25q5-6 0-12 7 1 10 9-5-11-1-15 6 5 6 13 2-10 8-13 1 7-4 14 5-7 12-7-3 7-10 11z", leaf)
    + pen("M17 25l-3-5m10 5 3-10m6 11 6-2"),
  rock: shape("M6 23l6-11 13-6 12 6 5 12-17 3z", sand) + shape("M6 23l14-5 5-12-13 6z", chalk)
    + shape("M20 18l11-3 6-3 5 12-17 3z", "#a59882") + pen("M31 15l3 5m-20-6 4-3m-5 15 4 1"),
  barrels: `<g transform="translate(25 8) scale(.87)">${barrel}</g><g transform="translate(12 10)">${barrel}</g>`,
  crates: shape("M24 9l9-3 7 3v11l-10 2-6-3z", sand) + pen("M24 9l6 3 10-3m-10 3v10m1-3 7-8")
    + shape("M8 15l13-4 10 5v10l-14 2-9-4z", wood) + pen("M8 15l9 4 14-3m-14 3v9m2-3 10-7m-10 2 10 4m-19-7 5 7"),
  lantern: shape("M12 27V5l16-.5 1 2-14 1v19z", wood) + pen("M27 7v3m-11 4 7-7")
    + shape("M22 14l5-4 5 4z", sea) + shape("M22 15l1.5 8h7l1.5-8z", gold) + pen("M27 15v8m-4 1h8M18 19h-3m20 1 3 1m-3-6 3-2"),
  nets: post(7, 6) + post(38, 7) + shape("M9 8q14 7 29 1l-3 12q-10 6-23 0z", sea)
    + pen("M12 10l12 14m-5-12 11 11m-4-11 8 9m-2-10 4 6m-1-6L23 24m5-12L17 23m4-11-9 8m3-9-4 5"),
  laundry: post(6, 6) + post(39, 5) + pen("M7 8q17 10 33-1")
    + shape("M11 10l9 2-2 11-9-2z", sea) + shape("M23 12l3 .3q2 3 4-.8l3-1 4 4-3 3-2-2 1 7-9 1-.5-8-2 1-2-3z", tile),
  crane: shape("M17 26l2-17 4-2 1 19z", wood) + shape("M12 14L33 4l1 3-21 10z", sand)
    + pen("M20 21l11-13m3-1v11c0 4-5 4-5 0m-15 9h13") + dot(20, 16, 2.4, sea),
  rowboat: ripple + shape("M5 19q10-8 33-6l5-2q-4 12-22 14-11 0-16-6z", wood)
    + shape("M6 19q13-8 34-6-12 8-34 6z", sand) + pen("M16 15l4 4m3-6 5 4M13 7l22 16") + shape("M31 20l3-1 7 5-3 2z", wood),
  sloop: ripple + shape("M7 22q17 1 33-5-6 10-22 9z", sea) + pen("M24 22V3")
    + shape("M22 5Q16 16 9 20l13-1z", chalk) + shape("M26 6l11 10-11 3z", tile) + pen("M12 18l7-2"),
  fruitGarland: pen("M5 7q18 13 38-1M13 12l1 3m7-1 1 4m7-5 1 3m6-6v4")
    + dot(14, 17, 3.3, gold) + dot(22, 20, 3.8, tile) + dot(30, 18, 3.5, gold) + dot(36.5, 15, 2.6, tile)
    + shape("M13 13q-6 1-6-4 4 0 6 4zm12 2q2-6 7-5-2 5-7 5z", leaf),
  pennant: post(13, 4) + shape("M15 6q7-4 14 0 5 2 11-1l-8 8 5 4q-8 3-13-2-4-2-9 1z", tile)
    + shape("M19 8l4 2-3 3-2-2z", chalk) + pen("M26 8q3 3 7 2M9 27l11-.4"),
  grotto: ripple + shape("M4 23l6-11 7-2 4-6 11 1 9 9 2 10z", sand) + shape("M14 23q2-11 10-12 9 1 10 13z", ink)
    + shape("M8 25q9-5 17-4 5 2 12 1l4 3q-14 3-33 0z", sea) + pen("M8 17l8-4m14-6 5 5m-19 12 7-1m9-.5 7-3m-6 2v4m5-6v4"),
};

/** Decorative art for a catalog choice; unknown choices get an empty paper plate. */
export function catalogArt(key: string): string {
  const drawing = Object.hasOwn(plates, key) ? plates[key] : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32" width="48" height="32" aria-hidden="true" focusable="false"><path fill="#efe2c7" d="M2 14Q4 3 17 2q13-2 23 3 9 5 6 17-2 8-19 8-14 2-22-3-5-4-3-13Z"/><ellipse cx="24" cy="26.3" rx="18" ry="2.1" fill="#d5c6a9"/><g stroke="${ink}" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round">${drawing}</g></svg>`;
}
