// While a call is going on (1-to-1 or group), nothing else in the app may make sound: a reel, a status, a video, a
// voice note or a post song that starts is paused at once, so it never mixes with the call's voices.
// The call's own sound (elements marked data-call-media / id call-remote-*) is never touched.
import { useCallStore } from "../store/useCallStore";
import { useGroupCallStore } from "../store/useGroupCallStore";

const inCall = () => {
  const one = useCallStore.getState().callStatus;
  return one === "in-call" || one === "calling" || useGroupCallStore.getState().status !== "idle";
};
const isCallMedia = (el) => !!el.closest?.("[data-call-media]") || /^call-remote/.test(el.id || "") || el.hasAttribute?.("data-call-media");

let installed = false;
export function installMediaGuard() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  // 'play' does not bubble, but it can be caught on the way down
  document.addEventListener(
    "play",
    (e) => {
      const el = e.target;
      if (!(el instanceof HTMLMediaElement)) return;
      if (el.muted || el.volume === 0 || isCallMedia(el)) return;
      if (inCall()) el.pause();
    },
    true
  );
  // a call that starts while something is already playing silences it too
  const hush = () => {
    if (!inCall()) return;
    document.querySelectorAll("audio, video").forEach((el) => {
      if (!el.paused && !el.muted && !isCallMedia(el)) el.pause();
    });
  };
  useCallStore.subscribe(hush);
  useGroupCallStore.subscribe(hush);
}
