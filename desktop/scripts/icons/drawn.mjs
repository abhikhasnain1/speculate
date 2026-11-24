/*
 * Original Speculate icons, drawn on a 24 grid (live area 3..21), stroke 1.75, round caps and joins.
 * Inner SVG markup only: the root supplies fill="none" stroke="currentColor". Use fill="currentColor" stroke="none" for solid marks.
 * The normaliser (normalise.mjs) recentres every icon's bounding box on (12, 12).
 */

const f = (n) => Math.round(n * 100) / 100;

/** Eight-tooth gear outline. */
function gear() {
  const teeth = 8;
  const rOuter = 9.6;
  const rInner = 7.4;
  const half = (Math.PI / teeth) * 0.5; // half-width of a tooth at the tip
  const base = (Math.PI / teeth) * 0.78; // half-width of a tooth at the root
  const pts = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    for (const [da, r] of [
      [-base, rInner],
      [-half, rOuter],
      [half, rOuter],
      [base, rInner],
    ]) {
      pts.push(`${f(12 + Math.cos(a + da) * r)} ${f(12 + Math.sin(a + da) * r)}`);
    }
  }
  return `<path d="M${pts.join('L')}Z"/><circle cx="12" cy="12" r="3"/>`;
}

/** Point on a rotated ellipse (orbit satellite). */
function orbitPoint(theta, a, b, rotDeg) {
  const t = (theta * Math.PI) / 180;
  const r = (rotDeg * Math.PI) / 180;
  const x = a * Math.cos(t);
  const y = b * Math.sin(t);
  return [f(12 + x * Math.cos(r) - y * Math.sin(r)), f(12 + x * Math.sin(r) + y * Math.cos(r))];
}
const sat = orbitPoint(205, 9.2, 3.6, -30);

export const DRAWN = {
  /* navigation: the eight destinations */
  settings: gear(),
  collections:
    '<rect x="4" y="9.5" width="16" height="10.5" rx="2"/><path d="M7 6.5h10M9.5 3.5h5"/>',
  databases:
    '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3V6M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3"/>',
  sources:
    '<path d="M12 6.8C10.4 5.3 8 4.5 4.5 4.5v13c3.5 0 5.9.8 7.5 2.3 1.6-1.5 4-2.3 7.5-2.3v-13c-3.5 0-5.9.8-7.5 2.3zM12 6.8v12"/>',
  texts:
    '<path d="M12.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h8.5a2 2 0 0 0 2-2V15"/><path d="M8.5 8h3M8.5 11.5h2.5"/><path d="M19.4 6.1l-6.9 6.9-.9 2.9 2.9-.9 6.9-6.9a1.9 1.9 0 0 0-2.9-2z"/>',
  compose:
    '<path d="M4.5 6.5h5M4.5 12h3M4.5 17.5h5"/><path d="M12.5 8.5h7M17 5.5l3 3-3 3M19.5 15.5h-7M15 12.5l-3 3 3 3"/>',
  projects:
    '<path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2.5h7.4a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  observe: `<ellipse cx="12" cy="12" rx="9.2" ry="3.6" transform="rotate(-30 12 12)"/><circle cx="12" cy="12" r="2.4"/><circle cx="${sat[0]}" cy="${sat[1]}" r="1.25" fill="currentColor" stroke="none"/>`,
  zines:
    '<path d="M7 3.5h9.5a2 2 0 0 1 2 2V19a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM9 3.5v17M12 8h3.5M12 11.5h3.5"/><path d="M20.5 7v12.5"/>',
  trash:
    '<path d="M4.5 7h15M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6.5 7l.8 11.5a2 2 0 0 0 2 1.5h5.4a2 2 0 0 0 2-1.5L17.5 7M10 11v5.5M14 11v5.5"/>',

  /* general */
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  'chevron-up': '<path d="M6 15l6-6 6 6"/>',
  'chevrons-up-down': '<path d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4"/>',
  'arrow-left': '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
  more: '<circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  'more-vertical':
    '<circle cx="12" cy="5.5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="18.5" r="1.6" fill="currentColor" stroke="none"/>',
  sort: '<path d="M7 4.5v15M7 19.5l-3-3M7 19.5l3-3M17 19.5v-15M17 4.5l-3 3M17 4.5l3 3"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r="1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="17.5" r="1" fill="currentColor" stroke="none"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/>',
  'external-link':
    '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  refresh:
    '<path d="M4.5 12a7.5 7.5 0 0 1 13-5.1L19.5 9M19.5 4.5V9H15M19.5 12a7.5 7.5 0 0 1-13 5.1L4.5 15M4.5 19.5V15H9"/>',
  warning: '<path d="M12 4l9 15.5H3zM12 10v4.5M12 17.25h.01"/>',
  error: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5M12 16.25h.01"/>',
  success: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.25l2.8 2.8 5.2-5.6"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.1-2.5 3.6M12 17h.01"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  monitor: '<rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>',
  'eye-off':
    '<path d="M4 4l16 16M10 6.2A9 9 0 0 1 12 6c4.5 0 7.5 3.5 8.5 6a11 11 0 0 1-2.2 3.2M6.5 7.8A11 11 0 0 0 3.5 12c1 2.5 4 6 8.5 6 1.2 0 2.3-.3 3.3-.7M10 10.2a2.5 2.5 0 0 0 3.5 3.5"/>',
  image:
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9.5" r="1.5"/><path d="M3.5 17l5-5 4 4 3-3 5 5"/>',
  tag: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h6.2a2 2 0 0 1 1.4.6l6.3 6.3a2 2 0 0 1 0 2.8l-5.9 5.9a2 2 0 0 1-2.8 0L4.6 13a2 2 0 0 1-.6-1.4z"/><circle cx="8.5" cy="8.5" r="1" fill="currentColor" stroke="none"/>',
  file: '<path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5zM14 3.5v5h5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  merge: '<path d="M6 4.5v3a6 6 0 0 0 6 6v6M18 4.5v3a6 6 0 0 1-6 6"/>',
  command:
    '<path d="M9 9V6.5A2.5 2.5 0 1 0 6.5 9zM15 9V6.5A2.5 2.5 0 1 1 17.5 9zM9 15v2.5A2.5 2.5 0 1 1 6.5 15zM15 15v2.5a2.5 2.5 0 1 0 2.5-2.5zM9 9h6v6H9z"/>',
  'panel-right': '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M14.5 4.5v15"/>',
  'panel-left': '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9.5 4.5v15"/>',
  focus:
    '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/>',
  sparkles:
    '<path d="M11 3.5c.6 4.2 1.8 5.4 6 6-4.2.6-5.4 1.8-6 6-.6-4.2-1.8-5.4-6-6 4.2-.6 5.4-1.8 6-6z"/><path d="M18.5 15.5c.3 1.8.7 2.2 2.5 2.5-1.8.3-2.2.7-2.5 2.5-.3-1.8-.7-2.2-2.5-2.5 1.8-.3 2.2-.7 2.5-2.5z"/>',
  palette:
    '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-.9 1.6-2-.4-1.1.2-2.3 1.5-2.3H17a3.5 3.5 0 0 0 3.5-3.5C20.5 7 16.8 3.5 12 3.5z"/><circle cx="7.6" cy="11.5" r=".9" fill="currentColor" stroke="none"/><circle cx="10" cy="7.6" r=".9" fill="currentColor" stroke="none"/><circle cx="14.6" cy="7.6" r=".9" fill="currentColor" stroke="none"/>',
  sliders:
    '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5zM3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5"/>',

  /* text formatting */
  bold: '<path d="M7 4.5h6a3.5 3.5 0 0 1 0 7H7zM7 11.5h7a3.75 3.75 0 0 1 0 7.5H7z"/>',
  italic: '<path d="M10 4.5h8M6 19.5h8M15 4.5L9 19.5"/>',
  underline: '<path d="M7 4.5v7a5 5 0 0 0 10 0v-7M5 20h14"/>',
  strikethrough:
    '<path d="M4.5 12h15M16.5 7C15.8 5.9 14.2 5 12 5c-2.4 0-4 1.2-4 2.9 0 1.2.8 2 2 2.6M14 13.5c1.3.6 2.1 1.5 2.1 2.7 0 1.7-1.8 2.8-4.1 2.8-2.2 0-3.9-.9-4.5-2.4"/>',
  'align-left': '<path d="M4 6h16M4 10.5h10M4 15h16M4 19.5h10"/>',
  'align-center': '<path d="M4 6h16M7 10.5h10M4 15h16M7 19.5h10"/>',
  'align-right': '<path d="M4 6h16M10 10.5h10M4 15h16M10 19.5h10"/>',
  'align-justify': '<path d="M4 6h16M4 10.5h16M4 15h16M4 19.5h16"/>',
  type: '<path d="M5 7V5.5h14V7M12 5.5V19M9.5 19h5"/>',
  highlight: '<path d="M14 4.5l5.5 5.5-8 8-5.5-5.5zM6 12.5L4.5 19l6.5-1.5M15 21h5"/>',
  'text-color': '<path d="M7 15l5-10.5L17 15M8.8 11.5h6.4M5 20h14"/>',
  'line-spacing':
    '<path d="M9 6h11M9 12h11M9 18h11M4.5 4.5v15M4.5 4.5L3 6M4.5 4.5L6 6M4.5 19.5L3 18M4.5 19.5L6 18"/>',
  'letter-spacing': '<path d="M4 4.5v15M20 4.5v15M8 16l4-9 4 9M9.4 13h5.2"/>',
  case: '<path d="M3.5 17.5L8 6.5l4.5 11M5 13.5h6"/><circle cx="17" cy="14.5" r="3"/><path d="M20 11.5v6"/>',
  volume: '<path d="M4.5 9.5h3L12 5.5v13l-4.5-4h-3zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  'volume-off': '<path d="M4.5 9.5h3L12 5.5v13l-4.5-4h-3zM16 9.5l5 5M21 9.5l-5 5"/>',
  'clear-format': '<path d="M7 5.5h11M12.5 5.5L10.5 19M8.5 19h5M4 4l16 16"/>',
};
