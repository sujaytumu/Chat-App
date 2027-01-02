import { useState } from "react";
import { useLocation } from "react-router-dom";

// A reel / post link opened in an Android BROWSER (not inside the Talkies app): a bar at the top hands it to the app in
// one tap. If the app is not installed, the phone simply stays on this page, so the link still works in the browser.
const OpenInAppBar = () => {
  const { pathname, search } = useLocation();
  const [gone, setGone] = useState(() => {
    try { return sessionStorage.getItem("talkies-open-in-app") === "1"; } catch { return false; }
  });
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isLink = (pathname.startsWith("/reels") && /[?&]r=/.test(search)) || (pathname.startsWith("/post") && /[?&]p=/.test(search));
  if (gone || !isLink || !/Android/i.test(ua) || /TalkiesApp/.test(ua) || window.Capacitor?.isNativePlatform?.()) return null;

  const here = `${window.location.origin}${pathname}${search}`;
  const go = () => {
    const intent =
      `intent://${window.location.host}${pathname}${search}#Intent;scheme=https;package=com.sujaytumu.talkies;` +
      `S.browser_fallback_url=${encodeURIComponent(here)};end`;
    window.location.href = intent;
  };
  const close = () => {
    try { sessionStorage.setItem("talkies-open-in-app", "1"); } catch { /* fine */ }
    setGone(true);
  };
  return (
    <div className="fixed top-0 inset-x-0 z-[300] flex items-center gap-3 bg-[#111b21] text-white px-3 pt-[calc(8px+env(safe-area-inset-top))] pb-2 shadow-lg border-b border-white/10">
      <div className="flex-1 min-w-0">
        <p className="text-[14px] font-semibold leading-tight">Open in Talkies</p>
        <p className="text-[11.5px] text-white/60 leading-tight">Watch it in the app</p>
      </div>
      <button onClick={go} className="shrink-0 h-9 px-5 rounded-full bg-[#21C063] text-[#0B141A] text-[13.5px] font-semibold active:scale-95 transition-transform">Open</button>
      <button onClick={close} aria-label="Stay in browser" className="shrink-0 text-white/60 text-[20px] px-1">×</button>
    </div>
  );
};

export default OpenInAppBar;
