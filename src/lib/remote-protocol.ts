// Present from a phone (n133): the messages between the remote (a signed-in
// phone), the room (a Durable Object on the Worker, src/room/screen-room.ts)
// and the screens (/screen/<slug>, the TV or projector). Pure, so the room,
// both clients and the tests share one definition.
//
// The remote is the source of truth. On connect it sends the gathering once
// (meta, then each set split into parts), then only small live messages. The
// room keeps the last of each so a screen that joins or reloads mid-service
// catches up at once, even while the remote is away.
//
// The desktop presenter joins the same room in the remote's role, so several
// can drive at once: the last change wins, and the room passes each live
// change on to the others. The room also holds the band switch: while it's
// off, band sockets (/band/<slug>) are refused.

import type { LeadBySet } from "./lead-chords";
import type { Background, LiveState, Set as PhytoSet, SetTemplate } from "./types";

/** Everything about the gathering that isn't a set: what the screen draws with. */
export interface RemoteMeta {
  gatheringId: string;
  setIds: string[];
  songTemplate?: SetTemplate;
  scriptureTemplate?: SetTemplate;
  background: Background;
  fadeMs: number;
  /** Song arrangements in this gathering (ordered section keys), by set id,
   *  so the band's chord charts play each song in the same order. Optional:
   *  screens only ever show the live slide and don't need it. */
  arranged?: Record<string, string[]>;
  /** Sections hidden in this gathering, by set id (see `arranged`). */
  hidden?: Record<string, string[]>;
  /** The leader's key and capo per song, by set id (lib/lead-chords.ts): every
   *  band phone starts each song on them. */
  lead?: LeadBySet;
}

/** The live state a screen needs (the presenter's live snapshot). */
export type RemoteLive = Pick<
  LiveState,
  | "setId"
  | "slideId"
  | "slideOcc"
  | "blackout"
  | "clear"
  | "blackoutFadeMs"
  | "videoCmd"
  | "videoEnded"
  | "refresh"
>;

/** One piece of a set: Workers cap a socket message at 1 MiB, and a set with
 *  inline images can be several MB. `v` is the set's content hash. */
export interface SetPart {
  t: "part";
  id: string;
  v: string;
  i: number;
  n: number;
  d: string;
}

/** The live session a driver is presenting: the gathering, and when it went
 *  live (ms). The band switch belongs to a session (see bandIsOver). */
export interface RoomSession {
  gatheringId: string;
  startedAt: number;
}

export type RemoteToRoom =
  /** `presenter`: the desktop presenter, which shows the slides itself. */
  | { t: "auth"; token: string; presenter?: boolean }
  /** Sent before anything else, and again when another gathering goes live. */
  | { t: "session"; session: RoomSession }
  | { t: "meta"; meta: RemoteMeta }
  | SetPart
  /** `by` names the window that made the change (see liveFrom). */
  | { t: "live"; live: RemoteLive; by?: string }
  /** The band switch: one for the room, whichever device turns it. */
  | { t: "band"; on: boolean; session: RoomSession }
  /** This driver is leaving for good. The room empties, unless another
   *  driver is still connected. */
  | { t: "reset" }
  /** The desktop presenter's Stage Output playing a video: its position. */
  | VideoTimeMsg;

/** Where the live video is (seconds) and its length, from whatever plays it
 *  with sound: for the remote's playbar, and for band phones to keep in step. */
export interface VideoTimeMsg {
  t: "vtime";
  slideId: string | null;
  current: number;
  duration: number;
}

export type ScreenToRoom = { t: "ended"; nonce: number } | VideoTimeMsg;

export type RoomToRemote =
  | { t: "auth"; ok: boolean }
  /** Which set versions the room already holds in full, so a reconnecting
   *  remote only sends what changed. */
  | {
      t: "have";
      sets: Record<string, string>;
      /** The live slide as the room has it, and when it changed (ms), so a
       *  driver joining follows a newer one rather than replacing it. */
      live?: { live: RemoteLive; at: number };
    }
  /** Another driver sent this set in full: no need to send the same again. */
  | { t: "held"; id: string; v: string }
  /** The screen links connected, and the desktop presenters. Either one gives
   *  a phone remote slides to control. */
  | { t: "screens"; n: number; presenters?: number }
  /** The band switch, and the band devices connected right now. */
  | { t: "band"; on: boolean; n: number }
  /** A live change, to every driver (its sender too, as the receipt). */
  | { t: "live"; seq: number; live: RemoteLive; by?: string }
  | { t: "ended"; nonce: number }
  | VideoTimeMsg;

export type RoomToScreen =
  /** First on every connect: `empty` = no remote has sent a gathering (or it
   *  disconnected), so the screen waits; otherwise the replay follows. */
  | { t: "hello"; empty: boolean }
  | { t: "meta"; meta: RemoteMeta }
  | SetPart
  | { t: "live"; seq: number; live: RemoteLive }
  | { t: "reset" }
  /** To a band socket, just before it's closed: the band is off. */
  | { t: "off" }
  /** To band sockets: the live video's position, to play along in step. */
  | VideoTimeMsg;

/** Characters per part. A JS string char is at most 3 UTF-8 bytes, so this
 *  stays under the 1 MiB message cap with room for the envelope. */
export const PART_CHARS = 250_000;

/** A short content hash (FNV-1a, 32-bit, base 36). Only compares versions. */
export function contentHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

/** Split a set into parts for sending. */
export function splitSet(set: PhytoSet, size = PART_CHARS): SetPart[] {
  const json = JSON.stringify(set);
  const v = contentHash(json);
  const n = Math.max(1, Math.ceil(json.length / size));
  const parts: SetPart[] = [];
  for (let i = 0; i < n; i++) {
    parts.push({ t: "part", id: set.id, v, i, n, d: json.slice(i * size, (i + 1) * size) });
  }
  return parts;
}

/**
 * Collects parts into whole sets. A part of a different version starts the
 * set over when it's the first part, and is ignored otherwise (a leftover of
 * an older version). `add` returns the set once its last part is in.
 */
export class PartsBuffer {
  private open = new Map<string, { v: string; parts: string[]; got: number }>();

  add(p: SetPart): PhytoSet | null {
    let cur = this.open.get(p.id);
    if (!cur || cur.v !== p.v) {
      // A mid-set part of a version that never started here: wait for part 0.
      if (p.i !== 0) return null;
      cur = { v: p.v, parts: new Array<string>(p.n), got: 0 };
      this.open.set(p.id, cur);
    }
    if (cur.parts[p.i] === undefined) cur.got++;
    cur.parts[p.i] = p.d;
    if (cur.got < p.n) return null;
    this.open.delete(p.id);
    try {
      return JSON.parse(cur.parts.join("")) as PhytoSet;
    } catch {
      return null;
    }
  }

  clear() {
    this.open.clear();
  }
}

/** Parse a socket message, or null for anything that isn't a JSON object
 *  with a string `t`. */
export function parseMessage<T extends { t: string }>(raw: unknown): T | null {
  if (typeof raw !== "string") return null;
  try {
    const m = JSON.parse(raw) as unknown;
    if (m && typeof m === "object" && typeof (m as { t?: unknown }).t === "string") return m as T;
  } catch {}
  return null;
}

/** The room address for a share slug (same host as the page). A watcher
 *  (screen or band) that reconnects passes `have`, the sets it still holds in
 *  full, so the room's replay skips them (see partsToReplay). */
export function roomPath(
  slug: string,
  role: "remote" | "screen" | "band",
  have?: Record<string, string>,
): string {
  const held = have ? haveParam(have) : "";
  return `/screen-room/${encodeURIComponent(slug)}?role=${role}${held ? `&have=${encodeURIComponent(held)}` : ""}`;
}

/** Set versions as a query value: `id.v,id.v` (ids and content hashes never
 *  hold a dot or a comma). */
export function haveParam(have: Record<string, string>): string {
  return Object.entries(have)
    .map(([id, v]) => `${id}.${v}`)
    .join(",");
}

/** The room's reading of `have`; anything malformed is skipped, so the worst
 *  case is a full replay. */
export function parseHave(param: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!param) return out;
  for (const item of param.split(",")) {
    const dot = item.lastIndexOf(".");
    if (dot <= 0 || dot === item.length - 1) continue;
    out[item.slice(0, dot)] = item.slice(dot + 1);
  }
  return out;
}

/** The set parts a watcher joining now needs: every part the room holds,
 *  except sets the watcher already has at the version the room holds in
 *  full. A set the room is still receiving is always sent. */
export function partsToReplay(
  parts: Iterable<SetPart>,
  roomHave: Record<string, string>,
  watcherHave: Record<string, string>,
): SetPart[] {
  const out: SetPart[] = [];
  for (const p of parts) {
    const held = roomHave[p.id];
    if (held !== undefined && watcherHave[p.id] === held) continue;
    out.push(p);
  }
  return out;
}

/** The close code a band socket gets while the band is off, whether it was
 *  refused or cut off, so its page can say so instead of "Reconnecting". */
export const BAND_OFF_CODE = 4010;

/** How far a driver's clock may run ahead of the room's before a band turned
 *  on in this session could read as an older one's. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** The band switch while on: when it was turned on, and for which session. */
export interface BandOn {
  at: number;
  session: RoomSession;
}

/** Whether a band left on belongs to an earlier session than this driver's,
 *  so it goes off (a session that ended while no driver was connected). A
 *  driver still on an older session changes nothing. */
export function bandIsOver(band: BandOn, session: RoomSession): boolean {
  return session.gatheringId === band.session.gatheringId
    ? session.startedAt > band.at + CLOCK_SKEW_MS
    : session.startedAt > band.session.startedAt;
}

/** The live state with every field present, so two copies of the same state
 *  compare equal and applying one leaves nothing of the old state behind. */
export function plainLive(s: RemoteLive): RemoteLive {
  return {
    setId: s.setId,
    slideId: s.slideId,
    slideOcc: s.slideOcc ?? 0,
    blackout: s.blackout,
    clear: s.clear,
    blackoutFadeMs: s.blackoutFadeMs,
    videoCmd: s.videoCmd,
    videoEnded: s.videoEnded,
    refresh: s.refresh,
  };
}

/**
 * Whether a driver that just connected follows the room's live slide (true)
 * or sends its own (false). The last change wins: what was changed here while
 * disconnected goes out; a reconnect with nothing changed follows the room;
 * and a first connect compares when each side last changed, so opening the
 * presenter mid-service never pulls everyone to an old slide.
 */
export function followsRoomLive(o: {
  room: { live: RemoteLive; at: number } | undefined;
  /** The live gathering's sets: a slide of another gathering is a leftover. */
  setIds: string[];
  /** Connected to this room before, since starting. */
  reconnect: boolean;
  /** Changed on this device while disconnected. */
  changedHere: boolean;
  /** This device's live set, and when it last changed (ms). */
  localSetId: string | null;
  localAt: number;
}): boolean {
  if (!o.room || o.changedHere) return false;
  const roomSet = o.room.live.setId;
  if (roomSet !== null && !o.setIds.includes(roomSet)) return false;
  if (o.reconnect) return true;
  return o.localSetId === null || o.room.at > o.localAt;
}

/** Where a live change came from: this window, another window of the same
 *  browser (they already share live changes between them), or elsewhere. */
export function liveFrom(by: string | undefined, me: string): "me" | "browser" | "other" {
  if (!by) return "other";
  if (by === me) return "me";
  return by.split(".")[0] === me.split(".")[0] ? "browser" : "other";
}

/** The band link for a share slug: the live song as a chord chart that
 *  follows the slides, for the musicians (see routes/band.$slug.tsx). */
export function bandLinkUrl(origin: string, slug: string): string {
  return `${origin}/band/${slug}`;
}

/** The screen link for a share slug, on this site (phytoexp.live on test:
 *  the screen needs the new code, unlike /g links). */
export function screenLinkUrl(origin: string, slug: string): string {
  return `${origin}/screen/${slug}`;
}

/** Wait before reconnect attempt `n` (0-based): 1, 2, 4, 8, then 10 s. */
export function reconnectDelay(n: number): number {
  return Math.min(10_000, 1000 * 2 ** Math.max(0, n));
}
