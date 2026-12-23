import { create } from "zustand";
import { clearChatCache } from "../lib/chatCache";
import { axiosInstance } from "../lib/axios.js";
import toast from "react-hot-toast";
import { io } from "socket.io-client";
import { useChatStore } from "./useChatStore";
import { useCallStore } from "./useCallStore";
import { useGroupCallStore } from "./useGroupCallStore";
import {
  canSaveLogin,
  getSavedLogin,
  saveLogin,
  clearSavedLogin,
  isNeverSave,
  setNeverSave,
  markSignedOut,
  wasSignedOut,
} from "../lib/savedLogin";

// True while the app is quietly signing back in with the saved login. The socket's
// "unauthorized" handler must not sign the person out during that moment.
let silentBusy = false;
// Email + password typed on the login screen, kept in memory only while the
// two-step code is being entered, so "Save password?" can be offered afterwards.
let pendingCreds = null;

const BASE_URL = import.meta.env.MODE === "development" ? "http://localhost:5001" : "/";

// Last signed-in user, remembered on this device. Lets the app open straight
// into the chat list (instead of a spinner while a sleeping server wakes up)
// and verify the session in the background. Wiped on logout (clearChatCache
// removes every "talkies-cache-*" key) and whenever the server says the
// session is no longer valid.
const AUTH_CACHE_KEY = "talkies-cache-auth";
const readCachedAuth = () => {
  try {
    return JSON.parse(localStorage.getItem(AUTH_CACHE_KEY) || "null");
  } catch {
    return null;
  }
};
const cachedAuthUser = readCachedAuth();

export const useAuthStore = create((set, get) => ({
  authUser: cachedAuthUser,
  isSigningUp: false,
  isLoggingIn: false,
  pendingTwoFactor: null, // { ticket } while waiting for the 6-digit code
  isUpdatingProfile: false,
  isCheckingAuth: !cachedAuthUser,
  onlineUsers: [],
  socket: null,
  savePrompt: null, // { email, password, update } while the "Save password?" popup is showing

  // Ask "Save password?" after a successful sign-in (Android app only; browsers have their own).
  offerSavePassword: async (creds) => {
    try {
      const email = (creds?.email || "").trim();
      if (!email || !creds?.password || !canSaveLogin() || isNeverSave(email)) return;
      const saved = await getSavedLogin();
      const same = saved && saved.email.toLowerCase() === email.toLowerCase();
      if (same && saved.password === creds.password) return; // already saved
      set({ savePrompt: { email, password: creds.password, update: !!same } });
    } catch {
      // the popup is a convenience only
    }
  },
  confirmSavePassword: async () => {
    const p = get().savePrompt;
    set({ savePrompt: null });
    if (!p) return;
    const ok = await saveLogin(p.email, p.password);
    toast[ok ? "success" : "error"](ok ? "Password saved" : "Couldn't save the password");
  },
  dismissSavePassword: (never) => {
    const p = get().savePrompt;
    set({ savePrompt: null });
    if (never && p) setNeverSave(p.email);
  },

  // Session ended (cookie lost/expired) but this phone has a saved login: sign in again
  // quietly instead of showing the login screen. Not after an explicit "Log out".
  silentRelogin: async () => {
    if (silentBusy || wasSignedOut()) return false;
    const saved = await getSavedLogin();
    if (!saved) return false;
    silentBusy = true;
    try {
      const ok = await get().login(saved, { silent: true });
      if (ok && get().authUser) {
        get().disconnectSocket();
        get().connectSocket();
        return true;
      }
      return false;
    } finally {
      silentBusy = false;
    }
  },

  checkAuth: async () => {
    // Known user from last time: connect the realtime socket right away,
    // in parallel with verifying the session.
    if (get().authUser) get().connectSocket();
    try {
      const res = await axiosInstance.get("/auth/check");

      set({ authUser: res.data });
      get().connectSocket();
    } catch (error) {
      console.log("Error in checkAuth:", error);
      const status = error.response?.status;
      // A real "not signed in" answer: if the phone has a saved login, quietly sign in again.
      if (status === 401 || status === 404) {
        if (await get().silentRelogin()) return;
      }
      // Only a real "not signed in" answer signs the person out. A slow/asleep
      // server or no network must not kick them out of a cached session.
      if (!get().authUser || status === 401 || status === 404) {
        set({ authUser: null });
        get().disconnectSocket();
      }
    } finally {
      set({ isCheckingAuth: false });
    }
  },

  signup: async (data) => {
    set({ isSigningUp: true });
    try {
      const res = await axiosInstance.post("/auth/signup", data);
      markSignedOut(false);
      set({ authUser: res.data });
      toast.success("Account created successfully");
      get().connectSocket();
      get().offerSavePassword(data);
    } catch (error) {
      toast.error(error.response?.data?.message || "Couldn't create the account. Check your connection and try again.");
    } finally {
      set({ isSigningUp: false });
    }
  },

  login: async (data, { silent = false } = {}) => {
    set({ isLoggingIn: true });
    try {
      const res = await axiosInstance.post("/auth/login", data);
      if (res.data?.twoFactorRequired) {
        // Password was right — now ask for the authenticator code.
        if (!silent) pendingCreds = { email: data.email, password: data.password };
        set({ pendingTwoFactor: { ticket: res.data.ticket } });
        return true;
      }
      markSignedOut(false);
      set({ authUser: res.data });
      if (!silent) {
        toast.success("Logged in successfully");
        get().offerSavePassword(data); // popup appears after the chat list is already open
      }

      get().connectSocket();
      return true;
    } catch (error) {
      const d = error.response?.data;
      if (silent) {
        // The saved password no longer works (changed elsewhere): forget it so the person is asked again.
        if (error.response?.status === 400) clearSavedLogin();
        return false;
      }
      // Deleted less than 30 days ago: offer to bring everything back.
      if (d?.restorable && d.restoreToken) {
        const yes = window.confirm(`${d.message}\n\nRestore this account with all your chats, groups and media?`);
        if (yes) {
          try {
            const r = await axiosInstance.post("/auth/restore", { restoreToken: d.restoreToken });
            set({ authUser: r.data });
            toast.success("Welcome back - your account is restored");
            get().connectSocket();
            return true;
          } catch (err) {
            toast.error(err.response?.data?.message || "Couldn't restore the account");
            return false;
          }
        }
        return false;
      }
      toast.error(d?.message || "Couldn't sign in");
      return false;
    } finally {
      set({ isLoggingIn: false });
    }
  },

  // Step 2 of sign-in when two-step verification is on.
  verifyTwoFactor: async (code) => {
    const pending = get().pendingTwoFactor;
    if (!pending) return false;
    set({ isLoggingIn: true });
    try {
      const res = await axiosInstance.post("/auth/login/2fa", { ticket: pending.ticket, code });
      markSignedOut(false);
      set({ authUser: res.data, pendingTwoFactor: null });
      toast.success("Logged in successfully");
      get().connectSocket();
      if (pendingCreds) get().offerSavePassword(pendingCreds);
      pendingCreds = null;
      return true;
    } catch (error) {
      const msg = error.response?.data?.message || "Couldn't verify the code";
      toast.error(msg);
      if (error.response?.status === 400 && /timed out/i.test(msg)) set({ pendingTwoFactor: null });
      return false;
    } finally {
      set({ isLoggingIn: false });
    }
  },
  cancelTwoFactor: () => {
    pendingCreds = null;
    set({ pendingTwoFactor: null });
  },

  logout: async () => {
    if (window.Capacitor?.isNativePlatform?.()) await import("../lib/nativePush").then((m) => m.unregisterNativePush()).catch(() => {});
    try {
      await axiosInstance.post("/auth/logout");
      markSignedOut(true); // an explicit Log out is respected: no silent sign-in until the next login
      clearChatCache();
      set({ authUser: null, savePrompt: null });
      toast.success("Logged out successfully");
      get().disconnectSocket();
    } catch (error) {
      toast.error(error.response.data.message);
    }
  },

  updateProfile: async (data) => {
    set({ isUpdatingProfile: true });
    try {
      const res = await axiosInstance.put("/auth/update-profile", data);
      set({ authUser: res.data });
      toast.success("Profile updated successfully");
    } catch (error) {
      console.log("error in update profile:", error);
      toast.error(error.response.data.message);
    } finally {
      set({ isUpdatingProfile: false });
    }
  },

  connectSocket: () => {
    const { authUser } = get();
    if (!authUser || get().socket) return; // socket.io reconnects by itself — never open a second one

    const socket = io(BASE_URL, {
      withCredentials: true, // the signed login cookie is what proves who you are
      // WebSocket straight away (polling only as a fallback): skips the slow
      // HTTP-polling handshake + upgrade, so realtime is up much sooner.
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
    });
    socket.connect();

    set({ socket: socket });

    // The server only accepts sockets that carry a valid login cookie. If it
    // says no, find out whether the session really ended (-> signed out) or
    // the cookie just didn't ride along this time (-> retry once).
    let authRetried = false;
    socket.on("connect", () => {
      authRetried = false;
    });
    socket.on("connect_error", async (err) => {
      if (err?.message !== "unauthorized") return;
      if (silentBusy) return; // quietly signing in again right now; the socket is rebuilt after it
      try {
        await axiosInstance.get("/auth/check");
        if (!authRetried) {
          authRetried = true;
          setTimeout(() => socket.connect(), 1000);
        }
      } catch (error) {
        const status = error.response?.status;
        if (status === 401 || status === 404) {
          get().disconnectSocket();
          set({ authUser: null });
        }
      }
    });

    // Another device used "Log out of all devices" / changed the password / the
    // account was deleted: re-check this device's login (valid -> reconnects, else signed out).
    socket.on("forceLogout", () => {
      get().disconnectSocket();
      get().checkAuth();
    });

    socket.on("getOnlineUsers", (userIds) => {
      set({ onlineUsers: userIds });
    });

    // The owner changed someone's photo / name / about: show it at once (chat list, open chat, and my own profile if it is me)
    socket.on("profileChanged", (p) => {
      if (!p?.userId) return;
      const patch = { fullName: p.fullName, about: p.about, profilePic: p.profilePic };
      const authUser = get().authUser;
      if (authUser && String(authUser._id) === String(p.userId)) set({ authUser: { ...authUser, ...patch } });
      useChatStore.setState((s) => ({
        users: (s.users || []).map((u) => (String(u._id) === String(p.userId) ? { ...u, ...patch } : u)),
        selectedUser: s.selectedUser && String(s.selectedUser._id) === String(p.userId) ? { ...s.selectedUser, ...patch } : s.selectedUser,
      }));
    });

    // Fires on the very first connect AND every automatic reconnect after a
    // dropped connection. Any messages sent while disconnected never arrived
    // via socket, so silently resync the sidebar and the open conversation —
    // otherwise they'd only show up once the user manually switches chats.
    socket.on("connect", () => {
      // tell the server whether the app is on screen right now (others see "online" only while it is)
      socket.emit("appActive", { active: document.visibilityState === "visible" });
      useChatStore.getState().getUsers();
      useChatStore.getState().getGroups();
      const selectedChat = useChatStore.getState().selectedChat;
      if (selectedChat) {
        useChatStore.getState().getMessages();
      }
      useChatStore.getState().retryFailed?.();
    });

    // Wire up chat-related socket listeners (messages, typing, groups) once
    useChatStore.getState().subscribeToSocket();
    useCallStore.getState().subscribeToCallSocket();
    useGroupCallStore.getState().subscribeToSocket();

    // Mobile browsers pause/throttle JS timers (including Socket.IO's own
    // reconnection backoff) while a tab is backgrounded, to save battery.
    // Coming back to a stale, still-disconnected socket that's quietly
    // waiting on a throttled timer — rather than reconnecting immediately —
    // is very likely why calls/messages sometimes don't arrive even though
    // the person is "online": their tab was backgrounded, the connection
    // died, and nothing nudged it to reconnect the moment they came back.
    // Force an immediate reconnect attempt as soon as the tab is visible
    // again, instead of waiting on that backoff timer to catch up.
    let lastListSync = 0;
    let lastChatSync = 0;
    let lastResume = 0;
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      // on screen = online, minimised = not online (last seen starts now)
      if (socket.connected) socket.emit("appActive", { active: document.visibilityState === "visible" });
    });
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible" || !socket) return;
      // "visibilitychange" and "focus" fire together when you come back: handle it once.
      const now = Date.now();
      if (now - lastResume < 800) return;
      lastResume = now;
      const away = hiddenAt ? now - hiddenAt : 0;
      // Back in the app: bring the chat list (latest messages, ticks, unread counts) up to date right away.
      if (now - lastListSync > 4000) {
        lastListSync = now;
        useChatStore.getState().getUsers();
        useChatStore.getState().getGroups();
      }
      // ...and the chat that is open, straight away (don't wait for the connection check below), plus any
      // message that was still waiting to be sent. Skipped for a quick glance away.
      if (away > 2500 && now - lastChatSync > 3000) {
        lastChatSync = now;
        if (useChatStore.getState().selectedChat) useChatStore.getState().getMessages();
      }
      useChatStore.getState().retryFailed?.();
      if (!socket.connected) {
        socket.connect();
        return;
      }
      // Looks connected — but after a signal drop it can be a dead ("zombie") link that
      // swallows incoming calls and messages. Probe it; if the server doesn't answer
      // within 2.5 s, rebuild the connection right now.
      let answered = false;
      // A call that is still ringing for us (we left the app and came back) is handed over again.
      socket.emit("syncCalls");
      socket.volatile.emit("clientPing", () => {
        answered = true;
      });
      setTimeout(() => {
        if (!answered && socket.connected) {
          socket.disconnect();
          socket.connect();
        }
      }, 1500);
    };
    window.addEventListener("online", () => {
      if (socket && !socket.connected) socket.connect();
      else handleVisibilityChange();
    });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleVisibilityChange);
  },
  disconnectSocket: () => {
    useChatStore.getState().unsubscribeFromSocket();
    useCallStore.getState().unsubscribeFromCallSocket();
    useCallStore.getState().resetCall();
    useGroupCallStore.getState().unsubscribeFromSocket();
    get().socket?.disconnect();
    set({ socket: null });
  },
}));

// Keep the on-device copy of the signed-in user current (login, profile edit,
// archive changes…) from one place.
useAuthStore.subscribe((state, prev) => {
  if (state.authUser === prev.authUser) return;
  try {
    if (state.authUser) localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify(state.authUser));
    else localStorage.removeItem(AUTH_CACHE_KEY);
  } catch {
    // storage unavailable — caching is only an optimisation
  }
});
