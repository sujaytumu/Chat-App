import toast from "react-hot-toast";
import { useEffect, useRef, useState } from "react";
import { Minimize2, Mic, MicOff, Video, VideoOff, ScreenShare, ScreenShareOff, PhoneOff, Phone, SwitchCamera, UserPlus, Users, Lock, ArrowLeft, ArrowRight } from "lucide-react";
import { isPhoneLike } from "../lib/device";
import CallReturnBar from "./CallReturnBar";
import { useBackToClose } from "../lib/useBackToClose";
import { CallReactionBar, CallReactionLayer } from "./CallReactions";
import { useGroupCallStore, canShareScreen, MAX_GROUP_CALL } from "../store/useGroupCallStore";
import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import Avatar from "./Avatar";
import { TRANSPARENT_POSTER } from "../lib/utils";

// Same control look as 1-to-1 calls: dark circle, solid white while "on".
const btnBase = "size-16 rounded-full flex items-center justify-center transition-all duration-150 active:scale-95";
const btnOff = `${btnBase} bg-[rgba(255,255,255,0.18)] text-[#FFFFFF] active:bg-[rgba(255,255,255,0.28)]`;
const btnOn = `${btnBase} call-btn-on bg-[#FFFFFF] text-[#0B141A]`;
const ctl = (on) => (on ? btnOn : btnOff);

const fmt = (sec) => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

const useElapsed = (startedAt) => {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const tick = () => setSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  return sec;
};

const hasLiveVideo = (stream) => !!stream && stream.getVideoTracks().some((t) => t.readyState === "live");

const Tile = ({ stream, name, label, pic, muted, videoOn, mirror, contain, self, connecting, small, hand }) => {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== (stream || null)) ref.current.srcObject = stream || null;
  }, [stream]);

  return (
    <div className={`relative overflow-hidden bg-wa-surface min-h-0 min-w-0 ${small ? "rounded-xl" : "rounded-2xl"}`}>
      {/* Always rendered: it also carries the person's voice, even with no picture */}
      <video
        ref={ref}
        data-call-media="1"
        autoPlay
        playsInline
        poster={TRANSPARENT_POSTER}
        muted={self}
        className={`absolute inset-0 size-full ${contain ? "object-contain bg-black" : "object-cover"} ${mirror ? "-scale-x-100" : ""} ${
          videoOn ? "" : "opacity-0"
        }`}
      />
      {!videoOn && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Avatar src={pic} name={name} size={small ? "size-12" : "size-24"} textSize={small ? "text-xl" : "text-4xl"} />
        </div>
      )}
      <div className="absolute left-2 bottom-2 right-2 flex items-center gap-1.5 pointer-events-none">
        <span className="max-w-full truncate rounded-full bg-black/55 px-2.5 py-1 text-[10.5px] text-white flex items-center gap-1">
          {muted && <MicOff size={13} className="shrink-0" />}
          <span className="truncate">{label ?? (self ? "You" : name)}</span>
        </span>
      </div>
      {hand && (
        <div className="absolute top-2 right-2 size-8 rounded-full bg-[#FFD54A] text-black flex items-center justify-center text-[17px] shadow animate-bounce" title="Hand raised">✋</div>
      )}
      {connecting && !self && (
        <div className="absolute top-2 left-2 rounded-full bg-black/55 px-2.5 py-1 text-[10px] text-white/90">Connecting…</div>
      )}
    </div>
  );
};

const Incoming = () => {
  const incoming = useGroupCallStore((s) => s.incoming);
  const status = useGroupCallStore((s) => s.status);
  const accept = useGroupCallStore((s) => s.acceptIncoming);
  const decline = useGroupCallStore((s) => s.declineIncoming);
  if (!incoming || status !== "idle") return null;
  const isVideo = incoming.callType === "video";

  return (
    <div className="wa-dark fixed inset-0 z-[200] bg-wa-bg flex flex-col items-center justify-between py-16 px-6">
      <div className="flex flex-col items-center text-center">
        <p className="text-[13px] text-wa-muted mb-6">Group {isVideo ? "video" : "voice"} call</p>
        <Avatar src={incoming.groupPic} name={incoming.groupName} isGroup size="size-32" textSize="text-5xl" />
        <h2 className="mt-6 text-[24px] text-wa-text max-w-full truncate">{incoming.groupName}</h2>
        <p className="mt-2 text-[13.5px] text-wa-muted">{incoming.from?.fullName || "Someone"} is calling…</p>
      </div>
      <div className="flex items-center gap-16">
        <div className="flex flex-col items-center gap-2">
          <button onClick={decline} className="size-16 rounded-full bg-[#F15C6D] text-white flex items-center justify-center active:scale-95" aria-label="Decline">
            <PhoneOff size={28} />
          </button>
          <span className="text-[11px] text-wa-muted">Decline</span>
        </div>
        <div className="flex flex-col items-center gap-2">
          <button onClick={accept} className="size-16 rounded-full bg-[#21C063] text-wa-bg flex items-center justify-center active:scale-95" aria-label="Join">
            {isVideo ? <Video size={28} /> : <Phone size={28} />}
          </button>
          <span className="text-[11px] text-wa-muted">Join</span>
        </div>
      </div>
    </div>
  );
};

// One labelled round control, same look as the 1-to-1 call screen.
const Ctl = ({ on, onClick, label, children, danger }) => (
  <div className="flex flex-col items-center gap-1.5 w-[84px]">
    <button
      onClick={onClick}
      aria-label={label}
      className={
        danger
          ? "size-[66px] rounded-full bg-[#F15C6D] hover:bg-[#e04a5b] text-white flex items-center justify-center active:scale-95 transition"
          : `${ctl(on).replace("size-16", "size-[66px]")}`
      }
    >
      {children}
    </button>
    <span className="text-[10px] text-wa-muted">{label}</span>
  </div>
);

// "Add participant": who is in the call right now, and who can be rung.
const ParticipantsSheet = ({ groupId, onClose }) => {
  useBackToClose(true, onClose);
  const authUser = useAuthStore((s) => s.authUser);
  const group = useChatStore((s) => s.groups.find((g) => g._id === groupId));
  const inCall = useGroupCallStore((s) => s.states[groupId]?.participants) || [];
  const tiles = useGroupCallStore((s) => s.tiles);
  const ringMembers = useGroupCallStore((s) => s.ringMembers);
  const onlineUsers = useAuthStore((s) => s.onlineUsers);
  const [ringing, setRinging] = useState({}); // userId -> true while we wait for them
  const users = useChatStore((s) => s.users);
  const adhoc = String(groupId).startsWith("adhoc:");
  const full = Math.max(inCall.length, Object.keys(tiles).length + 1) >= MAX_GROUP_CALL;

  const joinedIds = new Set([authUser._id, ...inCall.map((p) => p._id), ...Object.keys(tiles)]);
  // A real group offers its members; a call that grew out of a 1:1 offers all your contacts.
  const members = adhoc
    ? users.filter((u) => !u.isGroup && u._id)
    : (group?.members || []).filter((m) => (m._id || m) !== undefined && typeof m === "object");
  const known = new Set(members.map((m) => m._id));
  const extra = [...inCall, ...Object.values(tiles).map((t) => t.profile).filter(Boolean)].filter(
    (p, i, arr) => p && !known.has(p._id) && arr.findIndex((x) => x?._id === p._id) === i
  );
  const joined = [...members.filter((m) => joinedIds.has(m._id)), ...extra];
  const rest = members.filter((m) => !joinedIds.has(m._id));

  const ring = async (ids) => {
    const rung = await ringMembers(ids);
    if (!rung.length) return;
    setRinging((r) => ({ ...r, ...Object.fromEntries(rung.map((id) => [id, true])) }));
    setTimeout(
      () => setRinging((r) => Object.fromEntries(Object.entries(r).filter(([id]) => !rung.includes(id)))),
      30000
    );
  };

  const Row = ({ m, right }) => (
    <div className="flex items-center gap-3 px-5 py-2.5">
      <Avatar src={m.profilePic} name={m.fullName} size="size-11" />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] text-wa-text truncate">{m._id === authUser._id ? "You" : m.fullName}</p>
        <p className="text-[11px] text-wa-muted">{right?.sub}</p>
      </div>
      {right?.node}
    </div>
  );

  return (
    <div className="absolute inset-0 z-10 bg-wa-bg flex flex-col">
      <div className="w-full h-full bg-wa-bg flex flex-col pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center h-16 px-2 pt-[env(safe-area-inset-top)] box-content bg-gradient-to-b from-[#0e2a1f] to-wa-bg">
          <button onClick={onClose} className="size-12 rounded-full flex items-center justify-center text-wa-text active:bg-white/10" aria-label="Back">
            <ArrowLeft size={24} />
          </button>
          <h3 className="flex-1 pl-2 text-[20px] font-medium text-wa-text">Add participant</h3>
          <button onClick={onClose} className="h-10 px-5 mr-2 rounded-full bg-[#25D366] text-black text-[14.5px] font-semibold flex items-center gap-1.5 active:scale-95 transition-transform">
            Done <ArrowRight size={18} />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto pb-6">
          <p className="px-5 pt-1 pb-1 text-[11px] text-wa-muted">In this call ({joined.length})</p>
          {joined.map((m) => (
            <Row key={m._id} m={m} right={{ sub: "Joined", node: <span className="size-2.5 rounded-full bg-[#21C063]" /> }} />
          ))}

          {rest.length > 0 && (
            <div className="flex items-center px-5 pt-4 pb-1">
              <p className="flex-1 text-[11px] text-wa-muted">Not in the call ({rest.length})</p>
              {!full && (
                <button onClick={() => ring(rest.map((m) => m._id))} className="text-[11.5px] text-[#21C063]">
                  Ring everyone
                </button>
              )}
            </div>
          )}
          {rest.map((m) => (
            <Row
              key={m._id}
              m={m}
              right={{
                sub: ringing[m._id] ? "Ringing…" : onlineUsers.includes(m._id) ? "Online" : "Offline",
                node: (
                  <button
                    disabled={full || ringing[m._id]}
                    onClick={() => ring([m._id])}
                    className="size-10 rounded-full bg-[#21C063] disabled:bg-white/10 disabled:text-wa-muted text-wa-bg flex items-center justify-center active:scale-95"
                    aria-label={`Ring ${m.fullName}`}
                  >
                    <Phone size={18} />
                  </button>
                ),
              }}
            />
          ))}
          {full && <p className="px-5 pt-3 text-[11px] text-wa-muted">This call is full ({MAX_GROUP_CALL} people).</p>}
        </div>
      </div>
    </div>
  );
};

const Active = () => {
  const {
    status,
    groupId,
    groupName,
    startedAt,
    tiles,
    localVideo,
    isMuted,
    cameraOn,
    isScreenSharing,
    leave,
    toggleMute,
    sendReaction,
    toggleHand,
    handUp,
    toggleCamera,
    toggleScreenShare,
    cameraFacing,
    flipCamera,
  } = useGroupCallStore();
  const authUser = useAuthStore((s) => s.authUser);
  const users = useChatStore((s) => s.users);
  const [showPeople, setShowPeople] = useState(false);
  const elapsed = useElapsed(startedAt);
  const [minimized, setMinimized] = useState(false);
  useBackToClose(status !== "idle" && !minimized, () => setMinimized(true));
  // Two people in the call (like WhatsApp): the other person fills the screen, my own picture is a small one in the
  // corner (tap it to swap), and the buttons only appear when the screen is tapped, then fade after a few seconds.
  const [swap, setSwap] = useState(false);
  const [showUi, setShowUi] = useState(true);
  useEffect(() => {
    if (!showUi) return undefined;
    const t = setTimeout(() => setShowUi(false), 4500);
    return () => clearTimeout(t);
  }, [showUi]);
  useEffect(() => {
    if (status === "idle") setMinimized(false);
  }, [status]);

  if (status === "idle") return null;

  const nameOf = (id, tile) =>
    tile?.profile?.fullName || users.find((u) => u._id === id)?.fullName || "Participant";
  const picOf = (id, tile) => tile?.profile?.profilePic || users.find((u) => u._id === id)?.profilePic || "";

  const me = {
    id: "me",
    self: true,
    stream: localVideo,
    name: authUser?.fullName || "You",
    pic: authUser?.profilePic,
    muted: isMuted,
    videoOn: !!localVideo,
    mirror: !isScreenSharing && cameraFacing === "user",
    contain: isScreenSharing,
    sharing: isScreenSharing,
    hand: handUp,
  };
  const others = Object.entries(tiles).map(([id, t]) => ({
    id,
    self: false,
    stream: t.stream,
    name: nameOf(id, t),
    pic: picOf(id, t),
    muted: !!t.muted,
    videoOn: hasLiveVideo(t.stream) && t.videoOff !== true,
    contain: !!t.screen,
    sharing: !!t.screen,
    connecting: !t.connected,
    hand: !!t.hand,
  }));
  const all = [me, ...others];
  const spot = all.find((t) => t.sharing);
  const count = all.length;

  const gridCls =
    count <= 1 ? "grid-cols-1" : count === 2 ? "grid-cols-1 md:grid-cols-2" : count <= 4 ? "grid-cols-2" : count <= 6 ? "grid-cols-2 md:grid-cols-3" : "grid-cols-3 md:grid-cols-4";
  const twoMode = count === 2 && !spot;
  const overlayMode = twoMode || !!spot; // picture fills the screen; top bar and buttons float over it and fade
  const uiOn = !overlayMode || showUi || showPeople;
  const bigTile = swap ? me : others[0];
  const renderTile = (t, small) => <Tile key={t.id} {...t} small={small} />;
  const canShare = canShareScreen() || isPhoneLike();

  return (
    <>
    {minimized && (
      <CallReturnBar
        video={cameraOn}
        onClick={() => setMinimized(false)}
        detail={status === "joining" ? "Connecting…" : `${fmt(elapsed)} · ${count} in call`}
      />
    )}
    {/* Kept mounted while minimized so everyone stays audible */}
    <div className={`wa-dark fixed inset-0 z-[200] bg-wa-bg flex flex-col ${minimized ? "opacity-0 pointer-events-none" : ""}`} aria-hidden={minimized}>
      {/* Top bar: name + lock + timer in the middle, switch-camera on the right */}
      <div className={`flex items-center justify-center px-14 pt-[calc(14px+env(safe-area-inset-top))] pb-2 shrink-0 ${overlayMode ? "absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/60 to-transparent transition-opacity duration-300" : "relative"} ${uiOn ? "" : "opacity-0 pointer-events-none"}`}>
        <div className="text-center min-w-0">
          <p className="text-[14.5px] text-wa-text truncate">{groupName}</p>
          <p className="text-[10.5px] text-wa-muted flex items-center justify-center gap-1">
            <Lock size={11} />
            {status === "joining" ? "Connecting…" : `${fmt(elapsed)} · ${count} in call`}
          </p>
        </div>
        <button
          onClick={() => setMinimized(true)}
          className="absolute left-3 top-[calc(10px+env(safe-area-inset-top))] size-11 rounded-full flex items-center justify-center text-wa-text bg-white/10 active:bg-white/20"
          aria-label="Minimise call"
        >
          <Minimize2 size={20} />
        </button>
        {isPhoneLike() && cameraOn && !isScreenSharing ? (
          <button
            onClick={flipCamera}
            className="absolute right-3 top-[calc(10px+env(safe-area-inset-top))] size-11 rounded-full flex items-center justify-center text-wa-text bg-white/10 active:bg-white/20"
            aria-label="Switch camera"
          >
            <SwitchCamera size={22} />
          </button>
        ) : null}
      </div>

      {twoMode ? (
        <div className="relative flex-1 min-h-0 bg-black" onClick={() => setShowUi((v) => !v)}>
          {[me, others[0]].map((t) => {
            const big = t.id === bigTile.id;
            return (
              <div
                key={t.id}
                onClick={big ? undefined : (e) => { e.stopPropagation(); setSwap((v) => !v); setShowUi(true); }}
                className={`grid transition-all duration-300 ${big ? "absolute inset-0 z-0" : "absolute right-3 z-10 w-28 h-40 rounded-xl overflow-hidden border-2 border-white/30 shadow-lg active:scale-95"}`}
                style={big ? undefined : { bottom: showUi ? "calc(env(safe-area-inset-bottom) + 360px)" : "calc(env(safe-area-inset-bottom) + 16px)" }}
              >
                {renderTile(t, !big)}
              </div>
            );
          })}
        </div>
      ) : spot ? (
        <div className="relative flex-1 min-h-0 bg-black" onClick={() => setShowUi((v) => !v)}>
          {spot.self ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-gradient-to-b from-[#0b1d16] to-black px-8 text-center">
              <span className="size-20 rounded-full bg-[#25D366]/15 flex items-center justify-center text-[#25D366]">
                <ScreenShare size={38} />
              </span>
              <p className="text-[19px] font-medium text-white">You&apos;re sharing your screen</p>
              <p className="text-[13px] text-white/60">Everyone in the call can see what is on your screen</p>
              <button
                onClick={(e) => { e.stopPropagation(); toggleScreenShare(); }}
                className="mt-1 h-11 px-7 rounded-full bg-[#F15C6D] text-white text-[14.5px] font-semibold flex items-center gap-2 active:scale-95 transition-transform"
              >
                <ScreenShareOff size={19} /> Stop sharing
              </button>
            </div>
          ) : (
            <div className="absolute inset-0 grid">{renderTile({ ...spot, label: `${spot.name}'s screen` })}</div>
          )}
          {/* everyone else: small rounded pictures along the top, like WhatsApp */}
          <div className="absolute left-3 right-3 z-10 flex gap-2 overflow-x-auto no-scrollbar transition-all duration-300" style={{ top: showUi ? "calc(env(safe-area-inset-top) + 76px)" : "calc(env(safe-area-inset-top) + 12px)" }}>
            {all
              .filter((t) => t.id !== spot.id)
              .map((t) => (
                <div key={t.id} className="w-[86px] h-[116px] shrink-0 grid rounded-xl overflow-hidden border-2 border-white/25 shadow-lg">
                  {renderTile(t, true)}
                </div>
              ))}
          </div>
        </div>
      ) : spot ? (
        <div className="flex-1 min-h-0 flex flex-col gap-2 px-2 pb-2">
          <div className="flex-1 min-h-0 grid">{renderTile({ ...spot, label: spot.self ? "Your screen" : `${spot.name}'s screen` })}</div>
          <div className="h-24 shrink-0 flex gap-2 overflow-x-auto">
            {all
              .filter((t) => t.id !== spot.id)
              .map((t) => (
                <div key={t.id} className="w-32 shrink-0 grid">
                  {renderTile(t, true)}
                </div>
              ))}
          </div>
        </div>
      ) : (
        <div className={`flex-1 min-h-0 grid ${gridCls} auto-rows-fr gap-2 px-2 pb-2`}>{all.map((t) => renderTile(t))}</div>
      )}

      <CallReactionLayer />
      <div className={overlayMode ? `absolute inset-x-0 bottom-0 z-20 transition-opacity duration-300 ${uiOn ? "" : "opacity-0 pointer-events-none"}` : "contents"}>
      <CallReactionBar onEmoji={sendReaction} onHand={toggleHand} handOn={handUp} />

      {/* Bottom panel: same dark rounded sheet with labelled round buttons as 1-to-1 calls */}
      <div className="shrink-0 bg-wa-panel rounded-t-3xl px-3 pt-4 pb-[calc(18px+env(safe-area-inset-bottom))]">
        <div className="grid grid-cols-3 gap-x-6 gap-y-5 max-w-xs mx-auto justify-items-center">
          <Ctl on={!cameraOn} onClick={toggleCamera} label={cameraOn ? "Video" : "Video off"}>
            {cameraOn ? <Video size={28} /> : <VideoOff size={28} />}
          </Ctl>
          <Ctl on={isMuted} onClick={toggleMute} label={isMuted ? "Unmute" : "Mute"}>
            {isMuted ? <MicOff size={28} /> : <Mic size={28} />}
          </Ctl>
          <Ctl
            on={isScreenSharing}
            onClick={canShare ? toggleScreenShare : () => toast("Screen sharing isn't supported on this device")}
            label={isScreenSharing ? "Stop" : "Share"}
          >
            {isScreenSharing ? <ScreenShareOff size={28} /> : <ScreenShare size={28} />}
          </Ctl>
          <Ctl onClick={() => setShowPeople(true)} label="Add">
            <UserPlus size={28} />
          </Ctl>
          <Ctl onClick={() => setShowPeople(true)} label="People">
            <Users size={28} />
          </Ctl>
          <Ctl danger onClick={leave} label="End">
            <PhoneOff size={30} />
          </Ctl>
        </div>
      </div>

      </div>

      {showPeople && <ParticipantsSheet groupId={groupId} onClose={() => setShowPeople(false)} />}
    </div>
    </>
  );
};

const GroupCallManager = () => (
  <>
    <Incoming />
    <Active />
  </>
);

export default GroupCallManager;
