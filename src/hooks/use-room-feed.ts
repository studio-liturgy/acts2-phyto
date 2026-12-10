import { useEffect, useState } from "react";
import {
  PartsBuffer,
  parseMessage,
  reconnectDelay,
  roomPath,
  type RemoteLive,
  type RemoteMeta,
  type RoomToScreen,
} from "@/lib/remote-protocol";
import type { Set as PhytoSet } from "@/lib/types";

export interface RoomFeed {
  /** The gathering being presented, or null while no remote is sending. */
  meta: RemoteMeta | null;
  sets: Record<string, PhytoSet>;
  live: RemoteLive | null;
  /** The socket is open (false while reconnecting). */
  connected: boolean;
}

/**
 * Watch a share link's room read-only: the gathering, its sets and the live
 * slide, replayed on every connect and streamed as they change. The same feed
 * the TV screen follows (routes/screen.$slug.tsx), joined as a "band" socket
 * so it never counts as a screen. Reconnects on its own, and at once when the
 * page comes back from sleep; the last state stays up meanwhile.
 */
export function useRoomFeed(slug: string, role: "band" | "screen" = "band"): RoomFeed {
  const [meta, setMeta] = useState<RemoteMeta | null>(null);
  const [sets, setSets] = useState<Record<string, PhytoSet>>({});
  const [live, setLive] = useState<RemoteLive | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;
    let lastSeq = 0;
    let sock: WebSocket | null = null;
    const parts = new PartsBuffer();
    const clearAll = () => {
      parts.clear();
      lastSeq = 0;
      setMeta(null);
      setSets({});
      setLive(null);
    };
    const open = () => {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const s = new WebSocket(`${proto}//${window.location.host}${roomPath(slug, role)}`);
      sock = s;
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
          if (done) setSets((prev) => ({ ...prev, [done.id]: done }));
        } else if (m.t === "live") {
          if (m.seq < lastSeq) return;
          lastSeq = m.seq;
          setLive(m.live);
        }
      };
      s.onclose = () => {
        if (ping) clearInterval(ping);
        ping = null;
        if (sock === s) sock = null;
        setConnected(false);
        if (stopped) return;
        timer = setTimeout(open, reconnectDelay(attempts++));
      };
    };
    open();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || sock) return;
      if (timer) clearTimeout(timer);
      open();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) clearTimeout(timer);
      if (ping) clearInterval(ping);
      sock?.close(1000);
    };
  }, [slug, role]);

  return { meta, sets, live, connected };
}
