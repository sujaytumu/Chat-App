import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Play, Film } from "lucide-react";
import { axiosInstance } from "../lib/axios";

// A reel shared in a chat: its first frame with a play button, who posted it and the caption. Tap to watch.
const cache = new Map();

const ReelCard = ({ reel }) => {
  const navigate = useNavigate();
  const [info, setInfo] = useState(cache.get(reel.id) || null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (info) return;
    let alive = true;
    axiosInstance
      .get(`/reels/${reel.id}`)
      .then((r) => {
        cache.set(reel.id, r.data);
        if (alive) setInfo(r.data);
      })
      .catch(() => alive && setGone(true));
    return () => {
      alive = false;
    };
  }, [reel.id, info]);

  if (gone) {
    return (
      <div className="w-[220px] max-w-full mb-1 rounded-lg bg-black/10 px-3 py-4 flex items-center gap-2 text-[13px] opacity-80">
        <Film size={18} /> This reel isn&apos;t available
      </div>
    );
  }
  // Instagram-style shared reel: the whole card is the tall picture, the poster's name sits on top over a soft
  // shade, the caption sits at the bottom over another, a small play button in the middle.
  const name = info?.user?.fullName || reel.by;
  return (
    <button onClick={() => navigate(`/reels?r=${reel.id}`)} className="block w-[184px] max-w-full mb-0.5 rounded-2xl overflow-hidden shadow-lg ring-1 ring-white/10 bg-black text-left">
      <div className="relative aspect-[9/16] bg-black">
        {info?.poster && <img src={info.poster} alt="" className="absolute inset-0 w-full h-full object-cover" loading="lazy" />}
        <div className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/55 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/65 to-transparent" />
        <div className="absolute top-2 left-2 right-2 flex items-center gap-1.5">
          <span className="size-6 rounded-full overflow-hidden bg-white/20 ring-1 ring-white/50 flex items-center justify-center text-white text-[10.5px] font-semibold shrink-0">
            {info?.user?.profilePic ? <img src={info.user.profilePic} alt="" className="size-full object-cover" /> : (name || "?").charAt(0).toUpperCase()}
          </span>
          <span className="flex-1 min-w-0 truncate text-white text-[11.5px] font-semibold drop-shadow">{name}</span>
          <Film size={15} className="text-white drop-shadow shrink-0" />
        </div>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="size-10 rounded-full bg-black/40 backdrop-blur-sm ring-1 ring-white/40 text-white flex items-center justify-center"><Play size={18} fill="currentColor" className="ml-0.5" /></span>
        </div>
        {info?.caption && <p className="absolute left-2.5 right-2.5 bottom-2 text-white text-[11px] leading-snug line-clamp-2 break-words drop-shadow">{info.caption}</p>}
      </div>
    </button>
  );
};

// The earlier plain card layout, kept as it was (not used now).
export const ReelCardClassic = ({ reel, info }) => {
  const navigate = useNavigate();
  return (
    <button onClick={() => navigate(`/reels?r=${reel.id}`)} className="block w-[220px] max-w-full mb-1 rounded-2xl overflow-hidden shadow-md bg-black/10 text-left">
      <div className="relative aspect-[9/14] bg-black">
        {info?.poster && <img src={info.poster} alt="" className="absolute inset-0 w-full h-full object-cover" loading="lazy" />}
        <div className="absolute inset-0 bg-black/20 flex items-center justify-center">
          <span className="size-12 rounded-full bg-black/50 backdrop-blur-sm ring-1 ring-white/20 text-white flex items-center justify-center"><Play size={24} fill="currentColor" /></span>
        </div>
        <span className="absolute top-2 left-2 flex items-center gap-1 text-white text-[11px] font-medium bg-black/45 rounded-full px-2 py-0.5"><Film size={11} /> Reel</span>
      </div>
      <div className="px-2.5 py-2">
        <p className="text-[13px] font-semibold truncate">{info?.user?.fullName || reel.by}</p>
        {info?.caption && <p className="text-[12.5px] opacity-80 line-clamp-2 break-words">{info.caption}</p>}
      </div>
    </button>
  );
};

export default ReelCard;
