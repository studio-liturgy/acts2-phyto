// Present from a phone (n133): the remote's connection to the screen room.
// Held at module level (not in a component), so switching tabs on the phone
// keeps the screen connected. Sends the live gathering once per connect (only
// sets the room doesn't already hold), then each live change as it happens,
// and keeps the room up to date as sets, templates and Background change.
//
// The desktop presenter uses the same connection (joinAsPresenter) so the band
// follows a computer too. Whichever device changes the slide last wins: the
// room passes each change on, and it's applied here as if made on this device.

import { create } from "zustand";
import { supabase } from "./supabase";
import { isAdoptedLive, liveChangedAt, useGatheringSections, useLibrary, useLive } from "./store";
import {
  followsRoomLive,
  liveFrom,
  parseMessage,
  plainLive,
  reconnectDelay,
  roomPath,
  splitSet,
  contentHash,
  type RemoteLive,
  type RemoteMeta,
  type RemoteToRoom,
  type RoomSession,
  type RoomToRemote,
} from "./remote-protocol";
import { isLiveNow } from "./live-session";
import { hapticRhythm } from "./haptics";
import { throttleLatest, useVideoTime } from "./video-time";

export type RemoteStatus =
  /** Not started (the Remote button). */
  | "idle"
  /** Connecting, or reconnecting after a drop. */
  | "connecting"
  /** Connected; nothing shows the slides yet (the QR code and link). */
  | "waiting"
  /** At least one screen link or desktop presenter is showing the slides (the
   *  controls). When the last one closes, it goes back to "waiting". */
  | "connected"
  /** The room refused this login (not this account's or group's link). */
  | "denied";

interface RemoteStore {
  status: RemoteStatus;
  /** Screens connected right now (for the phone remote, desktop presenters
   *  count too). */
  screens: number;
  /** Of those, desktop presenters (the phone remote's Disconnect says the
   *  screen keeps following one). */
  presenters: number;
  /** This phone is reconnecting after a drop (the controls stay, marked as
   *  reconnecting). */
  reconnecting: boolean;
  slug: string | null;
  gatheringId: string | null;
  /** How this device joined the room: the phone remote, or the desktop
   *  presenter, which leaves `status` at "idle" (that's the phone's screens). */
  mode: "remote" | "presenter" | null;
  /** In the room right now (false while connecting or reconnecting). */
  online: boolean;
  /** The room's band switch, and the band devices connected. */
  band: { on: boolean; n: number };
  /** Turn the band on or off, for everyone. Nothing while offline. */
  setBand: (on: boolean) => void;
  /** The desktop presenter joins while its gathering is live. */
  joinAsPresenter: (gatheringId: string, slug: string) => void;
  /** Leading the band from this phone with no screen (Present's Band
   *  circle): this phone drives the slides as a presenter does, and the
   *  band goes on as soon as it's in the room. */
  leading: boolean;
  leadBand: (gatheringId: string, slug: string) => void;
  /** Stop leading: the band goes off (everyone following is disconnected)
   *  and this phone leaves the room. */
  endBand: () => void;
  start: (gatheringId: string, slug: string) => void;
  /** Disconnect: the screens go back to "Looking for remote...". */
  stop: () => void;
}

let ws: WebSocket | null = null;
let attempts = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let unsubs: (() => void)[] = [];
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectingTimer: ReturnType<typeof setTimeout> | null = null;
/** When the gathering was first seen ended (see syncDeck). */
let endedSince: number | null = null;
let endedCheck: ReturnType<typeof setTimeout> | null = null;
const ENDED_GRACE_MS = 8000;
/** The last "pong" from the room: a socket iOS froze in the background can
 *  still read as open, so coming back checks it answers. */
let lastPong = 0;
let screensGoneTimer: ReturnType<typeof setTimeout> | null = null;
/** What the room holds: set id -> content hash. */
let roomHas: Record<string, string> = {};
/** What other drivers sent since: the same set needn't go again. */
let roomHeld: Record<string, string> = {};
let lastMeta = "";
/** The live state as the room has it, as far as this device knows. */
let lastLive = "";
let lastSession = "";
/** Live changes sent whose receipt isn't back yet. One from another driver
 *  that arrives meanwhile was made before them, so they win. */
let unconfirmed = 0;
let sentAt = 0;
/** A receipt this late was lost: listen to the others again. */
const RECEIPT_MS = 3000;
/** Connected to this room before, since starting. */
let joinedBefore = false;
/** The live slide changed on this device while disconnected. */
let changedOffline = false;
/** A live slide from another driver that this device doesn't hold yet. */
let waitingLive: RemoteLive | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
const SETTLE_MS = 400;

const NO_BAND = { on: false, n: 0 };
/** Leading the band: turn it on once this phone is in the room. */
let bandOnArrival = false;

/** This window, as the room's live changes name it: browser, then window. */
let windowName = "";
function me(): string {
  if (windowName) return windowName;
  const random = () => Math.random().toString(36).slice(2, 10);
  let browser = "";
  try {
    browser = localStorage.getItem("phyto.room.browser") ?? "";
    if (!browser) localStorage.setItem("phyto.room.browser", (browser = random()));
  } catch {}
  windowName = `${browser || random()}.${random()}`;
  return windowName;
}
/** Set objects already hashed (the store hands over the same object until a
 *  set changes, so most syncs skip the stringify). */
const hashed = new WeakMap<object, string>();

function sendMsg(m: RemoteToRoom) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
}

/** A few times a second, like the screen link's reports. */
const sendVideoTime = throttleLatest(
  (t: { slideId: string | null; current: number; duration: number }) =>
    sendMsg({ t: "vtime", slideId: t.slideId, current: t.current, duration: t.duration }),
  300,
);

/** The gathering's set ids, as this device has them. */
function setIdsNow(): string[] {
  const gid = useRemote.getState().gatheringId;
  return (gid && useLibrary.getState().gatherings[gid]?.setIds) || [];
}

/** This device's live state, for the room. The desktop can also present a set
 *  outside the gathering, which the room doesn't hold: nothing is live there. */
function myLive(): RemoteLive {
  const live = plainLive(useLive.getState());
  if (
    useRemote.getState().mode === "presenter" &&
    live.setId !== null &&
    !setIdsNow().includes(live.setId)
  ) {
    return { ...live, setId: null, slideId: null, slideOcc: 0 };
  }
  return live;
}

function sessionNow(): RoomSession | null {
  const gid = useRemote.getState().gatheringId;
  const g = gid ? useLibrary.getState().gatherings[gid] : null;
  return g ? { gatheringId: g.id, startedAt: g.live_started_at ?? 0 } : null;
}

/** Put another driver's live change on this device. One for a slide that
 *  hasn't synced here yet waits for it, rather than showing nothing. */
function followLive(live: RemoteLive) {
  const next = plainLive(live);
  lastLive = JSON.stringify(next);
  waitingLive = null;
  if (next.setId !== null) {
    const set = useLibrary.getState().sets[next.setId];
    if (!set?.slides.some((s) => s.id === next.slideId)) {
      waitingLive = next;
      return;
    }
  }
  if (JSON.stringify(myLive()) !== lastLive) useLive.getState().setLive(next);
}

/** Send whatever about the gathering changed since the room last heard. */
function syncDeck() {
  const gid = useRemote.getState().gatheringId;
  const lib = useLibrary.getState();
  const g = gid ? lib.gatherings[gid] : null;
  // The session ended: the remote disconnects and the screens go back to
  // waiting. Only once it has stayed ended for a few seconds: a sync pass or
  // a reload can hand over a stale copy for a moment, and that used to cut
  // the remote off at random while the phone was busy elsewhere. A gathering
  // missing from the library (another workspace showing) never disconnects.
  const ended = !!g && g.is_live !== null && !isLiveNow(g);
  if (ended) {
    endedSince ??= Date.now();
    if (Date.now() - endedSince >= ENDED_GRACE_MS) {
      // The band goes off with the session.
      const session = sessionNow();
      if (session) sendMsg({ t: "band", on: false, session });
      useRemote.getState().stop();
      return;
    }
    if (!endedCheck) {
      endedCheck = setTimeout(() => {
        endedCheck = null;
        syncDeck();
      }, ENDED_GRACE_MS);
    }
    return;
  }
  endedSince = null;
  if (!g || !useRemote.getState().online) return;
  const session = sessionNow();
  if (session && JSON.stringify(session) !== lastSession) {
    lastSession = JSON.stringify(session);
    sendMsg({ t: "session", session });
  }
  if (waitingLive) followLive(waitingLive);
  // The desktop joins for every live gathering, watched or not, so it only
  // sends the sets (megabytes, with pictures) once something follows them.
  const { mode, band, screens } = useRemote.getState();
  if (mode === "presenter" && !band.on && screens === 0) return;
  const meta: RemoteMeta = {
    gatheringId: g.id,
    setIds: g.setIds,
    songTemplate: lib.songTemplate,
    scriptureTemplate: lib.scriptureTemplate,
    background: lib.background,
    fadeMs: lib.fadeMs,
    // For the band's chord charts: each song in this gathering's order.
    arranged: useGatheringSections.getState().arranged[g.id] ?? {},
    hidden: useGatheringSections.getState().hidden[g.id] ?? {},
    lead: useGatheringSections.getState().lead[g.id] ?? {},
  };
  const metaJson = JSON.stringify(meta);
  if (metaJson !== lastMeta) {
    lastMeta = metaJson;
    sendMsg({ t: "meta", meta });
  }
  for (const id of new Set(g.setIds)) {
    const d = lib.sets[id];
    if (!d) continue;
    let v = hashed.get(d);
    if (!v) {
      v = contentHash(JSON.stringify(d));
      hashed.set(d, v);
    }
    if (roomHas[id] === v) continue;
    if (roomHeld[id] === v) {
      roomHas[id] = v;
      continue;
    }
    for (const p of splitSet(d)) sendMsg(p);
    roomHas[id] = v;
  }
}

function scheduleSync() {
  if (syncTimer) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncDeck();
  }, 300);
}

function syncLive(force = false) {
  const live = myLive();
  const json = JSON.stringify(live);
  if (!force && json === lastLive) return;
  if (!useRemote.getState().online) {
    changedOffline = true;
    return;
  }
  lastLive = json;
  waitingLive = null;
  unconfirmed++;
  sentAt = Date.now();
  sendMsg({ t: "live", live, by: me() });
}

/** A change from another window of this browser: that window sends it if it's
 *  in the room as well, so this one only sends what's still missing. */
function settleLive() {
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    if (!waitingLive) syncLive();
  }, SETTLE_MS);
}

/** A live change from the room. */
function onRoomLive(live: RemoteLive, by: string | undefined) {
  const from = liveFrom(by, me());
  if (from === "me") {
    unconfirmed = Math.max(0, unconfirmed - 1);
  } else if (unconfirmed > 0 && Date.now() - sentAt < RECEIPT_MS) {
    return;
  } else if (from === "browser") {
    lastLive = JSON.stringify(plainLive(live));
    settleLive();
  } else followLive(live);
}

function stopTimers() {
  if (retryTimer) clearTimeout(retryTimer);
  if (pingTimer) clearInterval(pingTimer);
  if (syncTimer) clearTimeout(syncTimer);
  if (settleTimer) clearTimeout(settleTimer);
  retryTimer = pingTimer = syncTimer = settleTimer = null;
}

function connect() {
  const { slug } = useRemote.getState();
  if (!slug || typeof window === "undefined") return;
  stopTimers();
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const sock = new WebSocket(`${proto}//${window.location.host}${roomPath(slug, "remote")}`);
  ws = sock;
  if (useRemote.getState().mode === "remote") {
    useRemote.setState((s) => ({ status: s.status === "connected" ? s.status : "connecting" }));
  }
  sock.onopen = async () => {
    const { data } = await supabase.auth.getSession();
    if (ws !== sock) return;
    sendMsg({
      t: "auth",
      token: data.session?.access_token ?? "",
      ...(useRemote.getState().mode === "presenter" ? { presenter: true } : {}),
    });
  };
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    if (e.data === "pong") {
      lastPong = Date.now();
      return;
    }
    const m = parseMessage<RoomToRemote>(e.data);
    if (!m) return;
    if (m.t === "auth") {
      if (!m.ok) {
        // The presenter has no "denied" page: it just isn't in the room.
        if (useRemote.getState().mode === "presenter") leaveRoom();
        else useRemote.setState({ status: "denied", mode: null });
        return;
      }
      attempts = 0;
      pingTimer = setInterval(
        () => sock.readyState === WebSocket.OPEN && sock.send("ping"),
        25_000,
      );
    } else if (m.t === "have") {
      roomHas = { ...m.sets };
      roomHeld = {};
      lastMeta = lastSession = "";
      unconfirmed = 0;
      if (reconnectingTimer) clearTimeout(reconnectingTimer);
      reconnectingTimer = null;
      useRemote.setState({ reconnecting: false, online: true });
      if (bandOnArrival) {
        bandOnArrival = false;
        useRemote.getState().setBand(true);
      }
      syncDeck();
      const follow = followsRoomLive({
        room: m.live,
        setIds: setIdsNow(),
        reconnect: joinedBefore,
        changedHere: changedOffline,
        localSetId: useLive.getState().setId,
        localAt: liveChangedAt(),
      });
      joinedBefore = true;
      changedOffline = false;
      if (follow && m.live) followLive(m.live.live);
      else syncLive(true);
    } else if (m.t === "held") {
      roomHeld[m.id] = m.v;
    } else if (m.t === "live") {
      onRoomLive(m.live, m.by);
    } else if (m.t === "band") {
      useRemote.setState({ band: { on: m.on, n: m.n } });
      if (m.on) scheduleSync();
    } else if (m.t === "screens" && useRemote.getState().mode === "presenter") {
      useRemote.setState({ screens: m.n });
      if (m.n > 0) scheduleSync();
    } else if (m.t === "screens") {
      // The last screen closed: back to the link page, unless it's only a
      // blip (the screen reconnecting) that comes back within a few seconds.
      if (screensGoneTimer) clearTimeout(screensGoneTimer);
      screensGoneTimer = null;
      // A desktop presenter shows the slides itself (and its Output window),
      // so the phone needs no screen link to control them.
      const showing = m.n + (m.presenters ?? 0);
      useRemote.setState({ presenters: m.presenters ?? 0 });
      if (showing > 0) {
        // A screen joining a remote that had none: the connect rhythm.
        if (useRemote.getState().status !== "connected") hapticRhythm("connect");
        useRemote.setState({ screens: showing, status: "connected" });
      } else if (useRemote.getState().status === "connected") {
        useRemote.setState({ screens: 0 });
        screensGoneTimer = setTimeout(() => {
          screensGoneTimer = null;
          if (useRemote.getState().screens === 0 && useRemote.getState().status === "connected") {
            hapticRhythm("disconnect");
            useRemote.setState({ status: "waiting" });
          }
        }, 4000);
      } else {
        useRemote.setState({ screens: 0, status: "waiting" });
      }
    } else if (m.t === "vtime") {
      // On desktop, Stage Output reports the time itself.
      if (useRemote.getState().mode === "presenter") return;
      useVideoTime.setState({ slideId: m.slideId, current: m.current, duration: m.duration });
    } else if (m.t === "ended") {
      const live = useLive.getState();
      if (live.videoCmd?.nonce === m.nonce && !live.videoEnded) live.videoFinished();
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    stopTimers();
    useRemote.setState({ online: false });
    const s = useRemote.getState();
    if (!s.mode) return;
    // A quick reconnect (the usual case) never shows "Reconnecting".
    if (!reconnectingTimer) {
      reconnectingTimer = setTimeout(() => useRemote.setState({ reconnecting: true }), 2500);
    }
    // First retry almost at once, then back off.
    const wait = attempts === 0 ? 250 : reconnectDelay(attempts - 1);
    attempts++;
    retryTimer = setTimeout(connect, wait);
  };
}

function onVisible() {
  if (document.visibilityState !== "visible") return;
  if (!useRemote.getState().mode) return;
  // Back from a lock or another app: iOS dropped the socket, so reconnect at
  // once. One that still reads as open must answer a ping within 3 s, or it's
  // replaced (it went quiet in the background without closing).
  if (!ws) {
    connect();
    return;
  }
  const sock = ws;
  const asked = Date.now();
  try {
    sock.send("ping");
  } catch {}
  setTimeout(() => {
    if (ws !== sock || lastPong >= asked) return;
    ws = null;
    try {
      sock.close();
    } catch {}
    connect();
  }, 3000);
}

/** Close the connection and forget the room. `goodbye` goes out first. */
function leaveRoom(goodbye: RemoteToRoom[] = []) {
  const sock = ws;
  ws = null;
  stopTimers();
  if (reconnectingTimer) clearTimeout(reconnectingTimer);
  if (screensGoneTimer) clearTimeout(screensGoneTimer);
  reconnectingTimer = screensGoneTimer = null;
  if (endedCheck) clearTimeout(endedCheck);
  endedCheck = null;
  endedSince = null;
  waitingLive = null;
  unsubs.forEach((u) => u());
  unsubs = [];
  if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
  if (sock) {
    try {
      if (sock.readyState === WebSocket.OPEN) {
        for (const m of goodbye) sock.send(JSON.stringify(m));
      }
      sock.close(1000, "Disconnected");
    } catch {}
  }
  bandOnArrival = false;
  useRemote.setState({
    status: "idle",
    screens: 0,
    presenters: 0,
    reconnecting: false,
    mode: null,
    online: false,
    band: NO_BAND,
    leading: false,
  });
}

/** Join a room, fresh. */
function enterRoom(mode: "remote" | "presenter", gatheringId: string, slug: string) {
  roomHas = {};
  roomHeld = {};
  lastMeta = lastLive = lastSession = "";
  attempts = unconfirmed = 0;
  joinedBefore = changedOffline = false;
  useRemote.setState({
    status: mode === "remote" ? "connecting" : "idle",
    screens: 0,
    presenters: 0,
    reconnecting: false,
    slug,
    gatheringId,
    mode,
    online: false,
    band: NO_BAND,
  });
  unsubs = [
    useLibrary.subscribe(scheduleSync),
    useGatheringSections.subscribe(scheduleSync),
    useLive.subscribe(() => (isAdoptedLive() ? settleLive() : syncLive())),
    // The desktop's Stage Output playing a video: where it is, so band phones
    // play along in step (and a phone remote's playbar follows it).
    useVideoTime.subscribe((t) => {
      if (useRemote.getState().mode === "presenter") sendVideoTime(t);
    }),
  ];
  document.addEventListener("visibilitychange", onVisible);
  connect();
}

export const useRemote = create<RemoteStore>((set, get) => ({
  status: "idle",
  screens: 0,
  presenters: 0,
  reconnecting: false,
  slug: null,
  gatheringId: null,
  mode: null,
  online: false,
  band: NO_BAND,
  setBand: (on) => {
    const session = sessionNow();
    if (get().online && session) sendMsg({ t: "band", on, session });
  },
  leading: false,
  leadBand: (gatheringId, slug) => {
    if (get().mode === "remote") return;
    // A slide left live on this phone from another gathering must not reach
    // the band: start from nothing.
    const live = useLive.getState();
    const g = useLibrary.getState().gatherings[gatheringId];
    if (live.setId && !g?.setIds.includes(live.setId)) {
      live.setLive({ setId: null, slideId: null, slideOcc: 0, blackout: false, clear: false });
    }
    get().joinAsPresenter(gatheringId, slug);
    set({ leading: true });
    if (get().online) get().setBand(true);
    else bandOnArrival = true;
  },
  endBand: () => {
    const session = sessionNow();
    leaveRoom(session ? [{ t: "band", on: false, session }] : []);
  },
  joinAsPresenter: (gatheringId, slug) => {
    const s = get();
    if (s.mode === "remote") return;
    if (s.mode === "presenter" && s.slug === slug) {
      if (s.gatheringId === gatheringId) return;
      set({ gatheringId });
      scheduleSync();
      return;
    }
    // Another workspace's room: the one left behind keeps what it shows.
    leaveRoom();
    enterRoom("presenter", gatheringId, slug);
  },
  start: (gatheringId, slug) => {
    if (get().mode === "remote" && get().slug === slug) {
      set({ gatheringId });
      scheduleSync();
      return;
    }
    if (get().mode === "presenter") leaveRoom();
    else get().stop();
    // A slide left live on this phone from another gathering (or long ago)
    // must not appear on the screen: start from nothing.
    const live = useLive.getState();
    const g = useLibrary.getState().gatherings[gatheringId];
    if (live.setId && !g?.setIds.includes(live.setId)) {
      live.setLive({ setId: null, slideId: null, slideOcc: 0, blackout: false, clear: false });
    }
    enterRoom("remote", gatheringId, slug);
  },
  stop: () => {
    const wasConnected = get().status === "connected";
    leaveRoom([{ t: "reset" }]);
    if (wasConnected) hapticRhythm("disconnect");
  },
}));
