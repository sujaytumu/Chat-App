import { useState } from "react";
import { ANDROID_APP_URL } from "../lib/screenCapture";

// The Android app announces its own version in the browser identity ("TalkiesApp/2" ...). An app installed before
// that existed says only "TalkiesApp": it is missing what the newest app can do (for example opening shared reel
// links straight inside the app). Those people see this small note, once a day, with the download link.
const KEY = "talkies-apk-note";
const oldApp = () => {
  try {
    const ua = navigator.userAgent || "";
    return /TalkiesApp/.test(ua) && !/TalkiesApp\/\d/.test(ua);
  } catch {
    return false;
  }
};
const snoozed = () => {
  try {
    return Date.now() - Number(localStorage.getItem(KEY) || 0) < 24 * 3600 * 1000;
  } catch {
    return false;
  }
};

const ApkUpdateNotice = () => {
  const [show, setShow] = useState(() => oldApp() && !snoozed());
  if (!show) return null;
  const close = () => {
    try { localStorage.setItem(KEY, String(Date.now())); } catch { /* fine */ }
    setShow(false);
  };
  return (
    <div className="fixed left-3 right-3 bottom-[calc(84px+env(safe-area-inset-bottom))] z-[180] rounded-2xl bg-wa-pop text-wa-text2 shadow-2xl border border-white/10 p-3.5 flex items-center gap-3">
      <div className="flex-1 min-w-0">
        <p className="text-[14px] font-semibold">New Talkies app available</p>
        <p className="text-[12px] text-wa-muted mt-0.5">Install it to open shared reels straight in the app.</p>
      </div>
      <a href={ANDROID_APP_URL} onClick={close} className="shrink-0 h-9 px-4 rounded-full bg-[#21C063] text-[#0B141A] text-[13px] font-semibold flex items-center">Install</a>
      <button onClick={close} aria-label="Not now" className="shrink-0 text-wa-muted text-[18px] px-1">×</button>
    </div>
  );
};

export default ApkUpdateNotice;
