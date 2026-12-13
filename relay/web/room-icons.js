// Lucide icons, ISC license. See third-party/room-visual-assets.md.
const strokes = {
  lobby:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  room:'<path d="M3 21h18M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M14 12h.01"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',
  invite:'<path d="M9 17H7a5 5 0 0 1 0-10h2m6 0h2a5 5 0 1 1 0 10h-2M8 12h8"/>',
  person:'<circle cx="12" cy="7" r="4"/><path d="M5 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2"/>',
  settings:'<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="2" fill="var(--surface,#181c24)"/><circle cx="16" cy="17" r="2" fill="var(--surface,#181c24)"/>',
  dots:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  mic:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
  headset:'<path d="M3 14v-3a9 9 0 0 1 18 0v3"/><rect x="3" y="13" width="5" height="7" rx="2"/><rect x="16" y="13" width="5" height="7" rx="2"/>',
  screen:'<path d="M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1m-7 0v5m-5 0h10m-8-11 3-3 3 3m-3-3v5"/>',
  music:'<path d="M9 18V5l12-2v13"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/>',
  camera:'<rect x="2" y="5" width="15" height="14" rx="2"/><path d="m17 10 5-3v10l-5-3"/>',
  leave:'<path d="M10 17l5-5-5-5m5 5H3m11 9h5a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-5"/>',
  file:'<path d="m20 11-9 9a5 5 0 0 1-7-7l10-10a3 3 0 0 1 4 4L8 17a1 1 0 0 1-2-2l9-9"/>',
  emoji:'<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>'
};

export function iconMarkup(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(strokes[name]||'')+'</svg>';
}

export function mountIcons(root=document) {
  for(const element of root.querySelectorAll('[data-icon]'))element.innerHTML=iconMarkup(element.dataset.icon);
}
