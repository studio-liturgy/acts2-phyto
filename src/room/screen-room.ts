import { DurableObject } from "cloudflare:workers";
import {
  BAND_OFF_CODE,
  bandIsOver,
  parseHave,
  parseMessage,
  partsToReplay,
  type BandOn,
  type RemoteMeta,
  type RemoteLive,
  type RemoteToRoom,
  type RoomToRemote,
  type RoomToScreen,
  type ScreenToRoom,
  type SetPart,
  type VideoTimeMsg,
} from "../lib/remote-protocol";
import { canDrive, type RoomOwner } from "../lib/screen-auth";

/**
 * Present from a phone (n133): one room per account or group share link.
 * Remotes (signed-in phones) drive it; screens (/screen/<slug>, no login)
 * only watch, several at once. The room keeps the gathering, the sets and the
 * live slide in storage, so a screen that joins or reloads gets the current
 * slide at once, even while the remote is away, and a remote that reconnects
 * only resends sets that changed. Every live change gets a sequence number,
 * so screens never step back to an older state.
 *
 * Several drivers may be connected (a phone remote, the desktop presenter):
 * the last change wins and goes to the others too. The band switch is one for
 * the room, off until a driver turns it on.
 *
 * WebSocket Hibernation: an idle room costs nothing between messages; pings
 * are answered without waking it.
 */

/** A band socket (/band/<slug>, the musicians' chord charts) gets everything
 *  a screen gets, but isn't a screen: it doesn't count toward the remote's
 *  "a screen has connected", and it sends nothing back. While the band is
 *  off it's told so and closed at once, with nothing of the gathering. */
type Role = "remote" | "screen" | "band";
interface Attachment {
  role: Role;
  authed: boolean;
  /** A driver that is the desktop presenter, not a phone remote. */
  presenter?: boolean;
}

const OWNER = "owner";
const META = "m";
const LIVE = "l";
const HAVE = "h";
/** A BandOn while the band is on; absent while it's off. */
const BAND = "b";
const PART = "s:";
interface StoredLive {
  seq: number;
  live: RemoteLive;
  /** When it changed (ms). */
  at?: number;
}
/** A socket's readyState while it's open. */
const OPEN = 1;
const partKey = (id: string, i: number) => `${PART}${id}:${String(i).padStart(4, "0")}`;

export class ScreenRoom extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const url = new URL(request.url);
    const asked = url.searchParams.get("role");
    const role: Role = asked === "remote" ? "remote" : asked === "band" ? "band" : "screen";
    const owner = request.headers.get("x-room-owner");
    if (owner) await this.ctx.storage.put(OWNER, JSON.parse(owner) as RoomOwner);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    if (role === "band" && !(await this.ctx.storage.get<BandOn>(BAND))) {
      // Opened, then closed: a refused upgrade gives the page no reason it can
      // read. A plain accept, not the room's hibernating one, which can leave
      // a socket closed this early hanging open on the other side.
      (server as WebSocket & { accept: () => void }).accept();
      closeBand(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role, authed: false } satisfies Attachment);
    if (role !== "remote") await this.replay(server, parseHave(url.searchParams.get("have")));
    if (role === "screen") this.sendScreenCount();
    if (role === "band") await this.sendBand();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || att.role === "band") return;
    if (att.role === "screen") {
      const m = parseMessage<ScreenToRoom>(raw);
      if (m?.t === "ended") this.toRemotes({ t: "ended", nonce: m.nonce });
      else if (m?.t === "vtime") this.videoTime(m);
      return;
    }
    const m = parseMessage<RemoteToRoom>(raw);
    if (!m) return;
    if (!att.authed) {
      if (m.t !== "auth") return;
      const owner = await this.ctx.storage.get<RoomOwner>(OWNER);
      const ok =
        !!owner &&
        (await canDrive(
          m.token,
          owner,
          import.meta.env.VITE_SUPABASE_URL as string,
          import.meta.env.VITE_SUPABASE_ANON_KEY as string,
        ).catch(() => false));
      if (!ok) {
        send(ws, { t: "auth", ok: false } satisfies RoomToRemote);
        ws.close(4001, "Not allowed");
        return;
      }
      const presenter = !!m.presenter;
      ws.serializeAttachment({ role: "remote", authed: true, presenter } satisfies Attachment);
      send(ws, { t: "auth", ok: true } satisfies RoomToRemote);
      const have = (await this.ctx.storage.get<Record<string, string>>(HAVE)) ?? {};
      const cur = await this.ctx.storage.get<StoredLive>(LIVE);
      // A presenter joining is news to the phones; otherwise only this one asks.
      if (presenter) this.sendScreenCount();
      else send(ws, this.screenCount());
      send(ws, await this.bandState());
      send(ws, {
        t: "have",
        sets: have,
        ...(cur ? { live: { live: cur.live, at: cur.at ?? 0 } } : {}),
      } satisfies RoomToRemote);
      return;
    }
    switch (m.t) {
      case "session": {
        const band = await this.ctx.storage.get<BandOn>(BAND);
        if (band && bandIsOver(band, m.session)) await this.setBand(null);
        return;
      }
      case "band":
        await this.setBand(m.on ? { at: Date.now(), session: m.session } : null);
        return;
      case "meta":
        await this.ctx.storage.put(META, m.meta);
        this.toScreens({ t: "meta", meta: m.meta });
        return;
      case "part":
        await this.storePart(m);
        this.toScreens(m);
        if (m.i === m.n - 1) this.toRemotes({ t: "held", id: m.id, v: m.v }, ws);
        return;
      case "live": {
        const prev = await this.ctx.storage.get<StoredLive>(LIVE);
        const seq = (prev?.seq ?? 0) + 1;
        await this.ctx.storage.put(LIVE, {
          seq,
          live: m.live,
          at: Date.now(),
        } satisfies StoredLive);
        this.toScreens({ t: "live", seq, live: m.live });
        this.toRemotes({ t: "live", seq, live: m.live, by: m.by });
        return;
      }
      case "vtime":
        this.videoTime(m, ws);
        return;
      case "reset": {
        // One of several drivers leaving: the others carry on.
        if (this.drivers(ws).length > 0) return;
        const band = await this.ctx.storage.get<BandOn>(BAND);
        const owner = await this.ctx.storage.get<RoomOwner>(OWNER);
        await this.ctx.storage.deleteAll();
        if (owner) await this.ctx.storage.put(OWNER, owner);
        // The band switch is its own: disconnecting a screen leaves it be.
        if (band) await this.ctx.storage.put(BAND, band);
        this.toScreens({ t: "reset" });
        return;
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    await this.closed(ws, code);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.closed(ws, 1011);
  }

  private async closed(ws: WebSocket, code: number) {
    try {
      // 1005/1006 can't be sent back; close normally instead.
      ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000);
    } catch {}
    const att = ws.deserializeAttachment() as Attachment | null;
    if (att?.role === "screen" || att?.presenter) this.sendScreenCount(ws);
    // Nothing to report for the band going off: setBand already did.
    if (att?.role === "band" && (await this.ctx.storage.get<BandOn>(BAND))) await this.sendBand(ws);
  }

  /** Turn the band on (its session) or off (null). Off disconnects everyone
   *  following, not only those still to come. */
  private async setBand(on: BandOn | null) {
    if (on) await this.ctx.storage.put(BAND, on);
    else {
      await this.ctx.storage.delete(BAND);
      for (const s of this.ctx.getWebSockets("band")) closeBand(s);
    }
    await this.sendBand();
  }

  private async bandState(except?: WebSocket): Promise<RoomToRemote> {
    const on = !!(await this.ctx.storage.get<BandOn>(BAND));
    // A socket already closing lingers in the list until the other side answers.
    const open = this.ctx
      .getWebSockets("band")
      .filter((s) => s !== except && s.readyState === OPEN);
    return { t: "band", on, n: on ? open.length : 0 };
  }

  private async sendBand(except?: WebSocket) {
    this.toRemotes(await this.bandState(except));
  }

  /** A part of a set. The first part of a new version drops the old one's
   *  leftover parts; the last marks the set as held in full. */
  private async storePart(p: SetPart) {
    const have = (await this.ctx.storage.get<Record<string, string>>(HAVE)) ?? {};
    if (p.i === 0) {
      const old = await this.ctx.storage.list({ prefix: `${PART}${p.id}:` });
      const stale = [...old.keys()].filter((k) => Number(k.slice(-4)) >= p.n);
      if (stale.length) await this.ctx.storage.delete(stale);
      if (have[p.id]) {
        delete have[p.id];
        await this.ctx.storage.put(HAVE, have);
      }
    }
    await this.ctx.storage.put(partKey(p.id, p.i), p);
    if (p.i === p.n - 1) {
      have[p.id] = p.v;
      await this.ctx.storage.put(HAVE, have);
    }
  }

  /** Everything a watcher joining now needs: the gathering, the sets, then
   *  the live slide. A watcher reconnecting (a band phone unlocking, a screen
   *  waking) says which sets it still holds (`have`); only the rest are sent. */
  private async replay(ws: WebSocket, watcherHave: Record<string, string> = {}) {
    const meta = await this.ctx.storage.get<RemoteMeta>(META);
    send(ws, { t: "hello", empty: !meta } satisfies RoomToScreen);
    if (meta) send(ws, { t: "meta", meta } satisfies RoomToScreen);
    const parts = await this.ctx.storage.list<SetPart>({ prefix: PART });
    const roomHave = (await this.ctx.storage.get<Record<string, string>>(HAVE)) ?? {};
    for (const p of partsToReplay(parts.values(), roomHave, watcherHave)) {
      send(ws, p satisfies RoomToScreen);
    }
    const live = await this.ctx.storage.get<{ seq: number; live: RemoteLive }>(LIVE);
    if (live) send(ws, { t: "live", seq: live.seq, live: live.live } satisfies RoomToScreen);
  }

  private screens(except?: WebSocket) {
    return this.ctx.getWebSockets("screen").filter((s) => s !== except);
  }

  private screenCount(except?: WebSocket): RoomToRemote {
    const presenters = this.drivers(except).filter(
      (s) => (s.deserializeAttachment() as Attachment | null)?.presenter,
    );
    return { t: "screens", n: this.screens(except).length, presenters: presenters.length };
  }

  private sendScreenCount(except?: WebSocket) {
    this.toRemotes(this.screenCount(except));
  }

  /** A playing video's position, from a screen or the desktop's Stage Output:
   *  to the drivers' playbars (not back to its sender) and the band. */
  private videoTime(m: VideoTimeMsg, from?: WebSocket) {
    const { slideId, current, duration } = m;
    const out: VideoTimeMsg = { t: "vtime", slideId, current, duration };
    this.toRemotes(out, from);
    const text = JSON.stringify(out);
    for (const s of this.ctx.getWebSockets("band")) trySend(s, text);
  }

  /** To every watcher: the screens and the band's chord charts. */
  private toScreens(m: RoomToScreen) {
    const text = JSON.stringify(m);
    for (const s of this.screens()) trySend(s, text);
    for (const s of this.ctx.getWebSockets("band")) trySend(s, text);
  }

  /** The drivers connected and let in. */
  private drivers(except?: WebSocket) {
    return this.ctx
      .getWebSockets("remote")
      .filter(
        (s) =>
          s !== except &&
          s.readyState === OPEN &&
          (s.deserializeAttachment() as Attachment | null)?.authed,
      );
  }

  private toRemotes(m: RoomToRemote, except?: WebSocket) {
    const text = JSON.stringify(m);
    for (const s of this.drivers(except)) trySend(s, text);
  }
}

function send(ws: WebSocket, m: RoomToRemote | RoomToScreen) {
  trySend(ws, JSON.stringify(m));
}

/** Tell a band socket the band is off, and close it. The message matters: the
 *  close can take seconds to show on the other side. */
function closeBand(ws: WebSocket) {
  send(ws, { t: "off" } satisfies RoomToScreen);
  try {
    ws.close(BAND_OFF_CODE, "The band is off");
  } catch {}
}

function trySend(ws: WebSocket, text: string) {
  try {
    ws.send(text);
  } catch {
    // Closing socket: its close handler tidies up.
  }
}
