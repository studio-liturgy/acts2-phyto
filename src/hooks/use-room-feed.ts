import { useCallback, useEffect, useRef, useState } from "react";
import {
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
  /** Send to the room while connected (the screen's video reports); dropped
   *  while reconnecting. */
  send: (m: ScreenToRoom) => void;
}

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
  const sockRef = useRef<WebSocket | null>(null);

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
        if (m.t === "hello") {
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
        } else if (m.t === "live") {
          if (m.seq < lastSeq) return;
          lastSeq = m.seq;
          setLive(m.live);
        }
      };
      s.onclose = () => {
        if (ping) clearInterval(ping);
        ping = null;
        if (sockRef.current === s) sockRef.current = null;
        setConnected(false);
        if (stopped) return;
        timer = setTimeout(open, reconnectDelay(attempts++));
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
  }, [slug, role]);

  const send = useCallback((m: ScreenToRoom) => {
    const s = sockRef.current;
    if (s?.readyState === WebSocket.OPEN) s.send(JSON.stringify(m));
  }, []);

  return { meta, sets, live, connected, send };
}
