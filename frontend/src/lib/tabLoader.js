// The green "loading" symbol of each tab (same icons as the bottom bar), shown behind a page while it is swiped
// away, so the next tab never appears as an empty or black screen. Plain DOM so it costs nothing while swiping.
const ICONS = {
  "/": '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  "/status": '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/>',
  "/post": '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 12h8"/><path d="M12 8v8"/>',
  "/reels": '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  "/explore": '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  "/calls": '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  "/profile": '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
};

export function tabBackdrop(path) {
  const d = document.createElement("div");
  d.setAttribute("data-tab-backdrop", "1");
  d.style.cssText = "position:fixed;inset:0;z-index:0;display:flex;align-items:center;justify-content:center;background:#0b141a;pointer-events:none";
  d.innerHTML =
    '<div style="position:relative;width:80px;height:80px;display:flex;align-items:center;justify-content:center">' +
    '<span class="animate-spin" style="position:absolute;inset:0;border-radius:9999px;border:3px solid rgba(37,211,102,.2);border-top-color:#25D366"></span>' +
    `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#25D366" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[path] || ICONS["/post"]}</svg>` +
    "</div>";
  return d;
}
