import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBackToClose } from "../lib/useBackToClose";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Heart, MessageCircle, Send, Plus, Volume2, VolumeX, Trash2, Loader2, X, Film, Play, Music, Bookmark, AlignJustify, ChevronDown, House, CircleDashed, Phone, Link2, Check, Repeat2, Repeat1, Search, Compass, ChevronLeft, BarChart3, EyeOff, Flag, Eye, Pencil, ChevronRight, Pin } from "lucide-react";
import toast from "react-hot-toast";
import { axiosInstance } from "../lib/axios";
import axios from "axios";
import { optimizeImage } from "../lib/cdn";
import MainNav from "../components/MainNav";
import { readReelsCache, writeReelsCache } from "../lib/reelsCache";
import { useTabSwipe } from "../lib/useTabSwipe";
import { fastVideoUrl, warmVideo } from "../lib/reelVideo";
import { fingerprintFile } from "../lib/fileFingerprint";
import { useAuthStore } from "../store/useAuthStore";
import { draftPut, draftGet, draftDel } from "../lib/draftStore";
import StatusComments from "../components/StatusComments";
import SendReelModal from "../components/SendReelModal";
import StatusMusicSheet from "../components/StatusMusicSheet";
import StatusAudienceSheet, { audienceLabel } from "../components/StatusAudienceSheet";
import { SongBars } from "../components/StatusSong";
import { ReelHeart, ReelComment, ReelRepost, ReelWhatsApp, ReelSave, ReelMenu } from "../components/icons/ReelIcons";
import { readFileAsBase64 } from "../lib/fileUtils";

// Reels: short vertical videos from people you can see — swipe up for the next one, double-tap to like,
// comments, share, and your own post button. Same privacy rule as chats ("who can see whom").

// Looks: pure CSS filters applied while playing, so the original video is never re-encoded.
export const FILTERS = [
  { id: "none", name: "Original", css: "none" },
  { id: "warm", name: "Warm", css: "sepia(.25) saturate(1.3) hue-rotate(-10deg) brightness(1.05)" },
  { id: "cool", name: "Cool", css: "saturate(1.1) hue-rotate(15deg) brightness(1.03) contrast(1.05)" },
  { id: "mono", name: "Mono", css: "grayscale(1) contrast(1.1)" },
  { id: "vivid", name: "Vivid", css: "saturate(1.7) contrast(1.1)" },
  { id: "fade", name: "Fade", css: "contrast(.85) brightness(1.1) saturate(.8)" },
  { id: "vintage", name: "Vintage", css: "sepia(.55) contrast(.95) brightness(1.05) saturate(.9)" },
  { id: "dream", name: "Dream", css: "brightness(1.1) saturate(1.25) contrast(.92) blur(.4px)" },
];
const filterCss = (id) => FILTERS.find((f) => f.id === id)?.css || "none";

const MAX_MB = 200;
const MAX_TOTAL_MB = 54; // video + song together (they travel in one request)
const MAX_SECONDS = 180;
const MAX_REELS = 100; // videos that can wait in one go

const REEL_GAP_MS = 500; // the finished reel stays on its last frame this long before the next one slides in
const GLIDE_MS = 420; // length of the slide to the next reel
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Slide the reel list to a reel in one steady, eased motion (the browser's own "smooth" scroll is short,
// uneven and fights the snapping). Snapping is paused while it glides and the person's own touch stops it.
function glideTo(root, el, ms = GLIDE_MS) {
  if (!root || !el) return;
  if (document.documentElement.classList.contains("reduce-motion")) {
    el.scrollIntoView({ block: "start" });
    return;
  }
  const from = root.scrollTop;
  const dist = el.getBoundingClientRect().top - root.getBoundingClientRect().top;
  if (Math.abs(dist) < 2) return;
  const snap = root.style.scrollSnapType;
  root.style.scrollSnapType = "none";
  let stop = false;
  const finish = () => {
    stop = true;
    root.style.scrollSnapType = snap;
    root.removeEventListener("touchstart", finish);
    root.removeEventListener("wheel", finish);
  };
  root.addEventListener("touchstart", finish, { passive: true, once: true });
  root.addEventListener("wheel", finish, { passive: true, once: true });
  const t0 = performance.now();
  const step = (now) => {
    if (stop) return;
    const p = Math.min(1, (now - t0) / ms);
    root.scrollTop = from + dist * easeInOut(p);
    if (p < 1) requestAnimationFrame(step);
    else finish();
  };
  requestAnimationFrame(step);
}
const count = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n || 0));

const Rail = ({ icon: Icon, label, onClick, active, fill, size = 30 }) => (
  <button onClick={onClick} className="flex flex-col items-center gap-1 text-white drop-shadow-[0_1px_3px_rgba(0,0,0,.6)] active:scale-90 transition-transform">
    <Icon size={size} className={active ? "text-[#ff3040]" : ""} fill={fill ? "currentColor" : "none"} strokeWidth={2} />
    {label !== undefined && <span className="text-[13.5px] font-semibold tabular-nums leading-none">{label}</span>}
  </button>
);

// A curated Instagram reel shown with Instagram's official embed (plays with sound after you tap it).
const InstaReel = ({ reel, active, near }) => {
  // Show only the video part of Instagram's embed: the iframe is made wider than the screen (cuts the black side
  // bars) and pulled up (hides the name / "View profile" bar); the box around it hides the likes / comment footer.
  const W = "min(100vw, calc((100dvh - 126px) * 0.5625))";
  const HEADER = 62; // px of embed header to hide
  return (
    <section className="h-full w-full snap-start snap-always relative bg-black flex items-center justify-center overflow-hidden" data-reel={reel._id}>
      {active || near ? (
        <div className="relative overflow-hidden bg-black" style={{ width: `calc(${W})`, height: `calc(${W} * 1.779)` }}>
          <iframe
            title="Instagram reel"
            src={`https://www.instagram.com/${reel.igPath}/${reel.igCode}/embed/`}
            allow="autoplay; encrypted-media; fullscreen"
            allowFullScreen
            scrolling="no"
            className="absolute border-0 bg-black"
            style={{ top: -HEADER, left: `calc(${W} * -0.2124)`, width: `calc(${W} / 0.702)`, height: `calc(${W} * 1.779 + ${HEADER}px + 520px)` }}
          />
        </div>
      ) : (
        <span className="text-white/40 text-sm">Reel</span>
      )}
    </section>
  );
};

const ReelItem = ({ reel, active, muted, setMuted, soundBlocked, onLike, onComments, onShare, onSave, onFollow, onMenu, onRepost, onNext, near, mount = true, far = false, bg = true, onTag, onUser }) => {
  const video = useRef(null);
  const songEl = useRef(null);
  const [paused, setPaused] = useState(false);
  // Smaller phone-friendly copy first; the original file if that copy fails or is slow to start.
  // Leaving a reel's player behind (scrolled far away) must free its video memory right away. Phones that hold on
  // to many video buffers can run out of memory and restart the app, which looks like jumping back to the chats.
  useEffect(() => {
    const v = video.current; // taken now: by the time the cleanup runs, React has already emptied the ref
    return () => {
      if (!v) return;
      try {
        v.pause();
        v.removeAttribute("src");
        v.load();
      } catch {
        /* already gone */
      }
    };
  }, [mount]);
  const [useOriginal, setUseOriginal] = useState(false);
  const reelSrc = useOriginal ? reel.videoUrl : fastVideoUrl(reel.videoUrl);
  useEffect(() => {
    if (useOriginal || reelSrc === reel.videoUrl || !mount || !(active || near)) return undefined;
    const t = setTimeout(() => {
      const v = video.current;
      if (v && v.readyState < 2) setUseOriginal(true);
    }, 7000);
    return () => clearTimeout(t);
  }, [useOriginal, reelSrc, reel.videoUrl, mount, active, near]);
  const [burst, setBurst] = useState(0);
  const fillEl = useRef(null);
  const dotEl = useRef(null);
  const setProg = (f) => {
    if (fillEl.current) fillEl.current.style.transform = `scaleX(${f})`;
    if (dotEl.current) dotEl.current.style.left = `${f * 100}%`;
  };
  const [rate, setRateState] = useState(() => { try { return Number(localStorage.getItem("reelRate")) || 1; } catch { return 1; } });
  const [rateOpen, setRateOpen] = useState(false);
  // "Play same reel": keep replaying this reel instead of moving to the next one
  const readRepeat = () => { try { return localStorage.getItem("reelRepeat") === "1"; } catch { return false; } };
  const [repeatOn, setRepeatOn] = useState(readRepeat);
  useEffect(() => {
    const sync = () => setRepeatOn(readRepeat());
    window.addEventListener("reelrepeat", sync);
    return () => window.removeEventListener("reelrepeat", sync);
  }, []);
  const toggleRepeat = () => {
    const next = !readRepeat();
    try { localStorage.setItem("reelRepeat", next ? "1" : "0"); } catch { /* ignore */ }
    setRepeatOn(next);
    window.dispatchEvent(new Event("reelrepeat"));
  };
  const [more, setMore] = useState(false);
  const [scrub, setScrub] = useState(false);
  const [fast, setFast] = useState(false); // holding the screen = 2x speed
  const holdTimer = useRef(null);
  const heldRef = useRef(false);
  const bar = useRef(null);
  const lastTap = useRef(0);
  const tapTimer = useRef(null);
  const flippedAt = useRef(0); // when a single tap last paused/played the reel (a quick second tap is a double-tap like and undoes it)
  const endHandled = useRef(false); // the end can be reported twice (timeupdate + ended): move on only once
  // Always says whether THIS reel is the one on screen right now. Callbacks that fire late (a play() that finishes after
  // you swiped on, the tap timer) check it, so a reel you already left can never start playing again.
  const activeRef = useRef(active);
  activeRef.current = active;
  // Only the reel on screen may make sound: if any other reel's video or song starts, stop it at once.
  const mustBeSilent = (e) => { if (!activeRef.current) e.currentTarget.pause(); };

  useEffect(() => {
    const v = video.current;
    if (!v) return undefined;
    if (active) {
      // whatever else is still playing (a reel that was left while it was starting) is stopped first: one reel at a time
      document.querySelectorAll("section[data-reel] video, section[data-reel] audio").forEach((m) => {
        if (m !== v && m !== songEl.current && !m.paused) m.pause();
      });
      setPaused(false);
      endHandled.current = false;
      // (no needless seek: a seek while the page is still sliding in causes a visible hitch)
      const startAt = reel.trim?.start || 0;
      if (Math.abs(v.currentTime - startAt) > 0.05) v.currentTime = startAt;
      v.muted = muted;
      try { const r = Number(localStorage.getItem("reelRate")) || 1; setRateState(r); v.playbackRate = r; if (songEl.current) songEl.current.playbackRate = r; } catch { /* ignore */ }
      if (songEl.current) {
        songEl.current.currentTime = reel.song?.start || 0;
        songEl.current.play().catch(() => {});
      }
      v.play().catch((err) => {
        // Swiping on cancels a play that is still starting (AbortError), and a reel that is no longer on screen must stay
        // stopped - neither is "sound blocked". Only a real autoplay block starts the reel muted so it still plays.
        if (!activeRef.current || err?.name === "AbortError") return;
        if (err?.name !== "NotAllowedError") return;
        v.muted = true;
        setMuted(true, true);
        v.play().catch(() => {});
      });
      if (reel.source === "reel" || !reel.source) axiosInstance.put(`/reels/${reel._id}/view`).catch(() => {});
      else if (reel.source === "status") axiosInstance.put(`/status/${reel._id}/view`).catch(() => {});
    } else {
      clearTimeout(tapTimer.current); // a tap just before swiping on must not start this reel later
      v.pause();
      songEl.current?.pause();
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, reel._id, mount]); // mount: a freshly created video element for the reel on screen has to start too

  // leaving (reel removed / page closed): make sure nothing is left playing
  useEffect(() => () => {
    clearTimeout(tapTimer.current);
    video.current?.pause();
    songEl.current?.pause();
  }, []);

  useEffect(() => {
    if (video.current) video.current.muted = muted;
    if (songEl.current) songEl.current.muted = muted;
  }, [muted]);

  // the trimmed part loops (the file itself is whole)
  const onTime = (e) => {
    const v = e.currentTarget;
    const start = reel.trim?.start || 0;
    const end = reel.trim?.end || v.duration || 0;
    if (reel.trim && v.currentTime >= end - 0.05 && !scrub) {
      finished();
      return;
    }
  };

  // smooth progress bar: follows the video every frame without re-rendering the reel
  useEffect(() => {
    if (!active) return undefined;
    let raf;
    // Phones report the video's time in small steps (a few times a second), which made the line creep and jump.
    // Between two reports the position is worked out from the real clock, so the line glides at the video's own speed.
    const clock = { t: -1, at: 0 };
    const tick = () => {
      const v = video.current;
      if (v && !scrub) {
        const start = reel.trim?.start || 0;
        const end = reel.trim?.end || v.duration || 0;
        const nowMs = performance.now();
        if (v.currentTime !== clock.t) {
          clock.t = v.currentTime;
          clock.at = nowMs;
        }
        const running = !v.paused && !v.seeking && v.readyState >= 3;
        const shown = running ? Math.min(clock.t + Math.min(0.3, ((nowMs - clock.at) / 1000) * (v.playbackRate || 1)), end || Infinity) : v.currentTime;
        if (end > start) setProg(Math.min(1, Math.max(0, (shown - start) / (end - start))));
        // a trimmed reel ends exactly at its trim point (checked every frame, not at timeupdate's ~4 times a second)
        if (reel.trim && end > start && !v.paused && !v.seeking && v.currentTime >= end - 0.03) finished();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, scrub, reel._id]);

  // Played to the end: go to the next reel by itself (the last one starts over).
  const finished = () => {
    const v = video.current;
    if (!v || !active || endHandled.current) return;
    if (!readRepeat()) {
      endHandled.current = true;
      v.pause(); // the last frame stays on screen (for the short pause before the next reel slides in)
      if (onNext && onNext(reel._id)) return;
      songEl.current?.pause(); // the very last reel just stops there - nothing is repeated
      return;
    }
    v.currentTime = reel.trim?.start || 0;
    if (songEl.current) songEl.current.currentTime = reel.song?.start || 0;
    v.play().catch(() => {});
  };

  // Drag the bar to jump to any moment.
  const seekTo = (clientX) => {
    const v = video.current;
    const r = bar.current?.getBoundingClientRect();
    if (!v || !r) return;
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const start = reel.trim?.start || 0;
    const end = reel.trim?.end || v.duration || 0;
    if (!(end > start)) return;
    const t = start + f * (end - start);
    v.currentTime = Math.min(t, Math.max(start, end - 0.1));
    if (songEl.current && reel.song) songEl.current.currentTime = (reel.song.start || 0) + (t - start);
    setProg(f);
  };
  const scrubDown = (e) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setScrub(true);
    seekTo(e.clientX);
  };
  const scrubMove = (e) => {
    if (scrub) seekTo(e.clientX);
  };
  const scrubUp = () => setScrub(false);

  const setRate = (r) => {
    if (video.current) video.current.playbackRate = r;
    if (songEl.current) songEl.current.playbackRate = r;
  };
  const chooseRate = (r) => {
    setRateState(r);
    setRate(r);
    setRateOpen(false);
    try { localStorage.setItem("reelRate", String(r)); } catch { /* ignore */ }
  };
  const holdStart = () => {
    heldRef.current = false;
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      heldRef.current = true;
      setRate(2);
      setFast(true);
    }, 350);
  };
  const holdEnd = () => {
    clearTimeout(holdTimer.current);
    if (heldRef.current) {
      setRate(rate);
      setFast(false);
      setTimeout(() => (heldRef.current = false), 60); // swallow the click that follows a hold
    }
  };

  const tap = () => {
    if (heldRef.current) return;
    const now = Date.now();
    if (now - lastTap.current < 280) {
      clearTimeout(tapTimer.current);
      lastTap.current = 0;
      if (Date.now() - flippedAt.current < 450) { // the first tap already paused/played at once: put it back
        const v = video.current;
        if (v && activeRef.current) {
          if (v.paused) { v.play().catch(() => {}); songEl.current?.play().catch(() => {}); setPaused(false); }
          else { v.pause(); songEl.current?.pause(); setPaused(true); }
        }
      }
      if (!reel.liked) onLike(reel, true);
      setBurst((b) => b + 1);
      return;
    }
    lastTap.current = now;
    if (soundBlocked) { setMuted(false); return; } // first tap turns the sound on, like Instagram
    tapTimer.current = setTimeout(() => {
      const v = video.current;
      if (!v || !activeRef.current) return;
      flippedAt.current = Date.now();
      if (v.paused) {
        endHandled.current = false; // playing it again from the end counts as a fresh play
        v.play().catch(() => {});
        songEl.current?.play().catch(() => {});
        setPaused(false);
      } else {
        v.pause();
        songEl.current?.pause();
        setPaused(true);
      }
    }, 0); // at once, like Instagram: no wait to see whether a second tap follows
  };

  return (
    <section className="h-full w-full snap-start snap-always relative bg-black flex items-center justify-center overflow-hidden" style={{ contain: "layout paint" }} data-reel={reel._id}>
      {/* Only the reel on screen and its neighbours get a real video player; the rest are just a still picture.
          That keeps phone memory and the video decoder free, which is what stops the lag. */}
      {/* Whatever the video's shape, it is shown whole (never cropped); the empty space is filled with a soft blurred copy of its first frame */}
      {reel.poster && bg && <img src={reel.poster} alt="" aria-hidden="true" decoding="async" draggable={false} className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-45 pointer-events-none" />}
      {mount ? (
        <video
          ref={video}
          src={reelSrc}
          poster={reel.poster}
          playsInline
          disablePictureInPicture
          preload={active || near ? "auto" : "metadata"}
          onError={() => setUseOriginal(true)}
          onTimeUpdate={onTime}
          onPlay={mustBeSilent}
          onEnded={finished}
          onLoadedMetadata={(e) => { if (reel.trim?.start) e.currentTarget.currentTime = reel.trim.start; }}
          style={{ filter: reel.filter && reel.filter !== "none" ? filterCss(reel.filter) : undefined, transform: "translateZ(0)" }}
          className="absolute inset-0 w-full h-full object-contain"
        />
      ) : (
        reel.poster && !far && <img src={reel.poster} alt="" decoding="async" className="absolute inset-0 w-full h-full object-contain" />
      )}
      {reel.song?.url && <audio ref={songEl} src={reel.song.url} loop onPlay={mustBeSilent} preload={active ? "auto" : "none"} />}
      <div className="absolute inset-0 touch-pan-y select-none" onClick={tap} onPointerDown={holdStart} onPointerUp={holdEnd} onPointerLeave={holdEnd} onPointerCancel={holdEnd} onContextMenu={(e) => e.preventDefault()} />
      {fast && (
        <div className="absolute top-16 inset-x-0 flex justify-center pointer-events-none z-10">
          <span className="px-3 py-1 rounded-full bg-black/55 text-white text-[13px] font-semibold">2× speed</span>
        </div>
      )}
      {reel.pinned && <span className="absolute z-20 left-3 top-[calc(66px+env(safe-area-inset-top))] flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/50 backdrop-blur-sm ring-1 ring-white/15 text-white text-[12px] font-semibold pointer-events-none"><Pin size={12} className="text-[#25D366]" fill="currentColor" /> Pinned</span>}
      <div className="absolute z-20 right-3 top-[calc(64px+env(safe-area-inset-top))] flex flex-col items-end gap-1.5">
        <button onClick={() => setRateOpen((o) => !o)} className="min-w-[44px] h-8 px-2.5 rounded-full bg-black/45 backdrop-blur-sm ring-1 ring-white/15 text-white text-[13px] font-bold tabular-nums active:scale-95 transition-transform" aria-label="Playback speed">{rate}×</button>
        <button onClick={toggleRepeat} className={`size-8 rounded-full backdrop-blur-sm ring-1 flex items-center justify-center active:scale-95 transition-transform ${repeatOn ? "bg-[#25D366] ring-[#25D366] text-black" : "bg-black/45 ring-white/15 text-white"}`} aria-label={repeatOn ? "Play same reel: on" : "Play same reel: off"} title="Play same reel"><Repeat1 size={16} /></button>
        {rateOpen && (
          <div className="flex flex-col rounded-2xl bg-black/75 py-1 wa-pop-in">
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
              <button key={r} onClick={() => chooseRate(r)} className={`px-4 py-1.5 text-[14px] tabular-nums text-left ${r === rate ? "text-[#25D366] font-bold" : "text-white"}`}>{r}×</button>
            ))}
          </div>
        )}
      </div>
      {paused && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <span className="size-20 rounded-full bg-black/40 flex items-center justify-center text-white">
            <Play size={38} fill="currentColor" />
          </span>
        </div>
      )}
      {active && soundBlocked && (
        <div className="absolute top-[calc(76px+env(safe-area-inset-top))] inset-x-0 flex justify-center pointer-events-none">
          <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/55 text-white text-[12.5px]"><VolumeX size={14} /> Tap for sound</span>
        </div>
      )}
      {burst > 0 && (
        <div key={burst} className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <Heart size={110} className="text-white drop-shadow-lg" fill="#ff3040" strokeWidth={0} style={{ animation: "reelHeart .8s ease-out forwards" }} />
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/85 via-black/35 to-transparent pointer-events-none" />

      <div className="absolute right-3 bottom-8 flex flex-col items-center gap-6 z-10">
        <Rail icon={ReelHeart} size={31} label={count(reel.likeCount)} active={reel.liked} fill={reel.liked} onClick={() => onLike(reel, !reel.liked)} />
        <Rail icon={ReelComment} size={28} label={count(reel.comments)} onClick={() => onComments(reel)} />
        <Rail icon={ReelRepost} size={30} label={count(reel.reposts)} active={reel.reposted} onClick={() => onRepost(reel)} />
        <Rail icon={ReelWhatsApp} size={29} label={count(reel.views)} onClick={() => onShare(reel)} />
        <Rail icon={ReelSave} size={28} label={count(reel.saves)} fill={reel.saved} onClick={() => onSave(reel)} />
        <Rail icon={ReelMenu} size={27} onClick={() => onMenu(reel)} />
      </div>

      <div className="absolute left-4 right-[72px] bottom-6 text-white z-10">
        {reel.repostedBy && (
          <p className="mb-1.5 flex items-center gap-1.5 text-[12.5px] text-white/85"><Repeat2 size={14} /> {reel.repostedBy.fullName} reposted</p>
        )}
        <div className="flex items-center gap-2.5">
          <button onClick={() => !reel.external && onUser(reel.user)} className="flex items-center gap-2.5 min-w-0">
            <img src={optimizeImage(reel.user?.profilePic || "/avatar.png", 96)} alt="" className="size-11 rounded-full object-cover border-2 border-white/60 bg-neutral-800 shadow-md" />
            <span className="font-semibold text-[15.5px] drop-shadow truncate max-w-[40vw]">{reel.user?.fullName}</span>
          </button>
          {!reel.mine && !reel.external && reel.source !== "discover" && (
            <button
              onClick={() => onFollow(reel)}
              className={`ml-1 px-3.5 py-1 rounded-lg border text-[14px] font-semibold ${reel.following ? "border-white/40 text-white/80" : "border-white text-white"}`}
            >
              {reel.following ? "Following" : "Follow"}
            </button>
          )}
        </div>
        {reel.song?.url ? (
          <p className="mt-2 flex items-center gap-1.5 text-[13px] text-white/95"><Music size={13} /> <span className="truncate">{reel.song.name || "Original audio"}</span></p>
        ) : (
          <p className="mt-2 flex items-center gap-1.5 text-[13px] text-white/80"><Music size={13} /> <span className="truncate">Original audio · {reel.user?.fullName}</span></p>
        )}
        {reel.caption && (
          <p onClick={() => setMore((m) => !m)} className={`mt-1.5 text-[14.5px] leading-snug drop-shadow whitespace-pre-wrap break-words ${more ? "max-h-40 overflow-y-auto" : "line-clamp-1"}`}>
            {reel.caption.split(/(#[\p{L}\p{M}\p{N}_]{2,30})/gu).map((part, i) =>
              part.startsWith("#") && part.length > 2 ? (
                <button key={i} onClick={(e) => { e.stopPropagation(); onTag(part.slice(1).toLowerCase()); }} className="font-semibold text-white underline-offset-2 active:underline">{part}</button>
              ) : (
                part
              )
            )}
          </p>
        )}
      </div>
      <div
        className="absolute inset-x-0 bottom-0 h-7 z-20 flex items-end touch-none"
        onPointerDown={scrubDown}
        onPointerMove={scrubMove}
        onPointerUp={scrubUp}
        onPointerCancel={scrubUp}
        onClick={(e) => e.stopPropagation()}
      >
        <div ref={bar} data-no-swipe className={`relative w-full bg-white/25 transition-[height] ${scrub ? "h-[7px]" : "h-[3px]"}`}>
          <div ref={fillEl} className="h-full w-full bg-white origin-left will-change-transform" style={{ transform: "scaleX(0)" }} />
          <span ref={dotEl} className={`absolute top-1/2 size-3.5 -translate-y-1/2 -translate-x-1/2 rounded-full bg-white shadow transition-opacity ${scrub ? "opacity-100" : "opacity-0"}`} style={{ left: 0 }} />
        </div>
      </div>
    </section>
  );
};

// A video upload is retried by itself (up to 4 tries) when the connection drops or the server is waking up
// (502/503/504); a real refusal (too long, too big, daily limit...) is shown at once.
const withRetry = async (call) => {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await call();
    } catch (err) {
      lastErr = err;
      const st = err.response?.status;
      const dropped = !err.response && err.code === "ERR_NETWORK";
      if (!(dropped || st === 502 || st === 503 || st === 504)) throw err;
      await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
    }
  }
  throw lastErr;
};
const uploadReel = (body, cfg) => withRetry(() => axiosInstance.post("/reels", body, cfg)); // JSON (needed when a song is added)
// The video file itself goes up as it is (no base64 copy): lighter for the phone and for the server.
const uploadReelRaw = (file, meta, cfg) =>
  withRetry(() =>
    axiosInstance.post("/reels/raw", file, {
      ...cfg,
      headers: { "Content-Type": file.type || "video/mp4", "X-Reel-Meta": encodeURIComponent(JSON.stringify(meta)) },
    })
  );
// Fast path: the phone sends the video straight to Cloudinary (not through our server), then tells the server it is
// there. Any trouble on the way (not set up, blocked, too big, network) quietly falls back to the old route above.
// Only a clear answer from our own server (repeat video, daily limit, too long) is passed on as it is.
const DIRECT_MAX_BYTES = 95 * 1024 * 1024;
const uploadReelSmart = async (file, meta, cfg) => {
  if (file.size > DIRECT_MAX_BYTES) return uploadReelRaw(file, meta, cfg);
  let sig;
  try {
    sig = (await axiosInstance.post("/reels/sign", { fp: meta.fp, size: file.size, duration: meta.duration })).data;
  } catch (err) {
    if ([400, 409, 429].includes(err?.response?.status)) throw err;
    return uploadReelRaw(file, meta, cfg);
  }
  let up;
  try {
    const form = new FormData();
    form.append("file", file);
    form.append("api_key", sig.apiKey);
    form.append("timestamp", String(sig.timestamp));
    form.append("signature", sig.signature);
    form.append("folder", sig.folder);
    up = (await axios.post(`https://api.cloudinary.com/v1_1/${sig.cloudName}/video/upload`, form, { timeout: cfg?.timeout, onUploadProgress: cfg?.onUploadProgress })).data;
  } catch (err) {
    console.warn("Direct upload failed, using the server route:", err?.response?.status, err?.message);
    return uploadReelRaw(file, meta, cfg);
  }
  try {
    // the video is already safe on Cloudinary: ask the server again if it is busy waking up, instead of sending the whole video a second time
    return await withRetry(() => axiosInstance.post("/reels/direct", { ...meta, publicId: up.public_id, size: file.size, duration: up.duration || meta.duration }));
  } catch (err) {
    if ([400, 409, 429].includes(err?.response?.status)) throw err;
    return uploadReelRaw(file, meta, cfg);
  }
};
// Plain words for what went wrong with one video.
const reasonOf = (err) => {
  const st = err?.response?.status;
  const msg = err?.response?.data?.error || err?.response?.data?.message;
  if (msg) return String(msg);
  if (st === 413) return "too big for the server (max 200 MB)";
  if (st === 429) return "too many requests - wait a minute and retry";
  if (st >= 500) return `server error ${st} (it may have been restarting)`;
  if (err?.code === "ECONNABORTED") return "the upload took too long (slow connection)";
  if (!err?.response) return "the connection dropped during the upload";
  return err?.message || "unknown problem";
};

const NewReel = ({ onClose, onPosted, onAdded }) => {
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState("");
  const [duration, setDuration] = useState(0);
  const [caption, setCaption] = useState("");
  const [pct, setPct] = useState(0);
  const [busy, setBusy] = useState(false);
  // While a video is going up the screen stays awake, so the phone never sleeps and drops the upload half-way.
  useEffect(() => {
    if (!busy || !navigator.wakeLock?.request) return undefined;
    let lock = null;
    let gone = false;
    const hold = () => navigator.wakeLock.request("screen").then((l) => { if (gone) l.release().catch(() => {}); else lock = l; }).catch(() => {});
    hold();
    const again = () => { if (document.visibilityState === "visible") hold(); };
    document.addEventListener("visibilitychange", again);
    return () => { gone = true; document.removeEventListener("visibilitychange", again); lock?.release().catch(() => {}); };
  }, [busy]);
  const [filter, setFilter] = useState("none");
  const [range, setRange] = useState([0, 0]); // trim start / end in seconds (end 0 = untouched)
  const [song, setSong] = useState(null); // { data, name, size, mime }
  const [showMusic, setShowMusic] = useState(false);
  const [extras, setExtras] = useState([]); // more videos picked in the same go: posted one after another after this one
  const [progress, setProgress] = useState(""); // "Posting 2 of 4"
  const [failed, setFailed] = useState([]); // videos that did not go, with the reason
  const [audience, setAudience] = useState(null); // null = my default for reels
  const [showAudience, setShowAudience] = useState(false);
  const pick = useRef(null);
  const prev = useRef(null);
  const songInput = useRef(null);
  const [heard, setHeard] = useState(false); // the preview starts silent (phones only autoplay muted); the speaker button turns the sound on
  const trimmed = duration > 0 && (range[0] > 0.05 || (range[1] > 0 && range[1] < duration - 0.05));
  const effEnd = range[1] > 0 ? range[1] : duration;
  const effLen = Math.max(0, effEnd - range[0]);

  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);
  useEffect(() => {
    axiosInstance.get("/privacy").then((r) => setAudience((cur) => cur || r.data.reels)).catch(() => {});
  }, []);

  // Unfinished upload is kept on this device: after an update, a reload or leaving the app the picked videos,
  // caption and edits come back, so one tap on Share posts them all.
  const draftKey = `reels:${useAuthStore.getState().authUser?._id || "me"}`;
  const restored = useRef(false);
  useEffect(() => {
    let live = true;
    draftGet(draftKey).then((d) => {
      if (!live) { restored.current = true; return; }
      if (d?.files?.length) {
        setFile(d.files[0]);
        setUrl(URL.createObjectURL(d.files[0]));
        setExtras(d.files.slice(1));
        setCaption(d.caption || "");
        setFilter(d.filter || "none");
        setRange(d.range || [0, 0]);
        toast(`Your ${d.files.length} video${d.files.length === 1 ? "" : "s"} ${d.files.length === 1 ? "is" : "are"} still here`, { icon: "📥" });
      }
      restored.current = true;
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!restored.current) return undefined;
    const t = setTimeout(() => {
      if (!file || busy) return;
      draftPut(draftKey, { files: [file, ...extras], caption, filter, range });
    }, 500);
    return () => clearTimeout(t);
  }, [file, extras, caption, filter, range, busy, draftKey]);

  const chooseMany = (list) => {
    let files = Array.from(list || []);
    if (!files.length) return;
    if (files.length > MAX_REELS) {
      toast(`Up to ${MAX_REELS} videos at once - the first ${MAX_REELS} were taken`);
      files = files.slice(0, MAX_REELS);
    }
    const ok = [];
    for (const f of files) {
      if (!f.type.startsWith("video/")) { toast.error(`${f.name}: not a video`); continue; }
      if (f.size > MAX_MB * 1024 * 1024) { toast.error(`${f.name}: keep it under ${MAX_MB} MB`); continue; }
      ok.push(f);
    }
    if (!ok.length) return;
    choose(ok[0]);
    setExtras(ok.slice(1));
  };

  // length of a video file (needed by the server), read without playing it
  const probeDuration = (f) =>
    new Promise((resolve) => {
      const u = URL.createObjectURL(f);
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => { resolve(v.duration || 0); URL.revokeObjectURL(u); };
      v.onerror = () => { resolve(0); URL.revokeObjectURL(u); };
      v.src = u;
    });
  const toDataUrl = (f) =>
    new Promise((ok, bad) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.onerror = bad;
      r.readAsDataURL(f);
    });

  const choose = (f) => {
    if (!f) return;
    if (!f.type.startsWith("video/")) return toast.error("Pick a video");
    if (f.size > MAX_MB * 1024 * 1024) return toast.error(`Keep the video under ${MAX_MB} MB`);
    setFile(f);
    setRange([0, 0]);
    setUrl(URL.createObjectURL(f));
  };

  // The same video is never posted twice: before uploading, every picked video is compared (fingerprint, size and
  // length) with what this person already posted and with the others in this batch. Repeats are skipped with a
  // message and only the remaining ones go up.
  const post = async () => {
    if (!file || busy) return;
    setBusy(true);
    let list = [file, ...extras];
    try {
      const info = [];
      for (const f of list) info.push({ fp: await fingerprintFile(f), size: f.size, duration: f === file ? duration : await probeDuration(f) });
      const seen = new Set();
      const keepIdx = [];
      let inBatch = 0;
      info.forEach((x, i) => {
        const key = x.fp || `${x.size}:${Math.round(x.duration * 10)}`;
        if (seen.has(key)) { inBatch += 1; return; }
        seen.add(key);
        keepIdx.push(i);
      });
      let posted0 = 0;
      let dupes = [];
      try {
        const r = await axiosInstance.post("/reels/exists", { items: keepIdx.map((i) => info[i]) });
        dupes = (r.data?.dupes || []).map((k) => keepIdx[k]);
      } catch { /* the server checks again while uploading */ }
      const fresh = keepIdx.filter((i) => !dupes.includes(i));
      posted0 = list.length - fresh.length;
      if (posted0 > 0) {
        toast(posted0 === list.length ? (list.length === 1 ? "This reel is already there" : "These reels are already there") : `${posted0} reel${posted0 === 1 ? " is" : "s are"} already there - skipped. Posting the remaining ${fresh.length}`, { icon: "♻️", duration: 5000 });
      }
      if (!fresh.length) {
        draftDel(draftKey);
        setBusy(false);
        onClose();
        return;
      }
      const head = list[fresh[0]];
      const rest = fresh.slice(1).map((i) => list[i]);
      const headChanged = head !== file;
      setBusy(false);
      return postWith(head, rest, headChanged ? { fresh: true, duration: info[fresh[0]].duration, fp: info[fresh[0]].fp } : { fp: info[0].fp }, Object.fromEntries(fresh.map((i) => [list[i].name + list[i].size, info[i].fp])));
    } catch {
      setBusy(false);
      return postWith(file, extras, {}, {}); // checking is a bonus: if it fails, post as before
    }
  };

  const durationNow = duration;
  const trimmedNow = trimmed;
  const effLenNow = effLen;
  const filterNow = filter;
  const postWith = async (file, extras, o = {}, fps = {}) => {
    const duration = o.duration ?? durationNow; // a different first video (the first one was a repeat) starts without trim or look
    const trimmed = o.fresh ? false : trimmedNow;
    const effLen = o.fresh ? duration : effLenNow;
    const filter = o.fresh ? "none" : filterNow;
    if (!file || busy) return;
    if ((trimmed ? effLen : duration) > MAX_SECONDS + 0.5) return toast.error(`Reels can be at most ${MAX_SECONDS} seconds — trim it shorter`);
    if (song && (file.size + song.size) / 1048576 > MAX_TOTAL_MB) return toast.error("With a song added, the video can be up to about 50 MB - remove the song to post a bigger video");
    setBusy(true);
    setFailed([]);
    const cfg = { timeout: 1800000, onUploadProgress: (e) => e.total && setPct(Math.round((e.loaded / e.total) * 100)) };
    const posted = [];
    const bad = []; // { file, reason }
    const keep = (files) => (files.length ? draftPut(draftKey, { files, caption: "", filter: "none", range: [0, 0] }) : draftDel(draftKey));
    try {
      // the first video carries the caption, look, trim and song
      try {
        const meta = { caption, duration, filter, fp: o.fp || fps[file.name + file.size] || "", ...(trimmed ? { trim: { start: range[0], end: effEnd } } : {}), ...(audience ? { audience } : {}) };
        const res = song
          ? await uploadReel({ video: await toDataUrl(file), ...meta, size: file.size, song: { data: song.data, name: song.name, mime: song.mime, size: song.size, start: 0 } }, cfg)
          : await uploadReelSmart(file, meta, cfg);
        posted.push(res.data);
      } catch (err) {
        if (err?.response?.status === 409) {
          toast("This reel is already there - skipped", { icon: "♻️" }); // the server saw it was a repeat: carry on with the rest
        } else {
        console.warn("Reel upload failed:", file.name, file.size, err?.code, err?.response?.status, err?.message);
        toast.error(`${file.name || "Video"}: ${reasonOf(err)}`);
        setBusy(false);
        setProgress("");
        return;
        }
      }
      keep(extras);
      for (let i = 0; i < extras.length; i++) {
        const f = extras[i];
        setProgress(`Posting ${i + 2} of ${extras.length + 1}`);
        setPct(0);
        try {
          const d = await probeDuration(f);
          if (d > MAX_SECONDS + 0.5) {
            bad.push({ file: f, reason: `longer than ${MAX_SECONDS} seconds (${Math.round(d)}s)` });
          } else {
            const r2 = await uploadReelSmart(f, { caption: "", duration: d, filter: "none", fp: fps[f.name + f.size] || "", ...(audience ? { audience } : {}) }, cfg);
            posted.push(r2.data);
          }
        } catch (e2) {
          if (e2?.response?.status === 409) continue; // already posted: skipped, not an error to retry
          console.warn("Reel upload failed:", f.name, f.size, e2?.code, e2?.response?.status, e2?.message);
          bad.push({ file: f, reason: reasonOf(e2) });
        }
        keep([...extras.slice(i + 1), ...bad.map((x) => x.file)]); // posted ones leave the saved list; failed ones stay
      }
      if (bad.length) {
        // stay here: show which video had which problem, keep them for a retry, and show what did go
        posted.forEach((r) => (onAdded || onPosted)(r));
        setFailed(bad.map((x) => ({ name: x.file.name || "video", mb: (x.file.size / 1048576).toFixed(1), reason: x.reason })));
        choose(bad[0].file);
        setExtras(bad.slice(1).map((x) => x.file));
        setCaption("");
        setFilter("none");
        toast.error(`${posted.length} posted, ${bad.length} didn't go - the reasons are listed below`, { duration: 6000 });
        setBusy(false);
        setProgress("");
        return;
      }
      draftDel(draftKey);
      if (!posted.length) { // every one turned out to be posted already
        toast("Nothing new to post - they are already there", { icon: "♻️" });
        setBusy(false);
        setProgress("");
        onClose();
        return;
      }
      toast.success(posted.length > 1 ? `${posted.length} reels posted` : "Reel posted");
      posted.forEach((r) => onPosted(r));
    } catch (err) {
      toast.error(reasonOf(err));
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black text-white flex flex-col">
      <div className="flex items-center justify-between px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-2">
        <button onClick={onClose} disabled={busy} className="size-10 rounded-full bg-white/10 flex items-center justify-center"><X size={20} /></button>
        <h3 className="font-semibold">New reel</h3>
        <button onClick={post} disabled={!file || busy} className="px-4 py-2 rounded-full bg-[#25D366] text-black text-sm font-semibold disabled:opacity-40">
          {busy ? <Loader2 size={16} className="animate-spin" /> : failed.length ? "Retry" : "Share"}
        </button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 relative">
        {url ? (
          <>
          <video
            ref={prev}
            src={url}
            playsInline
            muted={!heard}
            loop
            autoPlay
            onClick={(e) => (e.currentTarget.paused ? e.currentTarget.play() : e.currentTarget.pause())}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.currentTime >= effEnd - 0.05 || v.currentTime < range[0] - 0.3) v.currentTime = range[0];
            }}
            style={{ filter: filterCss(filter) }}
            className="max-h-full max-w-full rounded-xl"
          />
          <button onClick={() => setHeard((h) => !h)} aria-label={heard ? "Mute preview" : "Hear the video"} className="absolute right-5 bottom-5 size-10 rounded-full bg-black/60 text-white flex items-center justify-center active:scale-95">
            {heard ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
          </>
        ) : (
          <button onClick={() => pick.current?.click()} className="flex flex-col items-center gap-3 text-white/80">
            <span className="size-20 rounded-full bg-white/10 flex items-center justify-center"><Film size={34} /></span>
            <span className="text-[15px]">Choose videos (up to {MAX_SECONDS}s, {MAX_MB} MB each) — pick up to {MAX_REELS} at once</span>
          </button>
        )}
        <input ref={pick} type="file" accept="video/*" multiple hidden onChange={(e) => { chooseMany(e.target.files); e.target.value = ""; }} />
      </div>
      <div className="px-4 pb-[calc(16px+env(safe-area-inset-bottom))] space-y-2">
        {extras.length > 0 && !busy && <p className="text-[13px] text-white/70">+ {extras.length} more video{extras.length > 1 ? "s" : ""} will be posted right after this one</p>}
        {failed.length > 0 && !busy && (
          <div className="max-h-44 overflow-y-auto rounded-xl bg-red-500/15 p-3 text-[12.5px] space-y-1">
            <p className="font-semibold text-red-300">These videos didn&apos;t go:</p>
            {failed.map((f, i) => (
              <p key={i} className="text-white/85 break-words">• {f.name} ({f.mb} MB) — {f.reason}</p>
            ))}
            <p className="text-white/60 pt-1">They&apos;re saved here. Tap {"\u201c"}Retry{"\u201d"} to send them again.</p>
          </div>
        )}
        {busy && progress && <p className="text-[13px] text-white/80">{progress}…</p>}
        {busy && (
          <div className="h-1.5 rounded-full bg-white/20 overflow-hidden"><div className="h-full bg-[#25D366] transition-all" style={{ width: `${pct}%` }} /></div>
        )}
        {busy && (
          <p className="text-[12.5px] text-white/70">{pct >= 100 ? "Sent - the server is processing the video, keep the app open…" : `Uploading ${pct}% - keep the app open`}</p>
        )}
        {file && !busy && (
          <>
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {FILTERS.map((f) => (
                <button key={f.id} onClick={() => setFilter(f.id)} className="shrink-0 flex flex-col items-center gap-1">
                  <span className={`block size-14 rounded-xl overflow-hidden border-2 ${filter === f.id ? "border-[#25D366]" : "border-transparent"}`}>
                    <video src={url} muted playsInline preload="metadata" style={{ filter: f.css }} className="size-full object-cover pointer-events-none" />
                  </span>
                  <span className={`text-[11px] ${filter === f.id ? "text-[#25D366]" : "text-white/70"}`}>{f.name}</span>
                </button>
              ))}
            </div>
            {duration > 1 && (
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <div className="flex justify-between text-[12px] text-white/70 mb-1">
                  <span>Trim</span>
                  <span className="tabular-nums">{range[0].toFixed(1)}s – {effEnd.toFixed(1)}s ({effLen.toFixed(1)}s)</span>
                </div>
                <input type="range" min={0} max={duration} step={0.1} value={range[0]} onChange={(e) => setRange(([, b]) => [Math.min(+e.target.value, (b || duration) - 0.5), b])} className="w-full accent-[#25D366]" aria-label="Start" />
                <input type="range" min={0} max={duration} step={0.1} value={effEnd} onChange={(e) => setRange(([a]) => [a, Math.max(+e.target.value, a + 0.5)])} className="w-full accent-[#25D366]" aria-label="End" />
              </div>
            )}
            <div className="flex items-center gap-2">
              <button onClick={() => setShowMusic(true)} className="flex-1 flex items-center gap-2 rounded-full bg-white/10 px-4 py-2.5 text-[14px]">
                <Music size={17} className={song ? "text-[#25D366]" : ""} /> <span className="truncate">{song ? song.name : "Add music"}</span>
              </button>
              {song && <button onClick={() => setSong(null)} className="size-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Remove music"><X size={16} /></button>}
            </div>
          </>
        )}
        <input
          value={caption}
          onChange={(e) => setCaption(e.target.value.slice(0, 300))}
          disabled={busy}
          placeholder="Write a caption…"
          className="w-full rounded-full bg-white/10 px-4 py-3 text-[15px] outline-none placeholder:text-white/50"
        />
        <button type="button" onClick={() => setShowAudience(true)} disabled={busy} className="w-full flex items-center gap-3 rounded-full bg-white/10 px-4 py-3 text-left text-[15px] disabled:opacity-60 active:bg-white/15">
          <Eye size={18} className="shrink-0" />
          <span className="flex-1">Who can see this</span>
          <span className="text-[13.5px] text-white/60">{audienceLabel(audience || { mode: "all", users: [] })}</span>
          <ChevronRight size={17} className="text-white/50" />
        </button>
        {file && !busy && <button onClick={() => pick.current?.click()} className="text-sm text-white/70 underline">Choose another video</button>}
      </div>
      <input
        ref={songInput}
        type="file"
        accept="audio/*"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          if (file.size > 4 * 1024 * 1024) return toast.error("Pick a song under 4 MB");
          setSong({ data: await readFileAsBase64(file), name: file.name.replace(/\.[^.]+$/, ""), size: file.size, mime: file.type });
          setShowMusic(false);
        }}
      />
      {showMusic && (
        <StatusMusicSheet
          onClose={() => setShowMusic(false)}
          onPick={(sg) => {
            setSong(sg);
            setShowMusic(false);
          }}
          onFiles={() => songInput.current?.click()}
        />
      )}
      {showAudience && <StatusAudienceSheet noun="reel" value={audience || { mode: "all", users: [] }} onClose={() => setShowAudience(false)} onSave={(a) => { setAudience(a); setShowAudience(false); }} />}
    </div>
  );
};

// Edit your own reel after posting: caption and who can see it
const EditReel = ({ reel, onClose, onSaved }) => {
  const [caption, setCaption] = useState(reel.caption || "");
  const [audience, setAudience] = useState(reel.audience || { mode: "all", users: [] });
  const [audChanged, setAudChanged] = useState(false);
  const [showAudience, setShowAudience] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (reel.audience) return undefined;
    let live = true; // an older cached copy of the reel: ask the server what it is set to now
    axiosInstance.get(`/reels/${reel._id}`).then((r) => live && r.data?.audience && setAudience((cur) => (cur.mode === "all" && !cur.users.length ? r.data.audience : cur))).catch(() => {});
    return () => { live = false; };
  }, [reel._id, reel.audience]);
  const save = async () => {
    setBusy(true);
    try {
      const { data } = await axiosInstance.put(`/reels/${reel._id}`, { caption, ...(audChanged ? { audience } : {}) });
      onSaved(data);
    } catch (e) {
      toast.error(e.response?.data?.error || "Couldn't save");
      setBusy(false);
    }
  };
  return (
    <div className="absolute inset-0 z-[70] bg-black/60 flex items-end" onClick={busy ? undefined : onClose}>
      <div className="w-full bg-neutral-900 rounded-t-3xl text-white wa-pop-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <h3 className="text-[18px] font-semibold">Edit reel</h3>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="size-9 flex items-center justify-center"><X size={22} /></button>
        </div>
        <div className="px-5 pb-3">
          <label className="text-[12.5px] text-white/60">Caption</label>
          <textarea value={caption} onChange={(e) => setCaption(e.target.value.slice(0, 300))} rows={3} placeholder="Write a caption…" className="mt-1 w-full rounded-2xl bg-white/10 px-4 py-3 text-[15px] outline-none resize-none placeholder:text-white/50" />
          <button onClick={() => setShowAudience(true)} className="mt-3 w-full h-12 rounded-2xl bg-white/10 flex items-center gap-3 px-4 text-left active:bg-white/15">
            <Eye size={19} />
            <span className="flex-1 text-[15px]">Who can see this</span>
            <span className="text-[13.5px] text-white/60">{audienceLabel(audience)}</span>
            <ChevronRight size={18} className="text-white/50" />
          </button>
        </div>
        <div className="px-5 pt-2 pb-[calc(16px+env(safe-area-inset-bottom))]">
          <button onClick={save} disabled={busy} className="w-full h-12 rounded-full bg-[#21C063] text-black font-semibold text-[16px] disabled:opacity-60 active:scale-[.98] flex items-center justify-center gap-2">{busy ? <><Loader2 size={18} className="animate-spin" /> Saving…</> : "Save"}</button>
        </div>
      </div>
      {showAudience && (
        <div className="fixed inset-0 z-[95]" onClick={(e) => e.stopPropagation()}>
          <StatusAudienceSheet noun="reel" value={audience} onClose={() => setShowAudience(false)} onSave={(a) => { setAudience(a); setAudChanged(true); setShowAudience(false); }} />
        </div>
      )}
    </div>
  );
};

const REPORT_REASONS = [["spam", "Spam"], ["abuse", "Bullying or abuse"], ["inappropriate", "Inappropriate content"], ["scam", "Scam or fraud"], ["other", "Something else"]];

const Stat = ({ icon: Icon, label, value }) => (
  <div className="rounded-2xl bg-white/10 px-3 py-3 flex flex-col items-center gap-1">
    <Icon size={20} className="text-white/80" />
    <span className="text-[20px] font-bold tabular-nums">{count(value)}</span>
    <span className="text-[12px] text-white/60">{label}</span>
  </div>
);

const Insights = ({ reel, onClose }) => {
  const [d, setD] = useState(null);
  useEffect(() => {
    axiosInstance.get(`/reels/${reel._id}/insights`).then((r) => setD(r.data)).catch(() => { toast.error("Couldn't load insights"); onClose(); });
  }, [reel._id, onClose]);
  const People = ({ title, list }) =>
    list?.length ? (
      <div className="mt-4">
        <p className="text-[13px] text-white/60 mb-2">{title}</p>
        <div className="flex flex-wrap gap-2">
          {list.map((u) => (
            <span key={u._id} className="flex items-center gap-1.5 rounded-full bg-white/10 pl-1 pr-3 py-1 text-[13px]">
              <img src={optimizeImage(u.profilePic || "/avatar.png", 64)} alt="" className="size-6 rounded-full object-cover" /> {u.fullName}
            </span>
          ))}
        </div>
      </div>
    ) : null;
  return (
    <div className="absolute inset-0 z-50 bg-black/60 flex items-end" onClick={onClose}>
      <div className="w-full max-h-[80%] overflow-y-auto bg-neutral-900 rounded-t-3xl p-5 pb-8 text-white wa-pop-in" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25" />
        <h3 className="text-[17px] font-semibold mb-3">Reel insights</h3>
        {!d ? (
          <div className="py-10 flex justify-center"><Loader2 className="animate-spin" /></div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Stat icon={Eye} label="Views" value={d.views} />
              <Stat icon={Heart} label="Likes" value={d.likes} />
              <Stat icon={MessageCircle} label="Comments" value={d.comments} />
              <Stat icon={Bookmark} label="Saves" value={d.saves} />
              <Stat icon={Repeat2} label="Reposts" value={d.reposts} />
              <Stat icon={BarChart3} label="Engagement" value={`${d.engagement}%`} />
            </div>
            <People title="Recently liked by" list={d.likedBy} />
            <People title="Reposted by" list={d.repostedBy} />
          </>
        )}
      </div>
    </div>
  );
};

const SearchReels = ({ onClose, onOpen, onTag }) => {
  const [q, setQ] = useState("");
  const [results, setResults] = useState(null);
  const [tags, setTags] = useState([]);
  const seq = useRef(0);
  useEffect(() => {
    axiosInstance.get("/reels/trending").then((r) => setTags(r.data.tags || [])).catch(() => {});
  }, []);
  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) return setResults(null);
    const my = ++seq.current;
    const h = setTimeout(() => {
      axiosInstance.get("/reels/search", { params: { q: t } }).then((r) => my === seq.current && setResults(r.data.reels || [])).catch(() => my === seq.current && setResults([]));
    }, 300);
    return () => clearTimeout(h);
  }, [q]);
  return (
    <div className="absolute inset-0 z-[70] bg-black text-white flex flex-col">
      <div className="flex items-center gap-2 px-3 pt-[calc(10px+env(safe-area-inset-top))] pb-2">
        <button onClick={onClose} className="size-10 flex items-center justify-center" aria-label="Back"><ChevronLeft size={26} /></button>
        <div className="flex-1 flex items-center gap-2 bg-white/10 rounded-full px-3 py-2.5">
          <Search size={17} className="text-white/60" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reels, #tags, people" className="bg-transparent outline-none flex-1 text-[15px] placeholder:text-white/50" />
          {q && <button onClick={() => setQ("")}><X size={16} className="text-white/60" /></button>}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-6">
        {results === null ? (
          <>
            <p className="text-[13px] text-white/60 mt-3 mb-2">Trending</p>
            {tags.length ? (
              <div className="flex flex-wrap gap-2">
                {tags.map((t) => (
                  <button key={t.tag} onClick={() => onTag(t.tag)} className="rounded-full bg-white/10 px-3.5 py-2 text-[14px] font-medium">#{t.tag} <span className="text-white/50 text-[12px]">{t.count}</span></button>
                ))}
              </div>
            ) : (
              <p className="text-white/50 text-[14px]">No trending tags yet — add #hashtags to your captions.</p>
            )}
          </>
        ) : !results.length ? (
          <p className="text-center text-white/50 mt-16">No reels found</p>
        ) : (
          <div className="grid grid-cols-3 gap-1 mt-2">
            {results.map((r) => (
              <button key={r._id} onClick={() => onOpen(r, q.trim())} className="relative aspect-[9/16] bg-neutral-800 overflow-hidden rounded-md">
                {r.poster && <img src={r.poster} alt="" className="absolute inset-0 w-full h-full object-cover" loading="lazy" />}
                <span className="absolute left-1.5 bottom-1.5 flex items-center gap-1 text-[11px] font-semibold drop-shadow"><Play size={11} fill="currentColor" /> {count(r.views)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const ReportsReview = ({ onClose, onRemoved }) => {
  const [list, setList] = useState(null);
  useEffect(() => {
    axiosInstance.get("/reels/admin/reports").then((r) => setList(r.data.reels || [])).catch(() => { toast.error("Couldn't load reports"); onClose(); });
  }, [onClose]);
  const act = async (r, kind) => {
    try {
      if (kind === "remove") {
        if (!window.confirm("Remove this reel for everyone?")) return;
        await axiosInstance.delete(`/reels/admin/${r._id}`);
        onRemoved(r._id);
      } else {
        await axiosInstance.put(`/reels/admin/${r._id}/dismiss`);
      }
      setList((l) => l.filter((x) => x._id !== r._id));
    } catch {
      toast.error("Couldn't do that");
    }
  };
  return (
    <div className="absolute inset-0 z-[70] bg-black text-white flex flex-col">
      <div className="flex items-center gap-2 px-3 pt-[calc(10px+env(safe-area-inset-top))] pb-2">
        <button onClick={onClose} className="size-10 flex items-center justify-center" aria-label="Back"><ChevronLeft size={26} /></button>
        <h3 className="text-[18px] font-semibold">Reported reels</h3>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-6 space-y-3">
        {list === null ? (
          <div className="py-16 flex justify-center"><Loader2 className="animate-spin" /></div>
        ) : !list.length ? (
          <p className="text-center text-white/50 mt-20">No reports. All clear.</p>
        ) : (
          list.map((r) => (
            <div key={r._id} className="flex gap-3 rounded-2xl bg-white/10 p-3">
              <div className="w-20 aspect-[9/16] rounded-lg overflow-hidden bg-neutral-800 shrink-0">{r.poster && <img src={r.poster} alt="" className="w-full h-full object-cover" />}</div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold truncate">{r.user?.fullName || "Unknown"}</p>
                <p className="text-[13px] text-white/70 line-clamp-2 break-words">{r.caption || "No caption"}</p>
                <p className="text-[12.5px] text-red-300 mt-1">{r.reports} report{r.reports > 1 ? "s" : ""}: {Object.entries(r.reasons).map(([k, n]) => `${k} ×${n}`).join(", ")}</p>
                <div className="flex gap-2 mt-2">
                  <button onClick={() => act(r, "remove")} className="px-3.5 py-1.5 rounded-full bg-red-500 text-white text-[13px] font-semibold">Remove</button>
                  <button onClick={() => act(r, "dismiss")} className="px-3.5 py-1.5 rounded-full bg-white/15 text-[13px] font-semibold">Keep</button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

// "When a reel ends": slide on to the next reel by itself, or play the same reel again. The choice is kept on this phone
// (the same setting as the small repeat button on a reel) and every reel follows it.
const readRepeatChoice = () => { try { return localStorage.getItem("reelRepeat") === "1"; } catch { return false; } };
const EndChoiceSheet = ({ onClose }) => {
  useBackToClose(true, onClose);
  const [repeat, setRepeat] = useState(readRepeatChoice);
  const choose = (want) => {
    try { localStorage.setItem("reelRepeat", want ? "1" : "0"); } catch { /* ignore */ }
    window.dispatchEvent(new Event("reelrepeat")); // the repeat button on the reel follows it
    setRepeat(want);
    toast(want ? "Each reel will play again and again" : "Reels will scroll to the next one by themselves", { icon: want ? "🔁" : "⬇️" });
    onClose();
  };
  const rows = [
    [false, "Auto scroll to the next reel", "When a reel finishes, the next one slides in"],
    [true, "Play the same reel again", "A reel repeats until you swipe to another"],
  ];
  return (
    <div className="absolute inset-0 z-[60] bg-black/60 flex items-end" onClick={onClose}>
      <div className="w-full bg-neutral-900 rounded-t-3xl pb-5 text-white wa-pop-in" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mt-2 mb-2 h-1 w-10 rounded-full bg-white/25" />
        <p className="px-6 pb-2 text-[17px] font-semibold">When a reel ends</p>
        {rows.map(([want, title, sub]) => (
          <button key={title} onClick={() => choose(want)} className="w-full flex items-center gap-4 px-6 py-3.5 text-left active:bg-white/10">
            <span className={`size-5 rounded-full border-2 flex items-center justify-center shrink-0 ${repeat === want ? "border-[#21C063]" : "border-white/50"}`}>{repeat === want && <span className="size-2.5 rounded-full bg-[#21C063]" />}</span>
            <span className="flex-1"><span className="block text-[16px]">{title}</span><span className="block text-[12.5px] text-white/55">{sub}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
};

// Where you were inside Reels (tab / a tag, person or search list): kept while you visit other screens and come back
let reelsMemo = null;
const readReelsMemo = () => {
  if (reelsMemo) return reelsMemo;
  try { reelsMemo = JSON.parse(sessionStorage.getItem("reelsMemo") || "null"); } catch { /* ignore */ }
  return reelsMemo;
};

// The reel you were watching in the main feed, and when you left it. Coming back to Reels within REEL_RESUME_MS lands on
// that same reel; after a longer gap the feed starts from the first reel as usual.
const REEL_RESUME_MS = 3 * 60 * 60 * 1000;
const LAST_REEL_KEY = "reelsLastWatched";
let lastWatched = null;
const readLastWatched = () => {
  if (lastWatched) return lastWatched;
  try { lastWatched = JSON.parse(sessionStorage.getItem(LAST_REEL_KEY) || "null"); } catch { /* ignore */ }
  return lastWatched;
};
const writeLastWatched = (id) => {
  lastWatched = { id, at: Date.now() };
  try { sessionStorage.setItem(LAST_REEL_KEY, JSON.stringify(lastWatched)); } catch { /* ignore */ }
};
const REAL_REEL_ID = /^[a-f\d]{24}$/i;

// Swiping to the next reel used to redraw EVERY reel in the list. These only redraw when their own data changes.
const MemoReelItem = memo(ReelItem);
const MemoInstaReel = memo(InstaReel);

const ReelsPage = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const me = useAuthStore((s) => s.authUser);
  const swipeRoot = useRef(null);
  useTabSwipe(swipeRoot); // swipe left/right = next / previous tab
  // Photo posts live in the Post tab only. An old link or notification that asked for the feed goes there.
  useEffect(() => {
    if (params.get("feed")) navigate("/post", { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [tab, setTab] = useState(() => (params.get("r") ? "foryou" : readReelsMemo()?.tab || "foryou")); // foryou | friends | saved
  const [reels, setReels] = useState([]);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState(null);
  const [muted, setMutedState] = useState(() => { try { return localStorage.getItem("reelMuted") === "1"; } catch { return false; } });
  const [unread, setUnread] = useState(0); // new likes / comments on your reels and posts
  const socket = useAuthStore((s) => s.socket);
  useEffect(() => {
    let alive = true;
    axiosInstance.get("/activity/unread").then((r) => alive && setUnread(r.data.unread || 0)).catch(() => {});
    const bump = () => setUnread((n) => n + 1);
    socket?.on("activity", bump);
    return () => { alive = false; socket?.off("activity", bump); };
  }, [socket]);
  const [soundBlocked, setSoundBlocked] = useState(false); // the browser muted us until the first tap
  const setMuted = useCallback((v, auto) => {
    setMutedState(v);
    setSoundBlocked(!!auto && v);
    if (!auto) { try { localStorage.setItem("reelMuted", v ? "1" : "0"); } catch { /* ignore */ } }
  }, []);
  const [commentsFor, setCommentsFor] = useState(null);
  const [creating, setCreating] = useState(false);
  useBackToClose(creating, () => setCreating(false)); // Back closes the new-reel screen and stays on Reels
  // An unfinished upload (kept on this device) reopens by itself, so nothing picked is ever lost.
  useEffect(() => {
    draftGet(`reels:${useAuthStore.getState().authUser?._id || "me"}`).then((d) => d?.files?.length && setCreating(true));
  }, []);
  const [sendFor, setSendFor] = useState(null);
  const [menuFor, setMenuFor] = useState(null);
  useBackToClose(!!menuFor, () => setMenuFor(null)); // Back closes the reel menu and stays on Reels
  const [pickTab, setPickTab] = useState(false);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState(() => (params.get("r") ? null : readReelsMemo()?.view || null)); // { kind: tag | user | search, arg, label, startId } — a list outside the main tabs
  useEffect(() => {
    reelsMemo = { tab, view };
    try { sessionStorage.setItem("reelsMemo", JSON.stringify(reelsMemo)); } catch { /* ignore */ }
  }, [tab, view]);
  useBackToClose(!!view, () => setView(null)); // Back closes a tag / person / search list first
  const [searching, setSearching] = useState(false);
  const [insightsFor, setInsightsFor] = useState(null);
  const [isOwner, setIsOwner] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reportFor, setReportFor] = useState(null);
  const [endChoice, setEndChoice] = useState(false);
  const box = useRef(null);
  const loadingMore = useRef(false);
  const cursor = useRef({ next: null, ordered: false, px: 1 });
  // open the feed on this reel: from the search grid, a reel just posted, or the reel you were on a moment ago (see REEL_RESUME_MS)
  const startFrom = useRef(undefined);
  if (startFrom.current === undefined) {
    let resume = null;
    if (!params.get("from") && !params.get("r")) {
      const m = readReelsMemo();
      const w = readLastWatched();
      if ((m?.tab || "foryou") === "foryou" && !m?.view && w && REAL_REEL_ID.test(w.id) && Date.now() - w.at < REEL_RESUME_MS) resume = w.id;
    }
    startFrom.current = params.get("from") || resume;
  }
  const lastFrom = useRef(params.get("from") || null);
  const gen = useRef(0);

  const load = useCallback(async (reset) => {
    if (loadingMore.current && !reset) return;
    loadingMore.current = true;
    const my = ++gen.current;
    try {
      const params = { tab };
      if (!reset) {
        if (cursor.current.next) params[cursor.current.ordered ? "after" : "before"] = cursor.current.next;
        params.px = cursor.current.px;
      } else if (startFrom.current && tab === "foryou" && !view) {
        params.from = startFrom.current; // the server sends everything up to that reel, in order
      }
      let url = "/reels";
      let cfg = { params, timeout: 20000 };
      if (view?.kind === "tag") { url = `/reels/tag/${encodeURIComponent(view.arg)}`; cfg = { timeout: 20000 }; }
      else if (view?.kind === "user") { url = `/reels/by-user/${view.arg}`; cfg = { timeout: 20000 }; }
      else if (view?.kind === "search") { url = "/reels/search"; cfg = { params: { q: view.arg }, timeout: 20000 }; }
      else if (tab === "saved") { url = "/reels/saved"; cfg = { timeout: 20000 }; }
      const { data } = await axiosInstance.get(url, cfg);
      if (my !== gen.current) return;
      if (typeof data.owner === "boolean") setIsOwner(data.owner);
      if (data.next) { cursor.current.next = data.next; cursor.current.ordered = !!data.ordered; }
      if (data.px) cursor.current.px = data.px;
      setReels((cur) => {
        const base = reset ? cur.filter((r) => r._pinned) : cur;
        const seen = new Set(base.map((r) => r._id));
        return [...base, ...data.reels.filter((r) => !seen.has(r._id))];
      });
      setMore(!!data.more);
      setFailed(false);
      // the reel we were asked to open on is gone (deleted / hidden): stop waiting for it
      if (reset && startFrom.current && !(data.reels || []).some((r) => r._id === startFrom.current)) startFrom.current = null;
      if (reset && tab === "foryou" && !view) writeReelsCache(data.reels || []);
    } catch {
      // the server may be waking up / updating: say so, and let the person retry (never a spinner forever)
      if (my === gen.current) setFailed(true);
    } finally {
      loadingMore.current = false;
      setLoading(false);
    }
  }, [tab, view]);

  // (re)load whenever the tab changes; a shared reel link is shown first
  useEffect(() => {
    const f = params.get("from");
    if (f && f !== lastFrom.current) { lastFrom.current = f; startFrom.current = f; } // a new "open on this reel" link
    cursor.current = { next: null, ordered: false, px: 1 };
    const cached = tab === "foryou" && !view && !params.get("r") && !startFrom.current ? readReelsCache() : null;
    setLoading(!cached);
    setReels(cached || []);
    setActiveId(null);
    box.current?.scrollTo({ top: 0 });
    (async () => {
      const wanted = tab === "foryou" && !view ? params.get("r") : null;
      if (wanted) {
        try {
          const { data } = await axiosInstance.get(`/reels/${wanted}`);
          setReels([{ ...data, source: "reel", _pinned: true }]);
        } catch {
          toast.error("This reel isn't available");
        }
      }
      load(true);
    })();
  }, [tab, view, params, load]);

  // the reel filling the screen is the one that plays
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting && e.intersectionRatio > 0.7) setActiveId(e.target.getAttribute("data-reel"));
      },
      { root, threshold: [0.7] }
    );
    root.querySelectorAll("[data-reel]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [reels.length]);

  useEffect(() => {
    if (!activeId || !more || tab === "saved" || view) return;
    const i = reels.findIndex((r) => r._id === activeId);
    if (i >= reels.length - 6 && reels.length) load(false); // ask early so the next ones are ready before you reach them
  }, [activeId, reels, more, load, tab, view]);

  // opened from the search grid / just posted: land on that reel (the list is in posting order)
  useEffect(() => {
    const id = startFrom.current;
    if (!id || view || tab !== "foryou" || !reels.length) return;
    const el = box.current?.querySelector(`[data-reel="${id}"]`);
    if (el) {
      startFrom.current = null;
      el.scrollIntoView({ block: "start" });
      setActiveId(id);
    }
  }, [reels.length, view, tab]);

  // remember the reel on screen (main feed only), so coming back soon lands on it; leaving Reels starts the clock
  useEffect(() => {
    if (!activeId || view || tab !== "foryou" || startFrom.current || !REAL_REEL_ID.test(activeId)) return;
    writeLastWatched(activeId);
  }, [activeId, view, tab]);
  useEffect(() => () => { const w = readLastWatched(); if (w) writeLastWatched(w.id); }, []);

  // opening a reel from search / a profile list: jump straight to it
  useEffect(() => {
    if (!view?.startId || !reels.length) return;
    const el = box.current?.querySelector(`[data-reel="${view.startId}"]`);
    if (el) {
      el.scrollIntoView({ block: "start" });
      setActiveId(view.startId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reels.length, view?.startId]);

  // Called when a reel finishes: after a short pause on its last frame, slide to the next one.
  // Returns false on the last reel so it can replay.
  const nextTimer = useRef(null);
  const goNext = useCallback((id) => {
    const root = box.current;
    const cur = root?.querySelector(`[data-reel="${id}"]`);
    const next = cur?.nextElementSibling;
    if (!next || !next.hasAttribute("data-reel")) return false;
    clearTimeout(nextTimer.current);
    nextTimer.current = setTimeout(() => {
      nextTimer.current = null;
      glideTo(root, next);
    }, REEL_GAP_MS);
    return true;
  }, []);
  // swiped to another reel during the pause (or left the page): the planned slide is dropped
  useEffect(() => {
    clearTimeout(nextTimer.current);
    nextTimer.current = null;
  }, [activeId]);
  useEffect(() => () => clearTimeout(nextTimer.current), []);

  const activeIdx = Math.max(0, reels.findIndex((r) => r._id === (activeId || reels[0]?._id)));
  // Start fetching the reels just beyond the preloaded ones, so a quick scroller never waits.
  useEffect(() => {
    for (let k = 3; k <= 5; k += 1) {
      const r = reels[activeIdx + k];
      if (r && !r.igCode && r.videoUrl) warmVideo(r.videoUrl);
    }
  }, [activeIdx, reels]);

  const patch = (id, fn) => setReels((l) => l.map((r) => (r._id === id ? { ...r, ...fn(r) } : r)));

  // A Discover clip becomes a real reel the first time you interact with it (like / comment / save / send / repost).
  const materialize = async (reel) => {
    if (reel.source !== "discover") return reel;
    try {
      const { data } = await axiosInstance.post("/reels/import", { clip: reel });
      const real = { ...data, source: "reel", following: false, _key: reel._key || reel._id };
      setReels((l) => l.map((r) => (r._id === reel._id ? real : r)));
      setActiveId((cur) => (cur === reel._id ? real._id : cur));
      return real;
    } catch {
      toast.error("Couldn't open that clip");
      return null;
    }
  };

  const like = async (item, liked) => {
    if (item.source === "discover") patch(item._id, (r) => ({ liked, likeCount: Math.max(0, r.likeCount + (liked ? 1 : -1)) }));
    const reel = await materialize(item);
    if (!reel) {
      if (item.source === "discover") patch(item._id, (r) => ({ liked: !liked, likeCount: Math.max(0, r.likeCount + (liked ? -1 : 1)) }));
      return;
    }
    if (item.source === "discover") patch(reel._id, () => ({ liked, likeCount: Math.max(0, (reel.likeCount || 0) + (liked ? 1 : 0)) }));
    else patch(reel._id, (r) => ({ liked, likeCount: Math.max(0, r.likeCount + (liked ? 1 : -1)) }));
    try {
      await axiosInstance.put(reel.source === "status" ? `/status/${reel._id}/like` : `/reels/${reel._id}/like`, { liked });
    } catch (err) {
      patch(reel._id, (r) => ({ liked: !liked, likeCount: Math.max(0, r.likeCount + (liked ? -1 : 1)) }));
      if (err.response?.data?.error) toast.error(err.response.data.error);
    }
  };

  const follow = async (reel) => {
    const want = !reel.following;
    const uid = reel.user?._id;
    setReels((l) => l.map((r) => (String(r.user?._id) === String(uid) ? { ...r, following: want } : r)));
    try {
      await axiosInstance.put(`/reels/follow/${uid}`, { follow: want });
      if (want) toast.success(`Following ${reel.user?.fullName}`);
    } catch {
      setReels((l) => l.map((r) => (String(r.user?._id) === String(uid) ? { ...r, following: !want } : r)));
    }
  };

  const save = async (item) => {
    const reel = await materialize(item);
    if (!reel) return;
    const want = !reel.saved;
    const key = reel.source === "status" ? `status:${reel._id}` : `reel:${reel._id}`;
    patch(reel._id, (r) => ({ saved: want, saves: Math.max(0, (r.saves || 0) + (want ? 1 : -1)) }));
    try {
      await axiosInstance.put("/reels/save", { key, saved: want });
      toast(want ? "Saved" : "Removed from saved", { icon: want ? "🔖" : "✖️" });
      if (!want && tab === "saved") setReels((l) => l.filter((r) => r._id !== reel._id));
    } catch (err) {
      patch(reel._id, (r) => ({ saved: !want, saves: Math.max(0, (r.saves || 0) + (want ? -1 : 1)) }));
      toast.error(err.response?.data?.error || "Couldn't save");
    }
  };

  // a video status needs a public copy (only when it is for everyone) before it can be sent or reposted
  const asReel = async (item) => {
    let reel = await materialize(item);
    if (!reel) return null;
    if (reel.source === "status") {
      const oldId = reel._id;
      try {
        const { data } = await axiosInstance.post(`/reels/import-status/${oldId}`);
        reel = { ...data, source: "reel", following: reel.following, _key: reel._key || oldId };
        setReels((l) => l.map((r) => (r._id === oldId ? reel : r)));
        setActiveId((cur) => (cur === oldId ? reel._id : cur));
      } catch (err) {
        toast.error(err.response?.data?.error || "Couldn't share that update");
        return null;
      }
    }
    return reel;
  };

  const shareReel = async (item) => {
    const reel = await asReel(item);
    if (reel) setSendFor(reel);
  };

  const repost = async (item) => {
    const reel = await asReel(item);
    if (!reel) return;
    if (reel.mine) return toast("That's your own reel", { icon: "🎬" });
    const want = !reel.reposted;
    patch(reel._id, (r) => ({ reposted: want, reposts: Math.max(0, (r.reposts || 0) + (want ? 1 : -1)) }));
    try {
      await axiosInstance.put(`/reels/${reel._id}/repost`, { reposted: want });
      toast(want ? "Reposted — people who can see you will get it" : "Repost removed", { icon: "🔁" });
    } catch (err) {
      patch(reel._id, (r) => ({ reposted: !want, reposts: Math.max(0, (r.reposts || 0) + (want ? -1 : 1)) }));
      toast.error(err.response?.data?.error || "Couldn't repost");
    }
  };

  const hide = async (reel, reason = "") => {
    setReels((l) => l.filter((r) => r._id !== reel._id));
    try {
      await axiosInstance.put(`/reels/${reel._id}/hide`, { reason });
      toast(reason ? "Thanks — we won't show it to you again" : "Okay, you'll see fewer like this", { icon: reason ? "🚩" : "🙈" });
    } catch {
      toast.error("Couldn't do that");
    }
  };

  // Pin: pinned reels open first, in the order they were pinned (they move to the top the next time Reels opens)
  const pin = async (reel) => {
    const want = !reel.pinned;
    patch(reel._id, () => ({ pinned: want }));
    try {
      await axiosInstance.put("/reels/pin", { reelId: reel._id, pinned: want });
      toast(want ? "Pinned - it opens first next time" : "Unpinned", { icon: "📌" });
    } catch (err) {
      patch(reel._id, () => ({ pinned: !want }));
      toast.error(err.response?.data?.error || "Couldn't pin");
    }
  };

  // a newly posted reel belongs at the end (posting order): reload the list and land on it
  const showPosted = (r) => {
    startFrom.current = r._id;
    if (view) return setView(null); // the view/tab effect reloads
    if (tab !== "foryou") return setTab("foryou");
    cursor.current = { next: null, ordered: false, px: 1 };
    load(true);
  };

  const [editFor, setEditFor] = useState(null);

  const remove = async (reel) => {
    if (!window.confirm("Delete this reel?")) return;
    try {
      await axiosInstance.delete(`/reels/${reel._id}`);
      setReels((l) => l.filter((r) => r._id !== reel._id));
    } catch {
      toast.error("Couldn't delete");
    }
  };

  const copyLink = async (reel) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/reels?r=${reel._id}`);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy");
    }
  };

  const tabBtn = (id, label) => (
    <button onClick={() => setTab(id)} className={`text-[17px] font-bold drop-shadow ${tab === id ? "text-white" : "text-white/55"}`}>
      {label}
    </button>
  );

  // Handlers handed to the reels never change identity (so a reel is not redrawn for nothing) yet always run the latest code.
  const latest = useRef({});
  latest.current = { like, follow, save, shareReel, repost, goNext, materialize, setMuted };
  const cb = useMemo(() => ({
    setMuted: (...a) => latest.current.setMuted(...a),
    onLike: (...a) => latest.current.like(...a),
    onComments: async (x) => { const real = await latest.current.materialize(x); if (real) setCommentsFor(real); },
    onShare: (...a) => latest.current.shareReel(...a),
    onSave: (...a) => latest.current.save(...a),
    onFollow: (...a) => latest.current.follow(...a),
    onRepost: (...a) => latest.current.repost(...a),
    onNext: (...a) => latest.current.goNext(...a),
    onTag: (t) => setView({ kind: "tag", arg: t, label: `#${t}` }),
    onUser: (u) => setView({ kind: "user", arg: u._id, label: u.fullName }),
  }), []);

  return (
    <div ref={swipeRoot} className="fixed inset-0 z-[60] bg-black">
      <style>{"@keyframes reelHeart{0%{transform:scale(.3);opacity:0}25%{transform:scale(1.15);opacity:1}100%{transform:scale(1);opacity:0}}"}</style>
      <div className="absolute top-0 inset-x-0 z-20 flex items-center justify-between gap-2 px-3.5 pt-[calc(14px+env(safe-area-inset-top))] pointer-events-none">
        {view ? (
          <button onClick={() => setView(null)} className="pointer-events-auto text-white drop-shadow" aria-label="Back"><ChevronLeft size={34} strokeWidth={1.8} /></button>
        ) : (
          <button onClick={() => setCreating(true)} className="pointer-events-auto text-white drop-shadow" aria-label="New reel">
            <Plus size={30} strokeWidth={1.8} />
          </button>
        )}
        {view ? (
          <h2 className="pointer-events-auto text-white text-[19px] font-bold drop-shadow truncate max-w-[60vw]">{view.label}</h2>
        ) : (
        <div className="pointer-events-auto flex items-center gap-3 relative min-w-0">
          <div className="flex items-center gap-1">
            {tabBtn(tab === "saved" ? "saved" : "foryou", tab === "saved" ? "Saved" : "Reels")}
            <button onClick={() => setPickTab((v) => !v)} className="text-white drop-shadow" aria-label="Choose feed"><ChevronDown size={20} /></button>
          </div>
          {tabBtn("friends", "Friends")}
          {pickTab && (
            <div className="absolute top-9 left-0 w-40 rounded-xl bg-neutral-900/95 shadow-2xl py-1 text-white text-[15px]">
              {[["foryou", "For you"], ["saved", "Saved"]].map(([id, label]) => (
                <button key={id} onClick={() => { setTab(id); setPickTab(false); }} className="w-full flex items-center justify-between px-4 py-2.5 active:bg-white/10">
                  {label} {tab === id && <Check size={16} className="text-[#25D366]" />}
                </button>
              ))}
            </div>
          )}
        </div>
        )}
        {view ? (
          <span className="w-14" aria-hidden />
        ) : (
          <div className="pointer-events-auto flex items-center gap-3.5 shrink-0">
            <button onClick={() => { setUnread(0); navigate("/activity"); }} className="relative text-white drop-shadow" aria-label="Activity">
              <Heart size={25} strokeWidth={1.8} />
              {unread > 0 && <span className="absolute -top-1.5 -right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-[#ff3b5c] text-[11px] font-bold flex items-center justify-center">{unread > 9 ? "9+" : unread}</span>}
            </button>
            <button onClick={() => navigate("/explore")} className="text-white drop-shadow" aria-label="Search"><Search size={25} strokeWidth={1.8} /></button>
          </div>
        )}
      </div>

      <div className="absolute inset-x-0 top-0 bottom-[calc(72px+env(safe-area-inset-bottom))]">
        {loading && !reels.length ? (
          <div className="h-full flex items-center justify-center text-white"><Loader2 className="size-8 animate-spin text-[#25D366]" /></div>
        ) : !reels.length && failed ? (
          <div className="h-full flex flex-col items-center justify-center gap-4 text-white px-8 text-center">
            <p className="text-lg font-semibold">Couldn&apos;t load reels</p>
            <p className="text-white/60 text-[14px]">The server may be starting up. Check your internet and try again.</p>
            <button onClick={() => { setLoading(true); setFailed(false); load(true); }} className="px-6 py-3 rounded-full bg-[#25D366] text-black font-semibold">Try again</button>
          </div>
        ) : !reels.length ? (
          <div className="h-full flex flex-col items-center justify-center gap-4 text-white px-8 text-center">
            <span className="size-20 rounded-full bg-white/10 flex items-center justify-center"><Film size={34} /></span>
            <p className="text-lg font-semibold">{tab === "friends" ? "No reels from people you follow" : tab === "saved" ? "Nothing saved yet" : "No reels yet"}</p>
            <p className="text-white/60 text-[14px]">
              {tab === "friends" ? "Tap Follow on a reel and their new reels show up here." : tab === "saved" ? "Tap the bookmark on a reel to keep it here." : "Reels from people you can see appear here. Post the first one!"}
            </p>
            {tab === "foryou" && <button onClick={() => setCreating(true)} className="px-6 py-3 rounded-full bg-[#25D366] text-black font-semibold">Create reel</button>}
          </div>
        ) : (
          <div ref={box} className="h-full w-full overflow-y-scroll snap-y snap-mandatory no-scrollbar overscroll-contain">
            {reels.map((r, idx) => (
              r.source === "instagram" ? (
                <MemoInstaReel key={r._key || r._id} reel={r} active={!creating && r._id === (activeId || reels[0]._id)} near={idx === activeIdx + 1} mount={Math.abs(idx - activeIdx) <= 1} />
              ) : (
              <MemoReelItem key={r._key || r._id} reel={r} active={!creating && r._id === (activeId || reels[0]._id)} muted={muted} soundBlocked={soundBlocked} setMuted={cb.setMuted} onLike={cb.onLike} onComments={cb.onComments} onShare={cb.onShare} onSave={cb.onSave} onFollow={cb.onFollow} onMenu={setMenuFor} onRepost={cb.onRepost} onNext={cb.onNext} near={idx >= activeIdx - 1 && idx !== activeIdx && idx <= activeIdx + 2} mount={idx >= activeIdx - 1 && idx <= activeIdx + 2} far={Math.abs(idx - activeIdx) > 4} bg={Math.abs(idx - activeIdx) <= 2} onTag={cb.onTag} onUser={cb.onUser} />
              )
            ))}
          </div>
        )}

        {commentsFor && (
          <StatusComments
            targetId={commentsFor._id}
            onClose={() => setCommentsFor(null)}
            onTotal={(n) => setReels((l) => l.map((r) => (r._id === commentsFor._id ? { ...r, comments: n } : r)))}
          />
        )}
        {insightsFor && <Insights reel={insightsFor} onClose={() => setInsightsFor(null)} />}
        {reportFor && (
          <div className="absolute inset-0 z-50 bg-black/60 flex items-end" onClick={() => setReportFor(null)}>
            <div className="w-full bg-neutral-900 rounded-t-3xl pb-4 text-white wa-pop-in" onClick={(e) => e.stopPropagation()}>
              <p className="px-6 pt-5 pb-2 text-[16px] font-semibold">Why are you reporting this reel?</p>
              {REPORT_REASONS.map(([id, label]) => (
                <button key={id} onClick={() => { const r = reportFor; setReportFor(null); hide(r, id); }} className="w-full text-left px-6 py-3.5 text-[16px] active:bg-white/10">{label}</button>
              ))}
            </div>
          </div>
        )}
        {sendFor && <SendReelModal reel={sendFor} onClose={() => setSendFor(null)} />}
        {editFor && (
          <EditReel
            reel={editFor}
            onClose={() => setEditFor(null)}
            onSaved={(d) => { setReels((l) => l.map((x) => (x._id === editFor._id ? { ...x, ...d } : x))); setEditFor(null); toast.success("Saved"); }}
          />
        )}
        {menuFor && (
          <div className="absolute inset-0 z-50 bg-black/60 flex items-end" onClick={() => setMenuFor(null)}>
            <div className="w-full bg-neutral-900 rounded-t-3xl pb-4 text-white wa-pop-in" onClick={(e) => e.stopPropagation()}>
              <div className="mx-auto mt-2 mb-1 h-1 w-10 rounded-full bg-white/25" />
              {[
                { icon: muted ? VolumeX : Volume2, label: muted ? "Turn sound on" : "Mute sound", run: () => setMuted(!muted) },
                { icon: readRepeatChoice() ? Repeat1 : ChevronDown, label: `When a reel ends: ${readRepeatChoice() ? "play again" : "auto scroll"}`, run: () => setEndChoice(true) },
                { icon: Bookmark, label: menuFor.saved ? "Remove from saved" : "Save reel", run: () => save(menuFor) },
                { icon: Link2, label: "Copy link", run: async () => { const r = await asReel(menuFor); if (r) copyLink(r); } },
                ...(menuFor.source === "reel" && !menuFor.external ? [{ icon: Pin, label: menuFor.pinned ? "Unpin reel" : "Pin to top", run: () => pin(menuFor) }] : []),
                { icon: Bookmark, label: "Saved reels", run: () => setTab("saved") },
                ...(menuFor.mine && menuFor.source === "reel" ? [{ icon: Pencil, label: "Edit reel", run: () => setEditFor(menuFor) }, { icon: BarChart3, label: "Insights", run: () => setInsightsFor(menuFor) }] : []),
                ...(isOwner && !menuFor.mine && menuFor.source === "reel" ? [{ icon: Pencil, label: "Edit reel (owner)", run: () => setEditFor(menuFor) }] : []),
                ...(!menuFor.mine ? [{ icon: EyeOff, label: "Not interested", run: () => hide(menuFor) }, { icon: Flag, label: "Report", run: () => setReportFor(menuFor), danger: true }] : []),
                ...(menuFor.mine && menuFor.source === "reel" ? [{ icon: Trash2, label: "Delete reel", run: () => remove(menuFor), danger: true }] : []),
                ...(isOwner ? [{ icon: Flag, label: "Review reported reels", run: () => setReviewing(true) }] : []),
                ...(isOwner && !menuFor.mine && menuFor.source === "reel" ? [{ icon: Trash2, label: "Remove reel (owner)", run: async () => { if (!window.confirm("Remove this reel for everyone?")) return; try { await axiosInstance.delete(`/reels/admin/${menuFor._id}`); setReels((l) => l.filter((r) => r._id !== menuFor._id)); } catch { toast.error("Couldn't remove"); } }, danger: true }] : []),
              ].map((it) => (
                <button key={it.label} onClick={() => { setMenuFor(null); it.run(); }} className={`w-full flex items-center gap-4 px-6 py-3.5 text-[16px] active:bg-white/10 ${it.danger ? "text-red-400" : ""}`}>
                  <it.icon size={22} /> {it.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <MainNav bottomOnly />

      {endChoice && <EndChoiceSheet onClose={() => setEndChoice(false)} />}
      {reviewing && <ReportsReview onClose={() => setReviewing(false)} onRemoved={(id) => setReels((l) => l.filter((r) => r._id !== id))} />}
      {searching && (
        <SearchReels
          onClose={() => setSearching(false)}
          onTag={(t) => { setSearching(false); setView({ kind: "tag", arg: t, label: `#${t}` }); }}
          onOpen={(r, q) => { setSearching(false); setView({ kind: "search", arg: q, label: q, startId: r._id }); }}
        />
      )}
      {creating && (
        <NewReel
          onClose={() => setCreating(false)}
          onAdded={(r) => showPosted(r)}
          onPosted={(r) => { setCreating(false); showPosted(r); }}
        />
      )}
    </div>
  );
};

export default ReelsPage;
