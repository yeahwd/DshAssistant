/** Inline control glyphs for the script-free management console. */
const paths = {
  agent: '<path d="m12 2 8 4.5v9L12 21l-8-5.5v-9z"/><path d="m9 10 3-2 3 2-3 2z"/>',
  ai: '<path d="M4 4h13v16H4zM7 15l2.5-7 2.5 7m-4-2h3M15 2v4m4-2h3"/>',
  pulse: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  client: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18m-13 4h3"/>',
  shield: '<path d="m12 2 8 4v5c0 5-4 8-8 11-5-3-8-6-8-11V6zM12 8v6"/>',
  integrate: '<circle cx="5" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="12" r="2.5"/><path d="M5 8v8m1-9 11 4"/>',
  log: '<path d="M9 5H5v16h14V5h-4"/><rect x="9" y="2" width="6" height="5" rx="1"/><path d="M8 11h8m-8 4h6"/>',
  role: '<circle cx="10" cy="7" r="4"/><path d="M2 21v-2a8 8 0 0 1 9-8m2 5 3 1 4-2v3c0 2-2 4-4 5-2-1-3-2-3-4z"/>',
  seat: '<circle cx="10" cy="7" r="3.5"/><path d="M3 21v-2a7 7 0 0 1 9-7m2 2h7v6h-7zm2 6v2m3-2v2"/>',
  department: '<rect x="8.5" y="2.5" width="7" height="5.5" rx="1"/><path d="M12 8v4M5.5 16v-4h13v4"/><rect x="2.5" y="16" width="6" height="5" rx="1"/><rect x="15.5" y="16" width="6" height="5" rx="1"/>',
  overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  members: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2"/>',
  assistants: '<path d="m12 2 2.3 6.2L21 11l-6.7 2.8L12 20l-2.4-6.2L3 11l6.6-2.8zM19 17v4m-2-2h4"/>',
  policy: '<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  knowledge: '<path d="M3 5.5q5-2 9 1 4-3 9-1v13q-5-2-9 1-4-3-9-1zM12 7v12"/>',
  usage: '<path d="M4 3v17h17M8 15v-4m5 4V6m5 9v-6"/>',
  audit: '<path d="m12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  operations: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 7.5h2m-2 10h2"/>',
  account: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  company: '<path d="M3 21h18M5 21V6l9-3v18m0-12 5 2v10M8.5 8v1m0 3v1m0 3v1"/>',
  pending: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  exit: '<path d="M9 4H5v16h4m1-8h11m-4-4 4 4-4 4"/>',
} as const

/** Render a decorative glyph beside its accessible text.
 * @param name Control or destination represented by the glyph.
 * @returns Inline SVG without an independent accessibility label.
 */
export function consoleIcon(name: keyof typeof paths): string {
  return `<svg class="glyph" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
}
