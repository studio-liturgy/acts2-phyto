// The live video's position, for the playbar (desktop presenter and the
// phone remote). The window or screen playing the video reports it: Stage
// Output over a BroadcastChannel, the screen link through the screen room.

import { useEffect, useState } from "react";
import { create } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";

export interface VideoTime {
  /** The slide playing (a report for another slide is stale). */
  slideId: string | null;
  /** Seconds in, and the video's length (0 until known). */
  current: number;
  duration: number;
}

/** A video's position as last reported, and when the report came
 *  (Date.now()), so a player can reckon where it is now. */
export interface VideoClock {
  slideId: string | null;
  current: number;
  at: number;
}

export const useVideoTime = create<VideoTime>(() => ({ slideId: null, current: 0, duration: 0 }));

/** The video's position as this page hears it, stamped as each report comes
 *  in: for a muted player keeping in step (the leader's own band view). Kept
 *  out of React's state, so a playing video re-renders nothing. */
export function useVideoClock(): StoreApi<VideoClock | null> {
  const [clock] = useState(() => createStore<VideoClock | null>(() => null));
  useEffect(
    () =>
      useVideoTime.subscribe((t) =>
        clock.setState({ slideId: t.slideId, current: t.current, at: Date.now() }, true),
      ),
    [clock],
  );
  return clock;
}

export const VIDEO_TIME_CHANNEL = "stage-video-time-v1";

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!channel) channel = new BroadcastChannel(VIDEO_TIME_CHANNEL);
  return channel;
}

/** Stage Output: tell the presenter where the video is. */
export function postVideoTime(t: VideoTime): void {
  try {
    getChannel()?.postMessage(t);
  } catch {}
}

/** The presenter: follow Stage Output's reports. Returns the unsubscribe. */
export function listenVideoTime(): () => void {
  const ch = getChannel();
  if (!ch) return () => {};
  const on = (e: MessageEvent) => {
    const t = e.data as VideoTime;
    if (t && typeof t.current === "number") useVideoTime.setState(t);
  };
  ch.addEventListener("message", on);
  return () => ch.removeEventListener("message", on);
}

/** Calls `send` at most every `ms` (the latest value wins), so a playing
 *  video reports a few times a second, not on every frame. */
export function throttleLatest<T>(send: (v: T) => void, ms: number): (v: T) => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: T | null = null;
  return (v: T) => {
    const now = Date.now();
    if (now - last >= ms) {
      last = now;
      send(v);
      return;
    }
    pending = v;
    if (timer) return;
    timer = setTimeout(
      () => {
        timer = null;
        last = Date.now();
        if (pending !== null) send(pending);
        pending = null;
      },
      ms - (now - last),
    );
  };
}

/** Seconds as m:ss (1:05), or h:mm:ss past an hour. */
export function clock(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
