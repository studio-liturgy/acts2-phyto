import { useCallback, useEffect, useRef, useState } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { VideoClock } from "@/lib/video-time";
import {
  BAND_OFF_CODE,
  PartsBuffer,
  parseMessage,
  reconnectDelay,
  roomPath,
  type RemoteLive,
  type RemoteMeta,
  type RoomToScreen,
  type ScreenToRoom,
} from "@/lib/remote-protocol";
import type { Set as PhytoSet } from "@/lib/types";

export interface RoomFeed {
  /** The gathering being presented, or null while no remote is sending. */
  meta: RemoteMeta | null;
  sets: Record<string, PhytoSet>;
  live: RemoteLive | null;
  /** The socket is open (false while reconnecting). */
  connected: boolean;
  /** The room refused this band socket, or cut it off: the band is off. It
   *  asks again now and then, so the page picks up when it's turned on. */
  off: boolean;
  /** Where the live video is, as whatever plays it with sound last said, and
   *  when that came (ms). A store, not state: it changes a few times a
   *  second, and only a playing video needs it. */
  videoClock: StoreApi<VideoClock | null>;
  /** Send to the room while connected (the screen's video reports); dropped
   *  while reconnecting. */
  send: (m: ScreenToRoom) => void;
}

/** Between asks while the band is off, only while the page is showing. */
const BAND_OFF_RETRY_MS = 10_000;

/**
 * Watch a share link's room: the gathering, its sets and the live slide,
 * replayed on connect and streamed as they change. The one connection the TV
 * screen (routes/screen.$slug.tsx, role "screen") and the band link
 * (routes/band.$slug.tsx, role "band", which never counts as a screen) both
 * follow. Reconnects on its own, and at once when the page comes back from
 * sleep; the last state stays up meanwhile. On reconnect it tells the room
 * which sets it still holds, so only what changed comes again. Live changes
 * carry a sequence number, so an older one never replaces a newer one.
 */
export function useRoomFeed(slug: string, role: "band" | "screen" = "band"): RoomFeed {
  const [meta, setMeta] = useState<RemoteMeta | null>(null);
  const [sets, setSets] = useState<Record<string, PhytoSet>>({});
  const [live, setLive] = useState<RemoteLive | null>(null);
  const [connected, setConnected] = useState(false);
  const [off, setOff] = useState(false);
  const sockRef = useRef<WebSocket | null>(null);
  const [videoClock] = useState(() => createStore<VideoClock | null>(() => null));

  useEffect(() => {
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;
    let lastSeq = 0;
    const parts = new PartsBuffer();
    // The version of every set held in full, sent back on reconnect.
    let held: Record<string, string> = {};
    const clearAll = () => {
      parts.clear();
      held = {};
      lastSeq = 0;
      setMeta(null);
      setSets({});
      setLive(null);
    };
    let bandOff = false;
    // Nothing of the gathering stays up once the band is off.
    const turnOff = () => {
      bandOff = true;
      clearAll();
      setOff(true);
    };
    const open = () => {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const s = new WebSocket(`${proto}//${window.location.host}${roomPath(slug, role, held)}`);
      sockRef.current = s;
      s.onopen = () => {
        attempts = 0;
        lastSeq = 0;
        setConnected(true);
        ping = setInterval(() => s.readyState === WebSocket.OPEN && s.send("ping"), 25_000);
      };
      s.onmessage = (e) => {
        const m = parseMessage<RoomToScreen>(e.data);
        if (!m) return;
        if (m.t === "off") {
          turnOff();
          s.close();
        } else if (m.t === "hello") {
          bandOff = false;
          setOff(false);
          parts.clear();
          if (m.empty) clearAll();
        } else if (m.t === "reset") {
          clearAll();
        } else if (m.t === "meta") {
          setMeta(m.meta);
        } else if (m.t === "part") {
          const done = parts.add(m);
          if (done) {
            held = { ...held, [done.id]: m.v };
            setSets((prev) => ({ ...prev, [done.id]: done }));
          }
        } else if (m.t === "vtime") {
          videoClock.setState({ slideId: m.slideId, current: m.current, at: Date.now() });
        } else if (m.t === "live") {
          if (m.seq < lastSeq) return;
          lastSeq = m.seq;
          setLive(m.live);
        }
      };
      s.onclose = (e) => {
        if (ping) clearInterval(ping);
        ping = null;
        if (sockRef.current === s) sockRef.current = null;
        setConnected(false);
        if (stopped) return;
        if (e?.code === BAND_OFF_CODE) turnOff();
        const again = () => {
          // Hidden while off: coming back asks at once (onVisible).
          if (bandOff && document.visibilityState === "hidden") return;
          open();
        };
        timer = setTimeout(again, bandOff ? BAND_OFF_RETRY_MS : reconnectDelay(attempts++));
      };
    };
    open();
    // Back from sleep: reconnect at once rather than waiting out the delay.
    const onVisible = () => {
      if (document.visibilityState !== "visible" || sockRef.current) return;
      if (timer) clearTimeout(timer);
      open();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) clearTimeout(timer);
      if (ping) clearInterval(ping);
      sockRef.current?.close(1000);
      sockRef.current = null;
    };
  }, [slug, role, videoClock]);

  const send = useCallback((m: ScreenToRoom) => {
    const s = sockRef.current;
    if (s?.readyState === WebSocket.OPEN) s.send(JSON.stringify(m));
  }, []);

  return { meta, sets, live, connected, off, videoClock, send };
}
