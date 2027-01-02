import { useCallback, useEffect, useRef, useState } from "react";
import { Heart, MessageCircle, Send, Loader2, Trash2, Pencil, X, Bookmark, Eye, ChevronRight, ChevronLeft, Image as ImageIcon, Music, Volume2, VolumeX, RotateCw, RotateCcw, Crop } from "lucide-react";
import PhotoCropSheet from "./PhotoCropSheet";
import { rotateImage } from "../lib/photoEdit";
import StatusComments from "./StatusComments";
import PhotoViewer from "./PhotoViewer";
import StatusMusicSheet from "./StatusMusicSheet";
import { useLongPressReorder, moveItem } from "../lib/useLongPressReorder";
import SendReelModal from "./SendReelModal";
import StatusAudienceSheet, { audienceLabel } from "./StatusAudienceSheet";
import { readFileAsBase64 } from "../lib/fileUtils";
import toast from "react-hot-toast";
import { axiosInstance } from "../lib/axios";
import { useNavigate } from "react-router-dom";
import { useChatStore } from "../store/useChatStore";
import { optimizeImage } from "../lib/cdn";
import { POST_W, getFeedCache, setFeedCache, warmImages } from "../lib/feedCache";
import { useBackToClose } from "../lib/useBackToClose";

// One photo, or a swipeable set with a 1/3 counter, dots and (on laptops) arrows.
// One tap opens the photo full screen (zoom, swipe); a quick double tap likes it.
// Every photo of a post sits in ONE fixed frame whose shape comes from the first photo (kept between
// 4:5 and 1.91:1, like Instagram) - so swiping to a taller or wider photo never resizes or stretches the others.
const ratioCache = new Map(); // photo address -> frame shape, so a post doesn't jump when it scrolls back into view
const loadedImgs = new Set(); // photos already shown once: coming back to the tab, they are drawn at once instead of waiting (black) for lazy loading
// One frame for the whole post. A single photo gets exactly its own shape; with several photos the frame takes the middle
// shape among them, so tall and wide ones both waste as little space as possible (the rest is filled by the blurred photo, never cropped).
const postFrame = (shapes) => {
  const k = shapes.filter(Boolean).sort((a, b) => a - b);
  if (!k.length) return 0.8;
  const m = k.length >> 1;
  return k.length % 2 ? k[m] : (k[m - 1] + k[m]) / 2;
};
// Photos are drawn a little bigger than "fit" (up to 15%) so they fill the frame better. People are protected: where the
// phone can find faces (FaceDetector), the zoom centres on them and stops before any face reaches the edge; otherwise it is
// a gentle zoom towards the upper middle (where people usually are). Tapping a photo opens it whole, uncropped.
const imgInfo = new Map(); // photo address -> { r: width/height, faces: [{x, y, w, h}] as fractions of the picture }
const POST_PHOTO_ZOOM = false; // photos are no longer drawn bigger than the frame (the code stays here in case it is wanted again)
const zoomFor = (src, ar) => {
  if (!POST_PHOTO_ZOOM) return null;
  const info = imgInfo.get(src);
  if (!info) return null;
  const { r, faces } = info;
  const cover = r > ar ? r / ar : ar / r; // the zoom that would leave no empty bars at all
  const s0 = Math.min(1.15, Math.max(1.1, cover));
  if (!faces?.length) return { s: s0, ox: 0.5, oy: 0.4 };
  // where the picture sits inside the frame (fractions of the frame)
  const pw = r > ar ? 1 : r / ar;
  const ph = r > ar ? ar / r : 1;
  const px = (1 - pw) / 2;
  const py = (1 - ph) / 2;
  const rects = faces.map((f) => ({ x0: px + (f.x - 0.04) * pw, x1: px + (f.x + f.w + 0.04) * pw, y0: py + (f.y - 0.06) * ph, y1: py + (f.y + f.h + 0.06) * ph }));
  const u = rects.reduce((a, q) => ({ x0: Math.min(a.x0, q.x0), x1: Math.max(a.x1, q.x1), y0: Math.min(a.y0, q.y0), y1: Math.max(a.y1, q.y1) }), { x0: 1, x1: 0, y0: 1, y1: 0 });
  const ox = Math.min(0.85, Math.max(0.15, (u.x0 + u.x1) / 2));
  const oy = Math.min(0.85, Math.max(0.15, (u.y0 + u.y1) / 2));
  for (let z = s0; z > 1.005; z -= 0.01) {
    if (u.x0 >= ox - ox / z && u.x1 <= ox + (1 - ox) / z && u.y0 >= oy - oy / z && u.y1 <= oy + (1 - oy) / z) return { s: z, ox, oy };
  }
  return { s: 1, ox: 0.5, oy: 0.5 };
};
const frameShape = (w, h) => Math.min(1.91, Math.max(0.5625, w / h)); // 9:16 tall up to 1.91:1 wide
// The like heart: pops with a ring when you like (not when a liked post simply scrolls into view)
const LikeHeart = ({ liked }) => {
  const first = useRef(true);
  const [pop, setPop] = useState(false);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    if (!liked) return undefined;
    setPop(true);
    const t = setTimeout(() => setPop(false), 520);
    return () => clearTimeout(t);
  }, [liked]);
  return (
    <span className={`relative flex ${pop ? "like-pop" : ""}`}>
      <Heart size={26} className={liked ? "text-red-500" : ""} fill={liked ? "currentColor" : "none"} strokeWidth={1.8} />
      {pop && <span className="like-ring" />}
    </span>
  );
};

const PT_POS = { top: "12%", mid: "50%", bot: "88%" };
const PT_SIZES = [["S", 0.7], ["M", 1], ["L", 1.5]];
const PT_COLORS = ["#ffffff", "#111111", "#ffd43b", "#21C063", "#ff6b9d", "#4dabf7"];

// The line written on a photo, drawn over it (so it can be edited after posting)
const PhotoLine = ({ t }) =>
  t?.text ? (
    <div
      className="absolute inset-x-0 text-center font-bold leading-[1.25] whitespace-pre-wrap break-words pointer-events-none px-[6%]"
      style={{ top: PT_POS[t.pos] || PT_POS.bot, transform: "translateY(-50%)", color: t.color || "#fff", fontSize: `${5.5 * (t.size || 1)}cqw`, textShadow: "0 0 3px rgba(0,0,0,.75), 0 1px 4px rgba(0,0,0,.6)" }}
    >
      {t.text}
    </div>
  ) : null;

const PostImages = ({ images, texts = [], onOpen, onDouble }) => {
  const [i, setI] = useState(0);
  const [, setShapes] = useState(0); // bumped when a photo reports its shape
  // The frame takes the shape of the MOST VERTICAL photo of the post, so tall photos fit completely (everyone in them is
  // seen) and the wider ones sit inside it zoomed out. The shape of every photo is learned up front from its tiny
  // blurred copy (below), so the frame settles at once and stays the same while you swipe.
  const known = images.map((src) => ratioCache.get(src)).filter(Boolean);
  // The frame is the shape of the LEAST vertical (widest) photo of the post, so that photo fits exactly. Every taller
  // photo is shown whole at the same height, a little narrower, so the empty space is only ever at the SIDES - never
  // at the top or bottom. A very tall frame gets narrower instead of shorter (see the width below).
  const ar = known.length ? Math.max(...known) : 0.8;
  useEffect(() => {
    let live = true;
    images.forEach((src) => {
      if (ratioCache.has(src)) return;
      const im = new window.Image();
      im.onload = () => {
        if (!live || !im.naturalWidth || !im.naturalHeight) return;
        ratioCache.set(src, frameShape(im.naturalWidth, im.naturalHeight));
        if (!imgInfo.has(src)) imgInfo.set(src, { r: im.naturalWidth / im.naturalHeight, faces: [] });
        setShapes((n) => n + 1);
      };
      im.src = optimizeImage(src, 160);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images.join("|")]);
  const rail = useRef(null);
  const tap = useRef({ t: 0, timer: null });
  useEffect(() => () => clearTimeout(tap.current.timer), []);
  const onTap = (k) => {
    const now = Date.now();
    if (now - tap.current.t < 300) {
      clearTimeout(tap.current.timer);
      tap.current.t = 0;
      onDouble?.();
      return;
    }
    tap.current.t = now;
    clearTimeout(tap.current.timer);
    tap.current.timer = setTimeout(() => onOpen?.(k), 300);
  };
  const seen = (src) => (e) => {
    const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
    loadedImgs.add(e.currentTarget.currentSrc || e.currentTarget.src);
    if (!w || !h) return;
    if (!imgInfo.has(src)) {
      imgInfo.set(src, { r: w / h, faces: [] });
      setShapes((n) => n + 1);
      try {
        if ("FaceDetector" in window) {
          const el = e.currentTarget;
          new window.FaceDetector({ fastMode: true, maxDetectedFaces: 12 })
            .detect(el)
            .then((found) => {
              const faces = found.map((f) => ({ x: f.boundingBox.x / w, y: f.boundingBox.y / h, w: f.boundingBox.width / w, h: f.boundingBox.height / h }));
              if (faces.length) {
                imgInfo.set(src, { r: w / h, faces });
                setShapes((n) => n + 1);
              }
            })
            .catch(() => {});
        }
      } catch { /* no face finder on this phone: the gentle zoom is used */ }
    }
    const shape = frameShape(w, h);
    if (ratioCache.get(src) !== shape) {
      ratioCache.set(src, shape);
      setShapes((n) => n + 1);
    }
  };
  const go = (k) => {
    const el = rail.current;
    if (el) el.scrollTo({ left: k * el.clientWidth, behavior: "smooth" });
  };
  const many = images.length > 1;
  const frameEl = useRef(null);
  // A photo that matches the frame fills it exactly. Any other (e.g. a tall one) is shown whole, smaller, with the soft
  // blurred copy around it, so everyone in it stays visible and nothing is over-zoomed.
  const fitFor = (src) => {
    const fe = frameEl.current;
    const eff = fe && fe.clientHeight ? fe.clientWidth / fe.clientHeight : ar;
    const r = imgInfo.get(src)?.r;
    return r && 1 - Math.min(r, eff) / Math.max(r, eff) > 0.005 ? "object-contain" : "object-cover"; // the photo that sets the frame fills it exactly (a 1% rounding crop is invisible); every other photo is shown whole, smaller, never zoomed in
  };
  return (
    <div ref={frameEl} className="relative w-full bg-black/40 overflow-hidden" style={{ aspectRatio: ar, width: `min(100%, calc(83vh * ${ar}))`, marginInline: "auto", transition: "aspect-ratio .2s ease" }}>
      <div
        ref={rail}
        className="absolute inset-0 flex overflow-x-auto overflow-y-hidden snap-x snap-mandatory no-scrollbar overscroll-x-contain"
        style={{ scrollSnapStop: "always", WebkitOverflowScrolling: "touch", touchAction: "pan-x pan-y" }}
        onScroll={many ? (e) => { const n = Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth); setI((cur) => (cur === n ? cur : n)); } : undefined}
      >
        {images.map((src, k) => (
          <div key={k} className="relative w-full h-full shrink-0 snap-center snap-always overflow-hidden" style={{ containerType: "inline-size" }}>
            {Math.abs(k - i) <= 2 && <img loading={k === 0 || loadedImgs.has(optimizeImage(src, POST_W)) ? "eager" : "lazy"} decoding="async" src={optimizeImage(src, 160)} alt="" aria-hidden="true" draggable={false} className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl opacity-45 pointer-events-none" />}
            <img
              src={optimizeImage(src, POST_W)}
              alt=""
              loading={k === 0 || loadedImgs.has(optimizeImage(src, POST_W)) ? "eager" : "lazy"}
              decoding="async"
              draggable={false}
              onLoad={seen(src)}
              onClick={() => onTap(k)}
              className={`relative w-full h-full ${fitFor(src)}`}
              style={(() => { const z = zoomFor(src, ar); return z && z.s > 1.001 ? { transform: `scale(${z.s})`, transformOrigin: `${z.ox * 100}% ${z.oy * 100}%` } : undefined; })()}
            />
            <PhotoLine t={texts[k]} />
          </div>
        ))}
      </div>
      {many && (
        <>
          <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/60 text-[12px] text-white pointer-events-none">{i + 1}/{images.length}</span>
          {i > 0 && <button type="button" onClick={() => go(i - 1)} className="hidden md:flex absolute left-2 top-1/2 -translate-y-1/2 size-8 rounded-full bg-black/55 items-center justify-center text-white active:scale-90" aria-label="Previous photo"><ChevronRight size={18} className="rotate-180" /></button>}
          {i < images.length - 1 && <button type="button" onClick={() => go(i + 1)} className="hidden md:flex absolute right-2 top-1/2 -translate-y-1/2 size-8 rounded-full bg-black/55 items-center justify-center text-white active:scale-90" aria-label="Next photo"><ChevronRight size={18} /></button>}
          <div className="absolute bottom-2 inset-x-0 flex justify-center gap-1 pointer-events-none">
            {images.map((_, k) => <span key={k} className={`h-1.5 rounded-full transition-all duration-200 ${k === i ? "w-4 bg-white" : "w-1.5 bg-white/40"}`} />)}
          </div>
        </>
      )}
    </div>
  );
};

// Shrinks a picked photo to a normal post size (max 1440 px, JPEG) before it is uploaded
const shrinkPhoto = (file) =>
  new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      try {
        const k = Math.min(1, 1440 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL("image/jpeg", 0.82);
        c.width = c.height = 0;
        URL.revokeObjectURL(url);
        out.startsWith("data:image/jpeg") ? res(out) : rej(new Error("unreadable"));
      } catch (e) {
        rej(e);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("unreadable")); };
    img.src = url;
  });

// Edit a post: photos (add / remove), caption, lines, song (add later / change / remove) and who can see it
const fileToData = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => {
      let out = String(r.result);
      if (!out.startsWith("data:image/")) out = out.replace(/^data:[^;,]*/, `data:image/${(file.name?.split(".").pop() || "heic").toLowerCase()}`);
      res(out);
    };
    r.onerror = () => rej(new Error("unreadable"));
    r.readAsDataURL(file);
  });
const IMG_FILE = /\.(heic|heif|heics|jpe?g|jfif|png|webp|avif|gif|bmp|tiff?)$/i;

const EditPostSheet = ({ post, autoSong = false, onClose, onSaved }) => {
  useBackToClose(true, onClose); // phone Back closes this, instead of leaving the page behind it
  const [caption, setCaption] = useState(post.caption || "");
  const [lines, setLines] = useState(post.lines || "");
  const [song, setSong] = useState(post.song || null); // existing { url, name } or a new { data, name }
  const [songChanged, setSongChanged] = useState(false);
  const [audience, setAudience] = useState(post.audience || { mode: "all", users: [] });
  const [audChanged, setAudChanged] = useState(false);
  const [showMusic, setShowMusic] = useState(autoSong);
  const [showAud, setShowAud] = useState(false);
  const [busy, setBusy] = useState(false);
  const songInput = useRef(null);
  const startImgs = post.images?.length ? post.images : [post.image];
  // the post's photos: the ones already in it ({ src, idx }) and any added now ({ src, data })
  const [photos, setPhotos] = useState(() => startImgs.map((src, idx) => ({ src, idx })));
  const [photosChanged, setPhotosChanged] = useState(false);
  const photoInput = useRef(null);
  const imgs = photos.map((x) => x.src);
  const [ptexts, setPtexts] = useState(() => startImgs.map((_, k) => ({ text: "", color: "#ffffff", pos: "bot", size: 1, ...(post.photoText?.[k] || {}) })));
  const [ptChanged, setPtChanged] = useState(false);
  const [sel, setSel] = useState(null); // the photo whose position / rotate / crop buttons are open
  const [adding, setAdding] = useState(false);
  const [working, setWorking] = useState(false);
  const [cropping, setCropping] = useState(false);
  const removePhoto = (k) => {
    if (photos.length <= 1) return toast.error("A post needs at least one photo");
    setPhotos((l) => l.filter((_, j) => j !== k));
    setPtexts((l) => l.filter((_, j) => j !== k));
    setSel(null);
    setPhotosChanged(true);
  };
  // photos and their lines always move together
  const movePhoto = (k, to) => {
    if (to < 0 || to >= photos.length) return;
    const swap = (l) => { const c = [...l]; [c[k], c[to]] = [c[to], c[k]]; return c; };
    setPhotos(swap);
    setPtexts(swap);
    setSel(to);
    setPhotosChanged(true);
  };
  // hold a photo and drag it to another place: the photo and its line move together
  const photoStrip = useLongPressReorder((from, to) => {
    setPhotos((l) => moveItem(l, from, to));
    setPtexts((l) => moveItem(l, from, to));
    setSel(to);
    setPhotosChanged(true);
  });
  // an edited photo becomes a new upload in the same place; the old file is removed when you Save
  const replacePhoto = (k, r, rect, base) => {
    // a crop keeps the picture it was cut from (orig), so it can be cropped again from the whole photo or put back
    setPhotos((l) => l.map((x, j) => (j === k ? { src: r.src, data: r.src, ...(rect ? { orig: base ? { src: base.src } : x.orig || x, cropRect: rect } : {}) } : x)));
    setPhotosChanged(true);
  };
  const rotatePhoto = async (k, dir) => {
    if (working) return;
    setWorking(true);
    try {
      if (photos[k].raw) throw new Error("raw");
      replacePhoto(k, await rotateImage(photos[k].src, dir));
    } catch {
      toast.error("Couldn't rotate this photo here");
    } finally {
      setWorking(false);
    }
  };
  const addPhotos = async (files) => {
    // (files is already a plain array: the file box is cleared right after the pick, which also empties its live list)
    const room = 10 - photos.length;
    if (room <= 0) return toast.error("Up to 10 photos per post");
    const chosen = files.filter((f) => f.type.startsWith("image/") || IMG_FILE.test(f.name || ""));
    if (!chosen.length) return toast.error("Pick a photo");
    const picked = chosen.slice(0, room);
    if (chosen.length > picked.length) toast("Only " + room + " more photo" + (room === 1 ? "" : "s") + " fit");
    setAdding(true);
    const added = [];
    let failed = 0;
    for (const f of picked) {
      try {
        let data;
        let raw = false;
        try { data = await shrinkPhoto(f); } catch {
          if (f.size > 9 * 1024 * 1024) throw new Error("too big"); // this phone can't open it and the server takes ~9 MB per photo
          data = await fileToData(f); // the server converts it to JPEG
          raw = true;
        }
        added.push({ src: data, data, raw });
      } catch { failed++; }
    }
    setAdding(false);
    if (failed) toast.error(`Couldn't add ${failed} photo${failed === 1 ? "" : "s"}`);
    if (!added.length) return;
    setPhotos((l) => [...l, ...added]);
    setPtexts((l) => [...l, ...added.map(() => ({ text: "", color: "#ffffff", pos: "bot", size: 1 }))]);
    setSel(photos.length + added.length - 1);
    setPhotosChanged(true);
  };
  const setPt = (k, patch) => { setPtexts((l) => l.map((x, j) => (j === k ? { ...x, ...patch } : x))); setPtChanged(true); };

  const save = async () => {
    if (adding || working) return;
    setBusy(true);
    try {
      const body = { caption, lines, ...(ptChanged || photosChanged ? { photoText: ptexts } : {}) };
      if (photosChanged) {
        const keep = new Set(photos.filter((x) => x.idx !== undefined).map((x) => x.idx));
        body.removeImages = startImgs.map((_, i) => i).filter((i) => !keep.has(i));
        body.addImages = photos.filter((x) => x.data).map((x) => x.data);
        let n = 0;
        body.photoOrder = photos.map((x) => (x.idx !== undefined ? `e${x.idx}` : `n${n++}`)); // exact positions, new photos included
      }
      if (songChanged) {
        if (!song) body.removeSong = true;
        else if (song.data) body.song = { data: song.data, name: song.name };
      }
      if (audChanged) body.audience = audience;
      const { data } = await axiosInstance.put(`/posts/${post._id}`, body, { timeout: 90000 });
      onSaved(data);
    } catch (e) {
      toast.error(e.response?.data?.error || "Couldn't save");
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[90] flex items-end bg-black/60" onClick={busy ? undefined : onClose}>
      <div className="w-full max-h-[92vh] flex flex-col rounded-t-3xl bg-wa-pop text-wa-text" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-4 pb-2 shrink-0">
          <h3 className="text-[18px] font-semibold">Edit post</h3>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="size-9 flex items-center justify-center"><X size={22} /></button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pb-3">
          <label className="text-[12.5px] text-wa-muted">Caption</label>
          <textarea value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={500} rows={3} placeholder="Write a caption…" className="mt-1 w-full rounded-2xl bg-wa-field px-4 py-3 text-[15px] outline-none resize-none placeholder:text-wa-muted" />

          <label className="block mt-3 text-[12.5px] text-wa-muted">Song</label>
          {song ? (
            <div className="mt-1 flex items-center gap-2.5 rounded-2xl bg-wa-field pl-4 pr-1.5 h-12">
              <Music size={18} className="text-[#25D366] shrink-0" />
              <span className="flex-1 truncate text-[14.5px]">{song.name}</span>
              <button onClick={() => setShowMusic(true)} className="px-2.5 h-9 text-[13px] text-[#25D366] font-medium">Change</button>
              <button onClick={() => { setSong(null); setSongChanged(true); }} aria-label="Remove song" className="size-9 flex items-center justify-center text-wa-muted"><X size={18} /></button>
            </div>
          ) : (
            <button onClick={() => setShowMusic(true)} className="mt-1 w-full h-12 rounded-2xl bg-wa-field flex items-center gap-2.5 px-4 text-[15px] active:opacity-80"><Music size={18} className="text-[#25D366]" /> Add a song</button>
          )}

          <label className="block mt-3 text-[12.5px] text-wa-muted">Photos ({photos.length}/10) - tap one to move, rotate or crop it - or hold and drag it to a new place</label>
          <div ref={photoStrip} className="mt-1 flex gap-2 overflow-x-auto pb-1">
            {photos.map((x, k) => (
              <div key={(x.idx ?? "n") + "-" + k} data-sort-idx={k} className="relative shrink-0" onClick={() => setSel((c) => (c === k ? null : k))}>
                {x.raw ? <div className={`size-20 rounded-xl bg-[#2a3942] flex items-center justify-center text-wa-muted ${sel === k ? "ring-2 ring-[#21C063]" : ""}`}><ImageIcon size={24} /></div> : <img loading="lazy" decoding="async" src={x.data ? x.src : optimizeImage(x.src, 200)} alt="" className={`size-20 rounded-xl object-cover ${sel === k ? "ring-2 ring-[#21C063]" : ""}`} />}
                <span className="absolute bottom-1 left-1 min-w-5 h-5 px-1 rounded-full bg-black/70 text-white text-[11px] font-semibold flex items-center justify-center">{k + 1}</span>
                <button type="button" data-no-sort onClick={(e) => { e.stopPropagation(); removePhoto(k); }} aria-label="Remove photo" className="absolute -top-1.5 -right-1.5 size-6 rounded-full bg-black/80 text-white flex items-center justify-center"><X size={14} /></button>
              </div>
            ))}
            {photos.length < 10 && (
              <button type="button" disabled={adding} onClick={() => photoInput.current?.click()} aria-label="Add photos" className="size-20 shrink-0 rounded-xl bg-wa-field flex flex-col items-center justify-center gap-0.5 text-[#25D366] active:opacity-80 disabled:opacity-60">{adding ? <Loader2 size={22} className="animate-spin" /> : <ImageIcon size={22} />}<span className="text-[11px]">{adding ? "Adding…" : "Add"}</span></button>
            )}
          </div>
          {sel !== null && photos[sel] && (
            <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
              <button type="button" onClick={() => movePhoto(sel, sel - 1)} disabled={sel === 0} className="h-9 px-3 rounded-full bg-wa-field text-[13px] flex items-center gap-1 disabled:opacity-40 active:opacity-80"><ChevronLeft size={16} /> Earlier</button>
              <button type="button" onClick={() => movePhoto(sel, sel + 1)} disabled={sel === photos.length - 1} className="h-9 px-3 rounded-full bg-wa-field text-[13px] flex items-center gap-1 disabled:opacity-40 active:opacity-80">Later <ChevronRight size={16} /></button>
              <button type="button" onClick={() => rotatePhoto(sel, -1)} disabled={working} aria-label="Rotate left" className="size-9 rounded-full bg-wa-field flex items-center justify-center disabled:opacity-40 active:opacity-80">{working ? <Loader2 size={16} className="animate-spin" /> : <RotateCcw size={16} />}</button>
              <button type="button" onClick={() => rotatePhoto(sel, 1)} disabled={working} aria-label="Rotate right" className="size-9 rounded-full bg-wa-field flex items-center justify-center disabled:opacity-40 active:opacity-80"><RotateCw size={16} /></button>
              <button type="button" onClick={() => (photos[sel].raw ? toast.error("This photo can't be cropped on this phone") : setCropping(true))} disabled={working} className="h-9 px-3 rounded-full bg-wa-field text-[13px] flex items-center gap-1.5 disabled:opacity-40 active:opacity-80"><Crop size={15} /> Crop</button>
              {photos[sel].orig && <button type="button" onClick={() => { setPhotos((l) => l.map((x, j) => (j === sel ? { ...x.orig } : x))); setPhotosChanged(true); toast("Back to the original photo"); }} disabled={working} className="h-9 px-3 rounded-full bg-wa-field text-[13px] flex items-center gap-1.5 disabled:opacity-40 active:opacity-80"><RotateCcw size={15} /> Original</button>}
            </div>
          )}

          <label className="block mt-3 text-[12.5px] text-wa-muted">Line on each photo</label>
          <div className="mt-1 space-y-2.5">
            {imgs.map((src, k) => (
              <div key={k} className="rounded-2xl bg-wa-field p-2.5">
                <div className="flex items-center gap-2.5">
                  <img loading="lazy" decoding="async" src={optimizeImage(src, 160)} alt="" className="size-12 rounded-lg object-cover shrink-0" />
                  <input
                    value={ptexts[k]?.text || ""}
                    onChange={(e) => setPt(k, { text: e.target.value })}
                    maxLength={120}
                    placeholder={imgs.length > 1 ? `Line for photo ${k + 1}` : "Line on the photo"}
                    className="flex-1 min-w-0 h-11 rounded-xl bg-transparent text-[15px] outline-none"
                  />
                </div>
                {ptexts[k]?.text ? (
                  <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                    {[["top", "Top"], ["mid", "Middle"], ["bot", "Bottom"]].map(([id, label]) => (
                      <button key={id} type="button" onClick={() => setPt(k, { pos: id })} className={`px-2.5 h-7 rounded-full text-[12px] ${ptexts[k].pos === id ? "bg-[#21C063] text-black font-semibold" : "bg-white/10"}`}>{label}</button>
                    ))}
                    {PT_SIZES.map(([label, v]) => (
                      <button key={label} type="button" onClick={() => setPt(k, { size: v })} className={`size-7 rounded-full text-[12px] ${ptexts[k].size === v ? "bg-[#21C063] text-black font-semibold" : "bg-white/10"}`}>{label}</button>
                    ))}
                    {PT_COLORS.map((c) => (
                      <button key={c} type="button" aria-label="Colour" onClick={() => setPt(k, { color: c })} className={`size-6 rounded-full border-2 ${ptexts[k].color === c ? "border-white" : "border-transparent"}`} style={{ background: c }} />
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <label className="block mt-3 text-[12.5px] text-wa-muted">Quote / lines for the whole post</label>
          <textarea value={lines} onChange={(e) => setLines(e.target.value)} maxLength={300} rows={3} placeholder="Lyrics, a quote…" className="mt-1 w-full rounded-2xl bg-wa-field px-4 py-3 text-[15px] outline-none resize-none placeholder:text-wa-muted" />

          <button onClick={() => setShowAud(true)} className="mt-3 w-full h-12 rounded-2xl bg-wa-field flex items-center gap-3 px-4 text-left active:opacity-80">
            <Eye size={19} className="text-wa-icon" />
            <span className="flex-1 text-[15px]">Who can see this</span>
            <span className="text-[13.5px] text-wa-muted">{audienceLabel(audience)}</span>
            <ChevronRight size={18} className="text-wa-muted" />
          </button>
        </div>
        <div className="px-5 pt-2 pb-[calc(16px+env(safe-area-inset-bottom))] shrink-0">
          <button onClick={save} disabled={busy || adding || working} className="w-full h-12 rounded-full bg-[#21C063] text-black font-semibold text-[16px] disabled:opacity-60 active:scale-[.98] flex items-center justify-center gap-2">{busy ? <><Loader2 size={18} className="animate-spin" /> Saving…</> : "Save"}</button>
        </div>
      </div>

      <input ref={photoInput} type="file" accept="image/*" multiple className="hidden" onClick={(e) => e.stopPropagation()} onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ""; if (f.length) addPhotos(f); }} />
      <input
        ref={songInput}
        type="file"
        accept="audio/*"
        className="hidden"
        onClick={(e) => e.stopPropagation()}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          if (file.size > 4 * 1024 * 1024) return toast.error("Pick a song under 4 MB");
          setSong({ data: await readFileAsBase64(file), name: file.name.replace(/\.[^.]+$/, "") });
          setSongChanged(true);
          setShowMusic(false);
        }}
      />
      {cropping && sel !== null && photos[sel] && (
        <div onClick={(e) => e.stopPropagation()}>
          <PhotoCropSheet src={photos[sel].orig?.src || photos[sel].src} initialRect={photos[sel].orig ? photos[sel].cropRect : undefined} onClose={() => setCropping(false)} onApply={(r, rect, base) => { replacePhoto(sel, r, rect, base); setCropping(false); }} />
        </div>
      )}
      {showMusic && (
        <div onClick={(e) => e.stopPropagation()}>
          <StatusMusicSheet
            onClose={() => setShowMusic(false)}
            onPick={(sg) => { setSong(sg); setSongChanged(true); setShowMusic(false); }}
            onFiles={() => songInput.current?.click()}
          />
        </div>
      )}
      {showAud && (
        <div className="fixed inset-0 z-[95]" onClick={(e) => e.stopPropagation()}>
          <StatusAudienceSheet noun="post" value={audience} onClose={() => setShowAud(false)} onSave={(a) => { setAudience(a); setAudChanged(true); setShowAud(false); }} />
        </div>
      )}
    </div>
  );
};

// Who liked your post
const LikersSheet = ({ post, onClose }) => {
  useBackToClose(true, onClose); // phone Back closes this, instead of leaving the page behind it
  const [users, setUsers] = useState(null);
  useEffect(() => {
    let dead = false;
    axiosInstance.get(`/posts/${post._id}/likes`).then((r) => !dead && setUsers(r.data.users)).catch(() => { if (!dead) { setUsers([]); toast.error("Couldn't load likes"); } });
    return () => { dead = true; };
  }, [post._id]);
  return (
    <div className="fixed inset-0 z-[90] flex items-end bg-black/60" onClick={onClose}>
      <div className="w-full max-h-[70vh] flex flex-col rounded-t-3xl bg-wa-pop text-wa-text pb-[env(safe-area-inset-bottom)]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-4 pb-2 shrink-0">
          <h3 className="text-[18px] font-semibold">Likes</h3>
          <button onClick={onClose} aria-label="Close" className="size-9 flex items-center justify-center"><X size={22} /></button>
        </div>
        <div className="overflow-y-auto overscroll-contain pb-4">
          {users === null ? <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-wa-muted" /></div>
            : !users.length ? <p className="py-10 text-center text-wa-muted text-[14px]">No likes yet</p>
            : users.map((u) => (
              <div key={u._id} className="flex items-center gap-3 px-5 py-2.5">
                <img loading="lazy" decoding="async" src={optimizeImage(u.profilePic || "/avatar.png", 80)} alt="" className="size-11 rounded-full object-cover" />
                <span className="flex-1 text-[16px] truncate">{u.fullName}</span>
                <Heart size={16} className="text-red-500" fill="currentColor" strokeWidth={0} />
              </div>
            ))}
        </div>
      </div>
    </div>
  );
};

// The song kept with a post. It starts by itself while that post is on screen (the one most in view),
// stops when you scroll past, and only one song plays at a time. Tap the pill to mute / unmute all songs.
const songs = new Map(); // id -> { ratio, play(), pause() }
let activeSong = null;
let songsMuted = (() => { try { return localStorage.getItem("postSongMuted") === "1"; } catch { return false; } })();
const muteListeners = new Set();
const pickSong = () => {
  let best = null;
  let bestRatio = 0.55; // a post must be at least ~half on screen
  for (const [id, sg] of songs) if (sg.ratio >= bestRatio) { best = id; bestRatio = sg.ratio; }
  if (document.hidden) best = null;
  if (best === activeSong) return;
  // scrolled away from a post: its song goes back to the start, so coming back plays it from the beginning.
  // (Only the app going to the background keeps the place.)
  const old = activeSong && songs.get(activeSong);
  if (old) {
    if (document.hidden) old.pause();
    else old.stop();
  }
  activeSong = best;
  if (best) songs.get(best).play();
};
if (typeof document !== "undefined") document.addEventListener("visibilitychange", pickSong);
// OWNER RULE (keep): post photos must NEVER leave gaps at the top or bottom of the frame - gaps only at the sides.
// Hard guarantee: only the post that is on screen (activeSong) may make sound. Every other post's song is paused.
const silenceOthers = (keepId) => {
  for (const [sid, sg] of songs) if (sid !== keepId) { try { sg.pause(); } catch { /* gone */ } }
};
const setSongsMuted = (m) => {
  songsMuted = m;
  try { localStorage.setItem("postSongMuted", m ? "1" : "0"); } catch { /* ignore */ }
  muteListeners.forEach((fn) => fn(m));
};

const PostSong = ({ song, id }) => {
  const btn = useRef(null);
  const audio = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(songsMuted);

  useEffect(() => {
    const fn = (m) => { setMuted(m); if (audio.current) audio.current.muted = m; };
    muteListeners.add(fn);
    return () => muteListeners.delete(fn);
  }, []);

  useEffect(() => {
    const getAudio = () => {
      if (!audio.current) {
        const a = new Audio(song.url);
        a.loop = true;
        a.preload = "auto";
        a.muted = songsMuted;
        a.onplaying = () => {
          setPlaying(true);
          // a late start (slow phone/network) of a post that is no longer the one on screen is stopped at once
          if (activeSong !== id) a.pause();
          else silenceOthers(id);
        };
        a.onpause = () => setPlaying(false);
        audio.current = a;
      }
      return audio.current;
    };
    const entry = {
      ratio: 0,
      play: () => {
        if (document.querySelector("#call-remote-audio, [data-call-media]")) return; // a call is on: post songs stay quiet
        const a = getAudio();
        if (!a.currentTime && song.start) a.currentTime = song.start;
        a.muted = songsMuted;
        silenceOthers(id);
        a.play().catch(() => {}); // if the phone refuses to start it by itself, the volume button starts it
      },
      pause: () => audio.current?.pause(),
      stop: () => {
        const a = audio.current;
        if (!a) return;
        a.pause();
        try { a.currentTime = song.start || 0; } catch { /* not loaded yet */ }
      },
    };
    songs.set(id, entry);
    const card = btn.current?.closest("article");
    // Start downloading this post's song while it is still a couple of screens away, so it plays the instant the post arrives.
    let near;
    if (card && typeof IntersectionObserver !== "undefined") {
      near = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { getAudio(); near?.disconnect(); } }, { rootMargin: "1400px 0px" });
      near.observe(card);
    }
    let io;
    if (card && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver((es) => { entry.ratio = es[es.length - 1].intersectionRatio; pickSong(); }, { threshold: [0, 0.25, 0.4, 0.55, 0.7, 0.85, 1] });
      io.observe(card);
    }
    return () => {
      near?.disconnect();
      io?.disconnect();
      songs.delete(id);
      if (activeSong === id) activeSong = null;
      audio.current?.pause();
      audio.current = null;
    };
  }, [id, song.url, song.start]);

  // Tapping only turns the volume on / off for all post songs (like Instagram). If the phone had blocked the
  // automatic start, turning the sound on also starts it.
  const tap = (e) => {
    e.stopPropagation();
    const next = !songsMuted;
    setSongsMuted(next);
    if (!next && (!audio.current || audio.current.paused)) {
      activeSong = id;
      songs.get(id)?.play();
    }
  };
  const off = muted || !playing;
  return (
    <button ref={btn} onClick={tap} className="absolute z-10 right-3 bottom-3 size-9 rounded-full bg-black/60 backdrop-blur-sm text-white flex items-center justify-center active:scale-90 transition-transform" aria-label={off ? "Sound on" : "Sound off"}>
      {off ? <VolumeX size={18} /> : <Volume2 size={18} />}
    </button>
  );
};

// Loads the next posts by itself when you scroll near the end (no "Load more" tap)
const MoreSentinel = ({ onVisible }) => {
  const el = useRef(null);
  useEffect(() => {
    const node = el.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && onVisible(), { rootMargin: "1800px" });
    io.observe(node);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={el} className="h-10 flex justify-center items-center"><Loader2 size={18} className="animate-spin text-white/40" /></div>;
};

const ago = (d) => {
  const s = Math.max(1, Math.floor((Date.now() - new Date(d)) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

// "2 hours ago", like Instagram (the short form above stays for the compact places)
const agoLong = (d) => {
  const s = Math.max(1, Math.floor((Date.now() - new Date(d)) / 1000));
  if (s < 60) return "Just now";
  const unit = (n, w) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  if (s < 3600) return unit(Math.floor(s / 60), "minute");
  if (s < 86400) return unit(Math.floor(s / 3600), "hour");
  if (s < 7 * 86400) return unit(Math.floor(s / 86400), "day");
  return new Date(d).toLocaleDateString([], { day: "numeric", month: "long", year: new Date(d).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
};

// The caption: the name in bold, two lines at most, then "… more" to read the rest.
const Caption = ({ name, text }) => {
  const [open, setOpen] = useState(false);
  const long = text.length > 110 || text.split("\n").length > 2;
  return (
    <p className="mt-1.5 text-[14px] break-words whitespace-pre-line">
      <b className="mr-1.5">{name}</b>
      {open || !long ? text : text.slice(0, 100).split("\n").slice(0, 2).join("\n").trimEnd() + "… "}
      {!open && long && <button onClick={() => setOpen(true)} className="text-white/55">more</button>}
    </p>
  );
};

export { default as NewPost } from "./NewPost";

// Remembers the feed (posts, how far it was loaded, where you were) while you visit another page, so coming back
// puts you on the same post instead of reloading from the top.

// The Feed: photo posts from people you can see, 16 at a time
const FeedView = ({ onCreate, refreshKey, focusId, onBare, topPad = "calc(60px + env(safe-area-inset-top))" }) => {
  const navigate = useNavigate();
  const focusPost = useRef(null); // a post opened from a shared link: kept at the top of the feed
  const resume = useRef(undefined);
  if (resume.current === undefined) resume.current = !focusId ? getFeedCache() : null;
  const [posts, setPosts] = useState(() => resume.current?.posts || []);
  const [more, setMore] = useState(() => !!resume.current?.more);
  const [loading, setLoading] = useState(() => !resume.current);
  const [failed, setFailed] = useState(false);
  const [commentsFor, setCommentsFor] = useState(null);
  const [pop, setPop] = useState(null);
  const [tab, setTab] = useState("all"); // all | saved
  const [likersFor, setLikersFor] = useState(null);
  const [editing, setEditing] = useState(null);
  const [viewer, setViewer] = useState(null); // { images, src } - photo open full screen
  const next = useRef(null);
  const busy = useRef(false);
  const scroller = useRef(null);
  const scrollPos = useRef(0);
  const memRef = useRef({});
  memRef.current = { posts, more, tab };
  useEffect(() => {
    if (resume.current) {
      warmImages(resume.current.posts);
      next.current = resume.current.next;
      const top = resume.current.scrollTop || 0;
      requestAnimationFrame(() => requestAnimationFrame(() => { if (scroller.current) scroller.current.scrollTop = top; }));
    }
    return () => {
      const m = memRef.current;
      if (m.tab === "all" && m.posts.length) setFeedCache({ posts: m.posts.slice(0, 80), more: m.more, next: next.current, scrollTop: scrollPos.current });
    };
  }, []);
  const usedResume = useRef(false);
  // While nothing has loaded yet the page shows only the green spinner (the page asks to hide its heading)
  const bare = loading && !posts.length;
  useEffect(() => {
    onBare?.(bare);
    return () => onBare?.(false);
  }, [bare, onBare]);

  const load = useCallback(async (reset) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const { data } = await axiosInstance.get(tab === "saved" ? "/posts/saved" : "/posts", { params: tab === "saved" || reset || !next.current ? {} : { before: next.current }, timeout: 20000 });
      next.current = data.next;
      setPosts((cur) => {
        const base = reset ? (focusPost.current ? [focusPost.current] : []) : cur;
        const seen = new Set(base.map((p) => p._id));
        return [...base, ...data.posts.filter((p) => !seen.has(p._id))];
      });
      setMore(!!data.more);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [tab]);

  // Opened from a shared post link (…/post?p=<id>): show that post first
  useEffect(() => {
    focusPost.current = null;
    if (!focusId) return;
    let live = true;
    axiosInstance
      .get(`/posts/${focusId}`)
      .then(({ data }) => {
        if (!live) return;
        focusPost.current = data;
        setPosts((cur) => [data, ...cur.filter((x) => x._id !== data._id)]);
      })
      .catch(() => live && toast.error("That post isn't available"));
    return () => {
      live = false;
    };
  }, [focusId]);

  useEffect(() => {
    if (resume.current && !usedResume.current) {
      usedResume.current = true; // coming back: keep what was already loaded, and quietly bring in anything new
      if (tab === "all") {
        axiosInstance
          .get("/posts", { timeout: 20000 })
          .then(({ data }) => {
            if (!data?.posts) return;
            setPosts((cur) => {
              const byId = new Map(data.posts.map((p) => [p._id, p]));
              const updated = cur.map((p) => byId.get(p._id) || p);
              const have = new Set(cur.map((p) => p._id));
              const fresh = data.posts.filter((p) => !have.has(p._id));
              // new posts go on top only while you are at the top, so the post you are looking at never jumps away
              return fresh.length && (scroller.current?.scrollTop || 0) < 80 ? [...fresh, ...updated] : updated;
            });
            setMore((m) => m || !!data.more);
          })
          .catch(() => {});
      }
      return;
    }
    next.current = null;
    setPosts([]);
    setLoading(true);
    load(true);
  }, [load, refreshKey]);

  const save = async (p) => {
    const saved = !p.saved;
    setPosts((l) => (tab === "saved" && !saved ? l.filter((x) => x._id !== p._id) : l.map((x) => (x._id === p._id ? { ...x, saved } : x))));
    try {
      await axiosInstance.put(`/posts/${p._id}/save`, { saved });
      toast(saved ? "Saved" : "Removed from saved", { icon: saved ? "🔖" : "✖️" });
    } catch {
      setPosts((l) => l.map((x) => (x._id === p._id ? { ...x, saved: !saved } : x)));
      toast.error("Couldn't save");
    }
  };

  const like = async (p) => {
    const liked = !p.liked;
    setPosts((l) => l.map((x) => (x._id === p._id ? { ...x, liked, likeCount: x.likeCount + (liked ? 1 : -1) } : x)));
    try {
      await axiosInstance.put(`/posts/${p._id}/like`, { liked });
    } catch {
      setPosts((l) => l.map((x) => (x._id === p._id ? { ...x, liked: !liked, likeCount: x.likeCount + (liked ? -1 : 1) } : x)));
    }
  };
  // Share opens the same sheet reels have: send the post to chats / groups in the app, WhatsApp, copy the link, or the phone's share menu
  const [sharePost, setSharePost] = useState(null);
  const share = (p) => setSharePost(p);
  // Tap a name or picture: your own profile, or a chat with that person
  const openProfile = (p) => {
    if (!p.user?._id) return;
    if (p.mine) return navigate("/profile");
    const known = useChatStore.getState().users.find((u) => String(u._id) === String(p.user._id));
    useChatStore.getState().setSelectedChat({ type: "direct", data: known || p.user });
    navigate("/");
  };
  const doubleTap = (p) => {
    setPop(p._id);
    setTimeout(() => setPop((x) => (x === p._id ? null : x)), 800);
    if (!p.liked) like(p);
  };
  const remove = async (p) => {
    if (!window.confirm("Delete this post?")) return;
    try {
      await axiosInstance.delete(`/posts/${p._id}`);
      setPosts((l) => l.filter((x) => x._id !== p._id));
    } catch {
      toast.error("Couldn't delete");
    }
  };

  return (
    <div ref={scroller} onScroll={(e) => { scrollPos.current = e.currentTarget.scrollTop; }} className="h-full overflow-y-auto pb-6 bg-black text-white overscroll-contain" style={{ paddingTop: topPad }}>
      <div className="flex gap-2 px-3 pb-3">
        {[["all", "All posts"], ["saved", "Saved"]].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`h-9 px-4 rounded-full text-[14px] ${tab === id ? "bg-white text-black font-semibold" : "bg-white/10 text-white/80"}`}>{label}</button>
        ))}
      </div>
      {loading && !posts.length ? (
        <div className="py-24 flex justify-center"><Loader2 className="size-8 animate-spin text-[#25D366]" /></div>
      ) : failed && !posts.length ? (
        <div className="py-20 text-center px-8">
          <p className="font-semibold">Couldn&apos;t load the feed</p>
          <button onClick={() => { setLoading(true); load(true); }} className="mt-4 px-6 py-3 rounded-full bg-[#25D366] text-black font-semibold">Try again</button>
        </div>
      ) : !posts.length ? (
        <div className="py-20 flex flex-col items-center gap-3 px-8 text-center">
          <span className="size-20 rounded-full bg-white/10 flex items-center justify-center"><ImageIcon size={34} /></span>
          <p className="text-lg font-semibold">{tab === "saved" ? "Nothing saved yet" : "No posts yet"}</p>
          <p className="text-white/60 text-[14px]">{tab === "saved" ? "Tap the bookmark under a post to keep it here." : "Photos shared by people you can see appear here."}</p>
          {tab !== "saved" && <button onClick={onCreate} className="px-6 py-3 rounded-full bg-[#25D366] text-black font-semibold">Share a photo</button>}
        </div>
      ) : (
        <>
          {posts.map((p) => (
            <article key={p._id} className="mb-5 pb-4 border-b border-white/[0.06]" style={{ contentVisibility: "auto", containIntrinsicSize: "auto 520px" }}>
              <div className="flex items-center gap-2.5 px-3 py-2">
                <button type="button" onClick={() => openProfile(p)} className="flex items-center gap-2.5 flex-1 min-w-0 text-left active:opacity-70" aria-label={`Open ${p.user?.fullName || "profile"}`}>
                <span className="rounded-full p-[2px] bg-gradient-to-tr from-[#25D366] to-[#7CFFB2]"><img loading="lazy" decoding="async" src={optimizeImage(p.user?.profilePic || "/avatar.png", 80)} alt="" className="size-8 rounded-full object-cover border-2 border-black" /></span>
                <span className="flex-1 min-w-0 flex flex-col leading-tight">
                  <span className="text-[14px] font-semibold truncate">{p.user?.fullName}</span>
                  {p.song?.url && <span className="flex items-center gap-1 text-[12px] text-white/70 truncate"><Music size={11} className="text-[#25D366] shrink-0" /><span className="truncate">{p.song.name}</span></span>}
                </span>
                </button>
                {(p.mine || p.canManage) && <button onClick={() => setEditing({ post: p })} className="h-8 pl-2.5 pr-3 rounded-full bg-white/12 active:bg-white/20 text-[13px] font-medium flex items-center gap-1.5" style={{ background: "rgba(255,255,255,.12)" }} aria-label="Edit post"><Pencil size={14} /> Edit</button>}
                {(p.mine || p.canManage) && <button onClick={() => remove(p)} className="size-8 flex items-center justify-center text-white/60" aria-label="Delete post"><Trash2 size={18} /></button>}
              </div>
              <div className="relative">
                <PostImages images={p.images?.length ? p.images : [p.image]} texts={p.photoText || []} onDouble={() => doubleTap(p)} onOpen={(k) => { const list = p.images?.length ? p.images : [p.image]; setViewer({ images: list, index: k, texts: p.photoText || [], caption: p.caption || "" }); }} />
                {p.song?.url && <PostSong id={p._id} song={p.song} />}
                {p.mine && !p.song?.url && (
                  <button onClick={() => setEditing({ post: p, autoSong: true })} className="absolute z-10 left-3 bottom-3 h-8 pl-2.5 pr-3 rounded-full bg-black/60 backdrop-blur-sm text-white text-[12.5px] flex items-center gap-1.5 active:scale-95"><Music size={14} className="text-[#25D366]" /> Add song</button>
                )}
                {pop === p._id && (
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <Heart size={96} className="text-white drop-shadow-lg" fill="#ff3040" strokeWidth={0} style={{ animation: "reelHeart .8s ease-out forwards" }} />
                  </div>
                )}
              </div>
              <div className="px-3 pt-2.5">
                <div className="flex items-center gap-5">
                  <button onClick={() => { if (!p.liked) navigator.vibrate?.(8); like(p); }} className="flex items-center gap-1.5 active:scale-90 transition-transform" aria-label="Like">
                    <LikeHeart liked={p.liked} />
                    {!p.mine && <span className="text-[13.5px] tabular-nums">{p.likeCount > 0 ? p.likeCount : ""}</span>}
                  </button>
                  {p.mine && p.likeCount > 0 && <button onClick={() => setLikersFor(p)} className="-ml-3.5 text-[13.5px] tabular-nums underline-offset-2 active:opacity-60" aria-label="See who liked">{p.likeCount}</button>}
                  <button onClick={() => setCommentsFor(p)} className="flex items-center gap-1.5 active:scale-90 transition-transform" aria-label="Comments">
                    <MessageCircle size={25} strokeWidth={1.8} />
                    <span className="text-[13.5px] tabular-nums">{p.comments > 0 ? p.comments : ""}</span>
                  </button>
                  <button onClick={() => share(p)} className="active:scale-90 transition-transform" aria-label="Share"><Send size={24} strokeWidth={1.8} /></button>
                  <button onClick={() => save(p)} className="ml-auto active:scale-90 transition-transform" aria-label={p.saved ? "Remove from saved" : "Save"}><Bookmark size={25} strokeWidth={1.8} fill={p.saved ? "currentColor" : "none"} /></button>
                </div>
                {p.caption && <Caption name={p.user?.fullName} text={p.caption} />}
                {p.comments > 0 && <button onClick={() => setCommentsFor(p)} className="mt-1 text-[14px] text-white/55 active:opacity-60">View all {p.comments} comment{p.comments === 1 ? "" : "s"}</button>}
                <p className="mt-1 text-[11.5px] text-white/45">{agoLong(p.createdAt)}</p>
                {p.lines && <p className="mt-2 text-[14px] italic text-white/80 whitespace-pre-line break-words border-l-2 border-[#25D366]/70 pl-2.5">{p.lines}</p>}
              </div>
            </article>
          ))}
          {more && <MoreSentinel key={posts.length} onVisible={() => load(false)} />}
          {/* the end of the feed: a plus to add your own post */}
        </>
      )}
      {likersFor && <LikersSheet post={likersFor} onClose={() => setLikersFor(null)} />}
      {editing && <EditPostSheet post={editing.post} autoSong={!!editing.autoSong} onClose={() => setEditing(null)} onSaved={(d) => { setPosts((l) => l.map((x) => (x._id === editing.post._id ? { ...x, ...d } : x))); setEditing(null); toast.success("Saved"); }} />}
      {viewer && <PhotoViewer images={viewer.images} index={viewer.index} texts={viewer.texts} caption={viewer.caption} onClose={() => setViewer(null)} />}
      {commentsFor && (
        <StatusComments
          targetId={commentsFor._id}
          onClose={() => setCommentsFor(null)}
          onTotal={(n) => setPosts((l) => l.map((x) => (x._id === commentsFor._id ? { ...x, comments: n } : x)))}
        />
      )}
      {sharePost && (
        <div className="fixed inset-0 z-[80]">
          <SendReelModal post={sharePost} onClose={() => setSharePost(null)} />
        </div>
      )}
    </div>
  );
};

export default FeedView;
