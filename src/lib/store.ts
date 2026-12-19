import { refreshAfterGo } from "./live-refresh";
import { liveIsStale } from "./live-stale";
import { create } from "zustand";
import { nanoid } from "nanoid";
import type {
  Background,
  Set as PhytoSet,
  Slide,
  LiveState,
  Gathering,
  SetTemplate,
} from "./types";
import {
  BACKGROUND_KEY,
  fetchAccountBackground,
  isDefaultBackground,
  parseBackground,
  readLocalBackground,
  sameBackground,
  saveAccountBackground,
  writeLocalBackground,
} from "./background";
import {
  DEFAULT_SCRIPTURE_TEMPLATE,
  DEFAULT_SONG_TEMPLATE,
  fetchAccountSlideSettings,
  planSlideSettingsSync,
  saveAccountSlideSettings,
  type SlideSettings,
} from "./slide-settings";
import { db } from "./db";
import { liveQuery } from "dexie";
import {
  clearGatheringDeleting,
  isGatheringDeleting,
  markGatheringDeleting,
} from "./pending-gathering-deletes";
import { supabase } from "./supabase";
import { useAuthStore } from "./authStore";
import { writeCachedGroups } from "./group-cache";
import {
  pushToSupabase,
  recordDeletions,
  withSyncLock,
  removeSharedSet,
  fetchMyGroups,
  shareSetsToGroup as shareSetsToGroupRemote,
  removeSetFromGroup,
  syncGroups,
  leaveGroup,
  removeMyContributionsFromGroup,
  deleteGroup,
  pingGroupsChanged,
  type MyGroup,
} from "./sync";
import { isLiveNow, type LiveWindow } from "./live-session";
import { clearGroupGrantPending, markGroupGrantPending } from "./group-grants";
import {
  DEFAULT_WORKSPACE_SETTINGS,
  fetchWorkspaceSettings,
  readLocalPersonalSettings,
  saveWorkspaceSettings,
  writeLocalPersonalSettings,
  type WorkspaceSettings,
} from "./workspace-settings";
import { isInlineImage } from "./image-upload";
import { moveSlideKeepingSections, movedSlideId } from "./sections";
import { hasInlineImages, migrateSetImagesToR2 } from "./migrate-images";
import { pushRetryDelay } from "./push-retry";
import { hapticRhythm } from "./haptics";
import { parseLeadBySet, type LeadBySet } from "./lead-chords";

function uid() {
  return crypto.randomUUID();
}

// --- Song template persistence + cross-window sync ---
const TEMPLATE_KEY = "song-template-v1";

function readSongTemplate(): SetTemplate {
  if (typeof window === "undefined") return { ...DEFAULT_SONG_TEMPLATE };
  try {
    const raw = localStorage.getItem(TEMPLATE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { ...DEFAULT_SONG_TEMPLATE };
}

// --- Scripture template persistence + cross-window sync ---
const SCRIPTURE_TEMPLATE_KEY = "scripture-template-v1";

// --- Global fade duration persistence + cross-window sync ---
const FADE_KEY = "fade-ms-v1";

function readFadeMs(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = localStorage.getItem(FADE_KEY);
    if (raw) return Number(raw);
  } catch {}
  return 0;
}

// --- Active workspace ("personal" or a group id) persistence ---
const WORKSPACE_KEY = "active-workspace-v1";
// The active group's name, cached so the switcher shows it instantly on reload
// instead of a "Group" placeholder while the group list fetches.
const WORKSPACE_NAME_KEY = "active-workspace-name-v1";

function readActiveWorkspace(): string {
  if (typeof window === "undefined") return "personal";
  try {
    return localStorage.getItem(WORKSPACE_KEY) || "personal";
  } catch {
    return "personal";
  }
}

function readActiveWorkspaceName(): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(WORKSPACE_NAME_KEY) || "";
  } catch {
    return "";
  }
}

function readScriptureTemplate(): SetTemplate {
  if (typeof window === "undefined") return { ...DEFAULT_SCRIPTURE_TEMPLATE };
  try {
    const raw = localStorage.getItem(SCRIPTURE_TEMPLATE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { ...DEFAULT_SCRIPTURE_TEMPLATE };
}

// Debounce pushToSupabase so rapid consecutive mutations fire only one push,
// and accumulate WHICH rows changed so the push uploads only those — work that
// scales with the number of edits, not the size of the library. Cross-tab store
// consistency is handled reactively by the Dexie `liveQuery` subscription at the
// bottom of this file (every tab re-derives its store from Dexie on any write),
// so no bespoke broadcast plumbing is needed here.
let pushTimer: ReturnType<typeof setTimeout> | null = null;
const dirtySetIds = new Set<string>();
const dirtyGatheringIds = new Set<string>();
/** A media set's first-section name lives on whichever slide is first: after a
 *  reorder or a removal, move it there (from wherever it travelled). When the
 *  slide that carried it is the one removed, `orphaned` is that name, handed
 *  to the new first slide so removing the first image doesn't unname the
 *  section. */
function keepFirstSection(slides: Slide[], orphaned?: string): Slide[] {
  const carrier = slides.findIndex((sl) => sl.sectionBefore !== undefined);
  if (carrier < 0) {
    return orphaned !== undefined && slides[0]
      ? slides.map((sl, i) => (i === 0 ? { ...sl, sectionBefore: orphaned } : sl))
      : slides;
  }
  if (carrier === 0) return slides;
  const name = slides[carrier].sectionBefore;
  return slides.map((sl, i) => {
    if (i === carrier) {
      const { sectionBefore: _drop, ...rest } = sl;
      return rest;
    }
    return i === 0 ? { ...sl, sectionBefore: name } : sl;
  });
}

// Failed pushes in a row. Each one doubles the wait before the next attempt
// (capped at a minute), for edits and retries alike, so a push that keeps
// failing can't hammer the database. Reset by the first push that lands.
let pushFailures = 0;
// The push being sent right now (its rows are no longer in the dirty sets).
let pushInFlight: Promise<boolean> | null = null;

/**
 * Send every waiting edit now (sign out on a phone, which then clears this
 * device). True when nothing is left unsent; false when a push failed
 * (offline), in which case the edits stay queued as before.
 */
export async function flushPushes(): Promise<boolean> {
  if (pushInFlight && !(await pushInFlight)) return false;
  if (dirtySetIds.size === 0 && dirtyGatheringIds.size === 0) return true;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  const setIds = [...dirtySetIds];
  const gatheringIds = [...dirtyGatheringIds];
  dirtySetIds.clear();
  dirtyGatheringIds.clear();
  const ok = await pushToSupabase({ setIds, gatheringIds });
  if (!ok) {
    setIds.forEach((id) => dirtySetIds.add(id));
    gatheringIds.forEach((id) => dirtyGatheringIds.add(id));
    schedulePush();
  }
  return ok;
}

function schedulePush(opts?: { set?: string; gathering?: string }) {
  if (opts?.set) dirtySetIds.add(opts.set);
  if (opts?.gathering) dirtyGatheringIds.add(opts.gathering);
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const setIds = [...dirtySetIds];
    const gatheringIds = [...dirtyGatheringIds];
    dirtySetIds.clear();
    dirtyGatheringIds.clear();
    const push = pushToSupabase({ setIds, gatheringIds });
    pushInFlight = push;
    push.then((ok) => {
      if (pushInFlight === push) pushInFlight = null;
      if (ok) {
        pushFailures = 0;
        return;
      }
      // Push failed (e.g. offline). Re-mark the rows dirty and reschedule so the
      // change isn't lost; the load-time diff is the cross-session safety net.
      pushFailures += 1;
      setIds.forEach((id) => dirtySetIds.add(id));
      gatheringIds.forEach((id) => dirtyGatheringIds.add(id));
      schedulePush();
    });
  }, pushRetryDelay(pushFailures));
}

/** Push these rows (a newer local copy found by the background sync). */
export function pushLater(ids: { sets?: string[]; gatherings?: string[] }): void {
  for (const id of ids.sets ?? []) dirtySetIds.add(id);
  for (const id of ids.gatherings ?? []) dirtyGatheringIds.add(id);
  if ((ids.sets?.length ?? 0) + (ids.gatherings?.length ?? 0) > 0) schedulePush();
}

// Back online: retry a waiting push now instead of sitting out the backoff.
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    if (!pushTimer) return;
    pushFailures = 0;
    schedulePush();
  });
}

// Best-effort cleanup of R2-hosted uploads when their slides go away. Only
// `videoSource === "file"` videos and non-inline images own an R2 object
// (youtube/url videos and `data:` images just reference something else).
// Fired and forgotten: a failed delete leaves an orphan but never blocks or
// breaks the local edit. The server re-validates that the object belongs to
// the caller before deleting, and ignores anything outside its own bucket.
function purgeUploadedMedia(slides: Slide[]): void {
  const videoUrls = slides
    .filter((sl) => sl.kind === "video" && sl.videoSource === "file" && sl.videoUrl)
    .map((sl) => sl.videoUrl as string);
  const imageUrls = slides
    .filter((sl) => sl.imageUrl && !isInlineImage(sl.imageUrl))
    .map((sl) => sl.imageUrl as string);
  const urls = [...videoUrls, ...imageUrls];
  if (urls.length === 0) return;
  const token = useAuthStore.getState().session?.access_token;
  if (!token) return;
  for (const url of urls) {
    fetch("/api/media/upload", {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }).catch(() => {
      // Orphaned object; the quota check is the backstop. Nothing to do.
    });
  }
}

/**
 * Pure derivation of the library store shape from raw Dexie rows. Shared by
 * `loadFromDb` and the cross-tab `liveQuery` subscription so both produce an
 * identical store, sorted newest-first by `createdAt`.
 */
/** Sets: Personal shows my own sets and person-shares (sets not granted to any
 *  group); a group shows the sets granted to it. Gatherings are scoped separately
 *  (by group_id) in buildLibraryState below. */
function setInWorkspace(s: PhytoSet, activeWorkspace: string): boolean {
  if (activeWorkspace === "personal") return !s.shared || (s.groupIds?.length ?? 0) === 0;
  return (s.groupIds ?? []).includes(activeWorkspace);
}

function buildLibraryState(
  allSets: PhytoSet[],
  allGatherings: Gathering[],
  activeWorkspace: string,
) {
  const sets: Record<string, PhytoSet> = {};
  const order: string[] = [];
  for (const s of allSets) {
    if (!setInWorkspace(s, activeWorkspace)) continue;
    sets[s.id] = s;
    order.push(s.id);
  }
  order.sort((a, b) => (sets[b].createdAt ?? 0) - (sets[a].createdAt ?? 0));

  // Gatherings are workspace-scoped and per-member: Personal shows those with no
  // group_id; a group shows that group's. Personal and group gatherings never
  // overlap.
  const gatherings: Record<string, Gathering> = {};
  const gatheringOrder: string[] = [];
  for (const p of allGatherings) {
    const inWs = activeWorkspace === "personal" ? !p.group_id : p.group_id === activeWorkspace;
    if (!inWs) continue;
    if (isGatheringDeleting(p.id)) continue; // deleted, server delete still running
    gatherings[p.id] = p;
    gatheringOrder.push(p.id);
  }
  gatheringOrder.sort((a, b) => (gatherings[b].createdAt ?? 0) - (gatherings[a].createdAt ?? 0));

  return { sets, order, gatherings, gatheringOrder };
}

interface LibraryState {
  sets: Record<string, PhytoSet>;
  order: string[];
  gatherings: Record<string, Gathering>;
  gatheringOrder: string[];
  /** True once the library has been read from Dexie at least once, so an
   *  empty library before then isn't taken for an empty account. */
  libraryLoaded: boolean;
  /** Active workspace: "personal" (the owner's own library) or a group id. The
   *  library store is derived scoped to this — see buildLibraryState. */
  activeWorkspace: string;
  /** Cached name of the active group, so the switcher renders it instantly on
   *  reload before the group list has fetched. Empty when in personal. */
  activeWorkspaceName: string;
  /** Switch workspace and re-derive the visible library from Dexie. */
  setActiveWorkspace: (ws: string) => Promise<void>;
  /** Groups I belong to (for the workspace switcher). */
  groups: MyGroup[];
  loadGroups: () => Promise<void>;
  /** The active workspace's preferences (multi-language, language). Defaults
   *  until fetched; re-read on every workspace switch and collab tick. */
  workspaceSettings: WorkspaceSettings;
  refreshWorkspaceSettings: () => Promise<void>;
  /** Write a change for the active workspace (owner-only for groups, by RLS).
   *  Applies optimistically; reverts and returns false if the write fails. */
  updateWorkspaceSettings: (patch: Partial<WorkspaceSettings>) => Promise<boolean>;
  /** Share my own sets to a group (creates grants; sets stay in my library). */
  shareSetsToGroup: (setIds: string[], groupId: string) => Promise<void>;
  /** Remove a set from a group (owner retract, or group admin). */
  unshareSetFromGroup: (setId: string, groupId: string) => Promise<void>;
  /** Share all my personal sets to a group (the create-group prompt). */
  shareCatalogueToGroup: (groupId: string) => Promise<void>;
  /** Leave a group I'm in. My own sets stay personal; the group keeps my grants. */
  leaveGroupById: (groupId: string) => Promise<boolean>;
  /** Delete a group I own (cascades memberships and grants). */
  deleteGroupById: (groupId: string) => Promise<boolean>;
  /** Internal: local cleanup shared by leave + delete. */
  _afterLeaveOrDeleteGroup: (groupId: string, mode: "leave" | "delete") => Promise<void>;
  /** Global template applied to ALL song sets. */
  songTemplate: SetTemplate;
  setSongTemplate: (patch: SetTemplate) => void;
  /** Global template applied to ALL scripture sets. */
  scriptureTemplate: SetTemplate;
  setScriptureTemplate: (patch: SetTemplate) => void;
  /** The one background behind every slide, and the screen's shape
   *  (lib/background.ts). Edited from the presenter's Background card. */
  background: Background;
  setBackground: (patch: Partial<Background>) => void;
  /** Adopt the account's saved background (another device's change). */
  refreshBackground: () => Promise<void>;
  /** Adopt the account's saved templates and fade time (lib/slide-settings.ts). */
  refreshSlideSettings: () => Promise<void>;
  /** Global slide crossfade duration in milliseconds (applies to all set types). */
  fadeMs: number;
  setFadeMs: (ms: number) => void;
  createSet: (set: Omit<PhytoSet, "id" | "createdAt" | "updatedAt">) => string;
  updateSet: (id: string, patch: Partial<PhytoSet>) => void;
  deleteSet: (id: string) => void;
  /** Delete several sets in a single batch (one state update + one Supabase
   *  round-trip) so the catalogue doesn't visibly drain one row at a time. */
  deleteSets: (ids: string[]) => Promise<void>;
  addSlide: (setId: string, slide: Omit<Slide, "id">) => string;
  updateSlide: (setId: string, slideId: string, patch: Partial<Slide>) => void;
  removeSlide: (setId: string, slideId: string) => void;
  /** `drop`: which slide was dragged and, when it was dropped right after a
   *  tile, that tile, so it joins the tile's section (see sections.ts
   *  moveSlideKeepingSections). Without it the moved slide is inferred. */
  reorderSlides: (
    setId: string,
    ids: string[],
    drop?: { movedId: string; joinAfterId?: string },
  ) => void;
  createGathering: (name: string) => string;
  renameGathering: (id: string, name: string) => void;
  deleteGathering: (id: string) => void;
  addSetToGathering: (gatheringId: string, setId: string) => void;
  removeSetFromGathering: (gatheringId: string, setIdOrIndex: string | number) => void;
  reorderGatheringSets: (gatheringId: string, setIds: string[]) => void;
  /** Set this gathering live (and take all others offline). Supabase is the
   *  source of truth; Dexie/Zustand are updated to reflect it. */
  goLive: (gatheringId: string) => Promise<void>;
  /** End the live session for this gathering. Supabase is the source of truth. */
  endSession: (gatheringId: string) => Promise<void>;
  /** Push the leader's hidden-section map to Supabase so the congregant phone
   *  view (g/<token>) drops the same sections. Server-authoritative, live-only:
   *  reset to `{}` by goLive at the start of each session. No-op when signed
   *  out. */
  pushHiddenSections: (gatheringId: string, hiddenBySet: Record<string, string[]>) => Promise<void>;
  /** Push the leader's song arrangements (set id → ordered section keys) the
   *  same way, for the phone view. Saved per gathering, like hidden sections. */
  pushArrangements: (gatheringId: string, bySet: Record<string, string[]>) => Promise<void>;
  /** Push the leader's key and capo per song (see lib/lead-chords.ts) the same
   *  way, for the phone view. Saved per gathering, never on the song. */
  pushLeadChords: (gatheringId: string, bySet: LeadBySet) => Promise<void>;
  /** Hydrate local `is_live` from Supabase (the source of truth). Call on
   *  login / session restore. No-op when signed out. */
  refreshLiveState: () => Promise<void>;
  /** Null out local `is_live` for all gatherings. Call on logout — no local
   *  truth is held while signed out. */
  nullLocalLiveState: () => Promise<void>;
  /** Populate store from Dexie — call once on app mount. */
  loadFromDb: () => Promise<void>;
  /** Hoist legacy inline base64 slide images into R2, one set at a time.
   *  Idempotent, resumable, and a no-op when signed out or already clean. */
  migrateInlineImages: () => Promise<void>;
}

// Guards against a second migration pass starting while one is in flight (the
// effect that calls it re-runs whenever the session or sync dialog changes).
let imageMigrationRunning = false;

// Bumped on every local settings change, so a settings read that was in
// flight when the user clicked doesn't overwrite the click when it lands.
let settingsEpoch = 0;

// The background's account write, debounced so dragging the Dim slider sends
// one save, not one per step. `backgroundEpoch` plays settingsEpoch's part.
let backgroundEpoch = 0;
let backgroundTimer: ReturnType<typeof setTimeout> | null = null;
function queueBackgroundSave(b: Background) {
  if (!useAuthStore.getState().session) return;
  if (backgroundTimer) clearTimeout(backgroundTimer);
  backgroundTimer = setTimeout(() => {
    backgroundTimer = null;
    void saveAccountBackground(b);
  }, 500);
}

// The templates' and fade time's account write (lib/slide-settings.ts),
// debounced like the background's. Only the fields changed since the last
// save are sent.
let slideSettingsEpoch = 0;
let slideSettingsTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSlideSettings: Partial<SlideSettings> = {};
function queueSlideSettingsSave(patch: Partial<SlideSettings>) {
  slideSettingsEpoch += 1;
  if (!useAuthStore.getState().session) return;
  pendingSlideSettings = { ...pendingSlideSettings, ...patch };
  if (slideSettingsTimer) clearTimeout(slideSettingsTimer);
  slideSettingsTimer = setTimeout(() => {
    slideSettingsTimer = null;
    const next = pendingSlideSettings;
    pendingSlideSettings = {};
    void saveAccountSlideSettings(next);
  }, 500);
}

// This device's copy of each slide setting, mirrored to the other windows.
function mirror(key: string, stored: string, message: unknown) {
  try {
    localStorage.setItem(key, stored);
    new BroadcastChannel(key).postMessage(message);
  } catch {}
}
function applySongTemplate(t: SetTemplate) {
  mirror(TEMPLATE_KEY, JSON.stringify(t), t);
}
function applyScriptureTemplate(t: SetTemplate) {
  mirror(SCRIPTURE_TEMPLATE_KEY, JSON.stringify(t), t);
}
function applyFadeMs(ms: number) {
  mirror(FADE_KEY, String(ms), ms);
}

function applyBackground(next: Background) {
  writeLocalBackground(next);
  try {
    new BroadcastChannel(BACKGROUND_KEY).postMessage(next);
  } catch {}
}

export const useLibrary = create<LibraryState>()((set, get) => ({
  sets: {},
  order: [],
  gatherings: {},
  gatheringOrder: [],
  libraryLoaded: false,
  activeWorkspace: typeof window !== "undefined" ? readActiveWorkspace() : "personal",
  activeWorkspaceName: typeof window !== "undefined" ? readActiveWorkspaceName() : "",
  groups: [],
  workspaceSettings:
    typeof window !== "undefined" ? readLocalPersonalSettings() : DEFAULT_WORKSPACE_SETTINGS,
  songTemplate: typeof window !== "undefined" ? readSongTemplate() : { ...DEFAULT_SONG_TEMPLATE },
  scriptureTemplate:
    typeof window !== "undefined" ? readScriptureTemplate() : { ...DEFAULT_SCRIPTURE_TEMPLATE },
  background:
    typeof window !== "undefined" ? readLocalBackground(readSongTemplate()) : readLocalBackground(),
  fadeMs: typeof window !== "undefined" ? readFadeMs() : 0,

  loadFromDb: async () => {
    const [allSets, allGatherings] = await Promise.all([
      db.sets.toArray(),
      db.gatherings.toArray(),
    ]);
    set({
      ...buildLibraryState(allSets, allGatherings, get().activeWorkspace),
      libraryLoaded: true,
    });
  },

  setActiveWorkspace: async (ws) => {
    const name = ws === "personal" ? "" : (get().groups.find((g) => g.id === ws)?.name ?? "");
    try {
      localStorage.setItem(WORKSPACE_KEY, ws);
      localStorage.setItem(WORKSPACE_NAME_KEY, name);
    } catch {}
    // Render IMMEDIATELY from what's already in Dexie — switching workspace must
    // feel instant even with a large library. Any newer group content is pulled
    // in the background afterwards and re-derived when it lands, so we never block
    // the switch on a network round-trip.
    const [allSets, allGatherings] = await Promise.all([
      db.sets.toArray(),
      db.gatherings.toArray(),
    ]);
    set({
      activeWorkspace: ws,
      activeWorkspaceName: name,
      ...buildLibraryState(allSets, allGatherings, ws),
    });
    void get().refreshWorkspaceSettings();
    if (ws !== "personal") {
      (async () => {
        try {
          await syncGroups();
          // Only re-derive if the user is still on this workspace.
          if (get().activeWorkspace === ws) await get().loadFromDb();
        } catch {}
      })();
    }
  },

  refreshWorkspaceSettings: async () => {
    const ws = get().activeWorkspace;
    const personal = ws === "personal";
    const epoch = settingsEpoch;
    const fetched = await fetchWorkspaceSettings({ groupId: personal ? null : ws });
    // Only apply if the user is still on this workspace (a switch may have
    // raced the read), nothing was changed here meanwhile (a read in flight
    // when a toggle was clicked would land its stale value over the click,
    // and the toggle flickered back), and the read succeeded.
    if (!fetched || get().activeWorkspace !== ws || epoch !== settingsEpoch) return;
    const signedIn = !!useAuthStore.getState().session;
    if (personal && signedIn && !fetched.exists) {
      // First sign-in with no account row: a choice made signed out on this
      // device becomes the account's, rather than being reset to the defaults.
      const local = readLocalPersonalSettings();
      set({ workspaceSettings: local });
      if (
        local.multiLanguage !== DEFAULT_WORKSPACE_SETTINGS.multiLanguage ||
        local.language !== DEFAULT_WORKSPACE_SETTINGS.language ||
        local.arrangements !== DEFAULT_WORKSPACE_SETTINGS.arrangements
      ) {
        await saveWorkspaceSettings({ groupId: null }, local);
      }
      return;
    }
    set({ workspaceSettings: fetched.settings });
    if (personal) writeLocalPersonalSettings(fetched.settings);
  },

  updateWorkspaceSettings: async (patch) => {
    const ws = get().activeWorkspace;
    const personal = ws === "personal";
    const before = get().workspaceSettings;
    const next = { ...before, ...patch };
    settingsEpoch += 1;
    set({ workspaceSettings: next });
    if (personal) writeLocalPersonalSettings(next);
    // Signed out, the device copy IS the personal workspace's settings.
    if (!useAuthStore.getState().session) return personal;
    const ok = await saveWorkspaceSettings({ groupId: personal ? null : ws }, patch);
    if (!ok && get().activeWorkspace === ws) {
      set({ workspaceSettings: before });
      if (personal) writeLocalPersonalSettings(before);
    }
    return ok;
  },

  loadGroups: async () => {
    const groups = await fetchMyGroups();
    // A failed fetch (offline, transient) leaves the list as it was: an empty
    // list here would drop the switcher's groups and kick the active workspace
    // back to Personal on every network blip.
    if (!groups) return;
    set({ groups });
    // Saved for the next page load, so the switcher has the list at once.
    const userId = useAuthStore.getState().session?.user.id;
    if (userId) writeCachedGroups(localStorage, userId, groups);
    // Refresh the cached active-group name now that the list is known.
    const activeWs = get().activeWorkspace;
    if (activeWs !== "personal") {
      const name = groups.find((g) => g.id === activeWs)?.name;
      if (name && name !== get().activeWorkspaceName) {
        set({ activeWorkspaceName: name });
        try {
          localStorage.setItem(WORKSPACE_NAME_KEY, name);
        } catch {}
      }
    }
    // If the active workspace is a group I'm no longer in (removed/left), fall
    // back to Personal so the library isn't stuck on an empty, inaccessible view.
    const ws = get().activeWorkspace;
    if (ws !== "personal" && !groups.some((g) => g.id === ws)) {
      await get().setActiveWorkspace("personal");
    }
  },

  shareSetsToGroup: async (setIds, groupId) => {
    await shareSetsToGroupRemote(setIds, groupId);
    // Optimistically tag locally so they appear in the group immediately; sync
    // reconciles the authoritative grants.
    const updates: PhytoSet[] = [];
    for (const id of setIds) {
      const s = await db.sets.get(id);
      if (s && !(s.groupIds ?? []).includes(groupId)) {
        updates.push({ ...s, groupIds: [...(s.groupIds ?? []), groupId] });
      }
    }
    if (updates.length) await db.sets.bulkPut(updates);
    pingGroupsChanged([groupId]); // members re-pull the new grants live
  },

  unshareSetFromGroup: async (setId, groupId) => {
    await removeSetFromGroup(setId, groupId);
    // A retracted set leaves the group's gatherings too (as it does when a
    // member leaves), or they'd keep a reference members can no longer read.
    // Every group gathering has a local copy (syncGroups pulls them all), so
    // strip it locally and push: the owner path or the shared-gathering path
    // rewrites the gathering_sets rows either way.
    const affected = (await db.gatherings.toArray()).filter(
      (p) => p.group_id === groupId && p.setIds.includes(setId),
    );
    if (affected.length) {
      const now = Date.now();
      const stripped = affected.map((p) => ({
        ...p,
        setIds: p.setIds.filter((sid) => sid !== setId),
        updatedAt: now,
      }));
      await db.gatherings.bulkPut(stripped);
      for (const p of stripped) schedulePush({ gathering: p.id });
    }
    const s = await db.sets.get(setId);
    if (!s) {
      pingGroupsChanged([groupId]);
      return;
    }
    const groupIds = (s.groupIds ?? []).filter((g) => g !== groupId);
    // A FOREIGN set (someone else's, admin-removed) with no groups left is no
    // longer accessible to me — drop the local copy. My own sets are kept.
    if (s.shared && groupIds.length === 0) await db.sets.delete(setId);
    else await db.sets.put({ ...s, groupIds });
    pingGroupsChanged([groupId]); // members re-pull the retraction live
  },

  shareCatalogueToGroup: async (groupId) => {
    const mine = (await db.sets.toArray()).filter((s) => !s.shared).map((s) => s.id);
    await get().shareSetsToGroup(mine, groupId);
  },

  leaveGroupById: async (groupId) => {
    // Pull my sets out of the group (and its gatherings) WHILE I still have
    // access, then delete my membership.
    await removeMyContributionsFromGroup(groupId);
    pingGroupsChanged([groupId]); // members re-pull the removals live
    const ok = await leaveGroup(groupId);
    if (ok) await get()._afterLeaveOrDeleteGroup(groupId, "leave");
    return ok;
  },

  deleteGroupById: async (groupId) => {
    const ok = await deleteGroup(groupId);
    if (ok) await get()._afterLeaveOrDeleteGroup(groupId, "delete");
    return ok;
  },

  // Shared cleanup after leaving or deleting a group: strip the group's grants
  // off my own local sets, settle the group's gatherings, prune foreign sets I
  // no longer see, refresh the group list, and fall back to Personal if I was
  // viewing that group.
  _afterLeaveOrDeleteGroup: async (groupId, mode) => {
    const mineTagged = (await db.sets.toArray()).filter(
      (s) => !s.shared && (s.groupIds ?? []).includes(groupId),
    );
    if (mineTagged.length) {
      await db.sets.bulkPut(
        mineTagged.map((s) => ({
          ...s,
          groupIds: (s.groupIds ?? []).filter((g) => g !== groupId),
        })),
      );
    }
    // The group's gatherings, locally. Neither path is reached by sync any more
    // (group gatherings sync per group, and this group is gone from my list),
    // so settle them here to match what happened remotely:
    //  - leave: the group keeps every gathering, mine included (group_id lives
    //    on the row), so drop all local copies; rejoining pulls them back.
    //  - delete: the FK sets group_id NULL, so each gathering becomes its
    //    contributor's personal one — mine turn personal, others' are dropped.
    const groupGatherings = (await db.gatherings.toArray()).filter((p) => p.group_id === groupId);
    if (groupGatherings.length) {
      if (mode === "leave") {
        await db.gatherings.bulkDelete(groupGatherings.map((p) => p.id));
      } else {
        const foreign = groupGatherings.filter((p) => p.shared);
        const mine = groupGatherings.filter((p) => !p.shared);
        if (foreign.length) await db.gatherings.bulkDelete(foreign.map((p) => p.id));
        if (mine.length) {
          await db.gatherings.bulkPut(mine.map((p) => ({ ...p, group_id: undefined })));
        }
      }
    }
    try {
      await syncGroups();
    } catch {}
    await get().loadGroups();
    if (get().activeWorkspace === groupId) {
      await get().setActiveWorkspace("personal");
    } else {
      await get().loadFromDb();
    }
  },

  migrateInlineImages: async () => {
    if (imageMigrationRunning) return;
    if (!useAuthStore.getState().session) return;
    imageMigrationRunning = true;
    try {
      // Snapshot the ids up front — updateSet below rewrites the store as we go.
      const pending = Object.values(get().sets)
        .filter((s) => hasInlineImages(s.slides))
        .map((s) => s.id);

      for (const id of pending) {
        // Signing out mid-pass drops the upload token; stop rather than churn
        // through sets that can only fail.
        if (!useAuthStore.getState().session) break;
        // Re-read: a merge may have replaced or removed this set since the snapshot.
        const current = get().sets[id];
        if (!current || !hasInlineImages(current.slides)) continue;

        const { slides, moved } = await migrateSetImagesToR2(current.slides);
        // Any slide that failed to upload keeps its data URL and is picked up
        // by the next pass, so a partial result is still worth persisting.
        if (moved > 0) get().updateSet(id, { slides });
      }
    } finally {
      imageMigrationRunning = false;
    }
  },

  setSongTemplate: (patch) => {
    const next = { ...get().songTemplate, ...patch };
    set({ songTemplate: next });
    applySongTemplate(next);
    queueSlideSettingsSave({ songTemplate: next });
  },

  setScriptureTemplate: (patch) => {
    const next = { ...get().scriptureTemplate, ...patch };
    set({ scriptureTemplate: next });
    applyScriptureTemplate(next);
    queueSlideSettingsSave({ scriptureTemplate: next });
  },

  refreshSlideSettings: async () => {
    const epoch = slideSettingsEpoch;
    const fetched = await fetchAccountSlideSettings();
    // A read in flight when something was changed here would undo the change.
    if (!fetched || epoch !== slideSettingsEpoch || slideSettingsTimer) return;
    const { songTemplate, scriptureTemplate, fadeMs } = get();
    const { adopt, upload } = planSlideSettingsSync(fetched, {
      songTemplate,
      scriptureTemplate,
      fadeMs,
    });
    // The account has none yet: this device's choice becomes the account's.
    if (Object.keys(upload).length) void saveAccountSlideSettings(upload);
    if (!Object.keys(adopt).length) return;
    set(adopt);
    if (adopt.songTemplate) applySongTemplate(adopt.songTemplate);
    if (adopt.scriptureTemplate) applyScriptureTemplate(adopt.scriptureTemplate);
    if (adopt.fadeMs !== undefined) applyFadeMs(adopt.fadeMs);
  },

  setBackground: (patch) => {
    const next = parseBackground({ ...get().background, ...patch }) ?? get().background;
    backgroundEpoch += 1;
    set({ background: next });
    applyBackground(next);
    queueBackgroundSave(next);
  },

  refreshBackground: async () => {
    const epoch = backgroundEpoch;
    const fetched = await fetchAccountBackground();
    // A read in flight when something was changed here would undo the change.
    if (!fetched || epoch !== backgroundEpoch || backgroundTimer) return;
    const local = get().background;
    if (!fetched.background) {
      // The account has none yet: this device's choice becomes the account's.
      if (!isDefaultBackground(local)) void saveAccountBackground(local);
      return;
    }
    if (sameBackground(fetched.background, local)) return;
    set({ background: fetched.background });
    applyBackground(fetched.background);
  },

  setFadeMs: (ms) => {
    set({ fadeMs: ms });
    applyFadeMs(ms);
    queueSlideSettingsSave({ fadeMs: ms });
  },

  createSet: (newSet) => {
    const id = uid();
    const now = Date.now();
    const ws = get().activeWorkspace;
    const inGroup = ws !== "personal";
    const record: PhytoSet = {
      ...newSet,
      id,
      createdAt: now,
      updatedAt: now,
      // Created inside a group: still my own set, optimistically tagged so it shows
      // in the group right away; the grant row is created once the set lands.
      groupIds: inGroup ? [ws] : undefined,
    };
    // Until the grant row exists, group sync must keep the optimistic tag, or
    // the new set drops out of the group view mid-create.
    if (inGroup) markGroupGrantPending(id, ws);
    set((s) => ({
      sets: { ...s.sets, [id]: record },
      order: [id, ...s.order],
    }));
    db.sets.put(record).then(async () => {
      if (inGroup) {
        // Push the set first so the group_sets FK resolves, then grant.
        try {
          await pushToSupabase({ setIds: [id], gatheringIds: [] });
          await shareSetsToGroupRemote([id], ws);
        } finally {
          clearGroupGrantPending(id, ws);
        }
      } else {
        schedulePush({ set: id });
      }
    });
    return id;
  },

  updateSet: (id, patch) =>
    set((s) => {
      const d = s.sets[id];
      if (!d) return s;
      const updated = { ...d, ...patch, updatedAt: Date.now() };
      db.sets.put(updated).then(() => schedulePush({ set: id }));
      // Keep live slideId at same position index when slides are regenerated.
      if (patch.slides) {
        const live = useLive.getState();
        if (live.setId === id && !patch.slides.find((sl) => sl.id === live.slideId)) {
          const oldIdx = d.slides.findIndex((sl) => sl.id === live.slideId);
          const newSlide = patch.slides[Math.min(Math.max(oldIdx, 0), patch.slides.length - 1)];
          if (newSlide) useLive.getState().setLive({ slideId: newSlide.id });
        }
      }
      return { sets: { ...s.sets, [id]: updated } };
    }),

  deleteSet: async (id) => {
    // A foreign (shared-with-me) set: "delete" removes only MY copy and my grant,
    // never the owner's set. Handled off the personal delete/tombstone path.
    if (get().sets[id]?.shared) {
      await removeSharedSet(id);
      set((s) => {
        const { [id]: _gone, ...rest } = s.sets;
        return { sets: rest, order: s.order.filter((x) => x !== id) };
      });
      const gatherings = get().gatherings;
      const toUpdate: Gathering[] = [];
      for (const p of Object.values(gatherings)) {
        if (p.setIds.includes(id)) {
          toUpdate.push({
            ...p,
            setIds: p.setIds.filter((sid) => sid !== id),
            updatedAt: Date.now(),
          });
        }
      }
      if (toUpdate.length) {
        await Promise.all(toUpdate.map((p) => db.gatherings.put(p)));
        set((s) => ({
          gatherings: { ...s.gatherings, ...Object.fromEntries(toUpdate.map((p) => [p.id, p])) },
        }));
        for (const p of toUpdate) schedulePush({ gathering: p.id });
      }
      return;
    }
    // Serialize against pushes/merges under the shared sync lock so an in-flight
    // push (holding a pre-delete Dexie snapshot) can't re-upsert this row.
    await withSyncLock(async () => {
      const removedSlides = get().sets[id]?.slides ?? [];
      const session = useAuthStore.getState().session;
      if (session) {
        const { error } = await supabase
          .from("sets")
          .delete()
          .eq("id", id)
          .eq("user_id", session.user.id);
        if (error) console.error("[deleteSet] Supabase delete error:", error);
        // The grants and shares cascade with the row; delete them explicitly
        // too, so members and grantees stop seeing the set even on a database
        // where the cascade is missing (a lingering grant kept a deleted set
        // in a member's catalogue).
        await Promise.all([
          supabase.from("group_sets").delete().eq("set_id", id),
          supabase.from("set_shares").delete().eq("set_id", id),
        ]);
        // Tombstone so other devices holding a copy delete it instead of
        // pushing it back (sync.ts remotelyDeleted).
        await recordDeletions("set", [id]);
      }
      await db.sets.delete(id);
      purgeUploadedMedia(removedSlides);
      set((s) => {
        const { [id]: _gone, ...rest } = s.sets;
        return { sets: rest, order: s.order.filter((x) => x !== id) };
      });
      // Remove deleted set from all gatherings to avoid FK violations on next push
      const gatherings = get().gatherings;
      const toUpdate: Gathering[] = [];
      for (const p of Object.values(gatherings)) {
        if (p.setIds.includes(id)) {
          toUpdate.push({ ...p, setIds: p.setIds.filter((s) => s !== id), updatedAt: Date.now() });
        }
      }
      if (toUpdate.length) {
        await Promise.all(toUpdate.map((p) => db.gatherings.put(p)));
        set((s) => ({
          gatherings: { ...s.gatherings, ...Object.fromEntries(toUpdate.map((p) => [p.id, p])) },
        }));
        for (const p of toUpdate) schedulePush({ gathering: p.id });
      }
    });
  },

  deleteSets: async (ids) => {
    if (ids.length === 0) return;
    const current = get().sets;
    // Foreign (shared-with-me) sets: remove only my copy + grant, never the
    // owner's set. Owned sets take the personal delete/tombstone path.
    const sharedIds = ids.filter((id) => current[id]?.shared);
    const ownedIds = ids.filter((id) => !current[id]?.shared);
    for (const id of sharedIds) await removeSharedSet(id);

    await withSyncLock(async () => {
      const idSet = new Set(ownedIds);
      const removedSlides = ownedIds.flatMap((id) => current[id]?.slides ?? []);
      const session = useAuthStore.getState().session;
      if (session && idSet.size) {
        const { error } = await supabase
          .from("sets")
          .delete()
          .in("id", [...idSet])
          .eq("user_id", session.user.id);
        if (error) console.error("[deleteSets] Supabase delete error:", error);
        // Tombstones so other devices holding copies delete them instead of
        // pushing them back (sync.ts remotelyDeleted).
        await recordDeletions("set", [...idSet]);
      }
      if (idSet.size) await db.sets.bulkDelete([...idSet]);
      purgeUploadedMedia(removedSlides);
      // Update the store and strip gatherings for ALL removed sets (owned + shared).
      const allRemoved = new Set(ids);
      set((s) => {
        const rest = { ...s.sets };
        for (const id of allRemoved) delete rest[id];
        return { sets: rest, order: s.order.filter((x) => !allRemoved.has(x)) };
      });
      const gatherings = get().gatherings;
      const toUpdate: Gathering[] = [];
      for (const p of Object.values(gatherings)) {
        if (p.setIds.some((sid) => allRemoved.has(sid))) {
          toUpdate.push({
            ...p,
            setIds: p.setIds.filter((sid) => !allRemoved.has(sid)),
            updatedAt: Date.now(),
          });
        }
      }
      if (toUpdate.length) {
        await Promise.all(toUpdate.map((p) => db.gatherings.put(p)));
        set((s) => ({
          gatherings: { ...s.gatherings, ...Object.fromEntries(toUpdate.map((p) => [p.id, p])) },
        }));
        for (const p of toUpdate) schedulePush({ gathering: p.id });
      }
    });
  },

  addSlide: (setId, slide) => {
    const id = uid();
    set((s) => {
      const d = s.sets[setId];
      if (!d) return s;
      const updated = { ...d, slides: [...d.slides, { ...slide, id }], updatedAt: Date.now() };
      db.sets.put(updated).then(() => schedulePush({ set: setId }));
      return { sets: { ...s.sets, [setId]: updated } };
    });
    return id;
  },

  updateSlide: (setId, slideId, patch) =>
    set((s) => {
      const d = s.sets[setId];
      if (!d) return s;
      const updated = {
        ...d,
        slides: d.slides.map((sl) => (sl.id === slideId ? { ...sl, ...patch } : sl)),
        updatedAt: Date.now(),
      };
      db.sets.put(updated).then(() => schedulePush({ set: setId }));
      return { sets: { ...s.sets, [setId]: updated } };
    }),

  removeSlide: (setId, slideId) =>
    set((s) => {
      const d = s.sets[setId];
      if (!d) return s;
      const removed = d.slides.find((sl) => sl.id === slideId);
      const updated = {
        ...d,
        slides: keepFirstSection(
          d.slides.filter((sl) => sl.id !== slideId),
          removed?.sectionBefore,
        ),
        updatedAt: Date.now(),
      };
      db.sets.put(updated).then(() => schedulePush({ set: setId }));
      if (removed) purgeUploadedMedia([removed]);
      return { sets: { ...s.sets, [setId]: updated } };
    }),

  reorderSlides: (setId, ids, drop) =>
    set((s) => {
      const d = s.sets[setId];
      if (!d) return s;
      const map = new Map(d.slides.map((sl) => [sl.id, sl]));
      // Sections follow the slides around the drop point (see sections.ts).
      const next = ids.map((i) => map.get(i)!).filter(Boolean);
      const slides = moveSlideKeepingSections(
        d.slides,
        next,
        drop?.movedId ?? movedSlideId(d.slides, next),
        drop?.joinAfterId,
      );
      const updated = { ...d, slides, updatedAt: Date.now() };
      db.sets.put(updated).then(() => schedulePush({ set: setId }));
      return { sets: { ...s.sets, [setId]: updated } };
    }),

  createGathering: (name) => {
    const id = uid();
    const now = Date.now();
    // Gatherings are workspace-scoped: one created in a group belongs to it.
    const ws = get().activeWorkspace;
    const record: Gathering = {
      id,
      name,
      setIds: [],
      share_token: nanoid(10),
      is_live: false,
      live_started_at: null,
      createdAt: now,
      updatedAt: now,
      group_id: ws === "personal" ? undefined : ws,
    };
    set((s) => ({
      gatherings: { ...s.gatherings, [id]: record },
      gatheringOrder: [id, ...s.gatheringOrder],
    }));
    db.gatherings.put(record).then(() => schedulePush({ gathering: id }));
    return id;
  },

  renameGathering: (id, name) =>
    set((s) => {
      const p = s.gatherings[id];
      if (!p) return s;
      const updated = { ...p, name, updatedAt: Date.now() };
      db.gatherings.put(updated).then(() => schedulePush({ gathering: id }));
      return { gatherings: { ...s.gatherings, [id]: updated } };
    }),

  deleteGathering: async (id) => {
    // Someone else's group gathering (only the group admin can delete it) goes
    // through the admin RPC, which also tombstones it for its owner.
    const existing = get().gatherings[id];
    const isForeign = !!existing?.shared;
    const groupId = existing?.group_id ?? null;
    // Gone from the screen at the click. The server delete below can wait
    // seconds for a running sync pass, so the id stays hidden from every
    // re-derive until it has finished.
    markGatheringDeleting(id);
    set((s) => {
      const { [id]: _gone, ...rest } = s.gatherings;
      return { gatherings: rest, gatheringOrder: s.gatheringOrder.filter((x) => x !== id) };
    });
    // Serialize against pushes/merges so an in-flight push can't re-upsert this
    // gathering (or its gathering_sets) from a pre-delete Dexie snapshot.
    try {
      await withSyncLock(async () => {
        const session = useAuthStore.getState().session;
        if (session) {
          const userId = session.user.id;
          if (isForeign) {
            // Another member's group gathering (only the group admin sees Delete):
            // the RPC deletes it and its slots and tombstones it for its owner, so
            // the owner's devices drop their copy instead of pushing it back.
            const { error } = await supabase.rpc("delete_group_gathering", { p_id: id });
            if (error) console.error("[deleteGathering] delete_group_gathering error:", error);
          } else {
            const { error: gsErr } = await supabase
              .from("gathering_sets")
              .delete()
              .eq("gathering_id", id);
            if (gsErr) console.error("[deleteGathering] gathering_sets delete error:", gsErr);
            const { error: gErr } = await supabase
              .from("gatherings")
              .delete()
              .eq("id", id)
              .eq("user_id", userId);
            if (gErr) console.error("[deleteGathering] gatherings delete error:", gErr);
            // Tombstone my own row so my other devices delete their copy instead
            // of pushing it back (sync.ts remotelyDeleted).
            await recordDeletions("gathering", [id]);
          }
        }

        await db.gatherings.delete(id);
      });
    } finally {
      clearGatheringDeleting(id);
    }
    if (groupId) pingGroupsChanged([groupId]); // members prune it live
  },

  addSetToGathering: (gatheringId, setId) =>
    set((s) => {
      const p = s.gatherings[gatheringId];
      if (!p) return s;
      const updated = { ...p, setIds: [...p.setIds, setId], updatedAt: Date.now() };
      db.gatherings.put(updated).then(() => schedulePush({ gathering: gatheringId }));
      return { gatherings: { ...s.gatherings, [gatheringId]: updated } };
    }),

  removeSetFromGathering: (gatheringId, setIdOrIndex) =>
    set((s) => {
      const p = s.gatherings[gatheringId];
      if (!p) return s;
      let setIds: string[];
      if (typeof setIdOrIndex === "number") {
        setIds = p.setIds.filter((_, i) => i !== setIdOrIndex);
      } else {
        const idx = p.setIds.indexOf(setIdOrIndex);
        if (idx === -1) return s;
        setIds = p.setIds.filter((_, i) => i !== idx);
      }
      const updated = { ...p, setIds, updatedAt: Date.now() };
      db.gatherings.put(updated).then(() => schedulePush({ gathering: gatheringId }));
      return { gatherings: { ...s.gatherings, [gatheringId]: updated } };
    }),

  reorderGatheringSets: (gatheringId, setIds) =>
    set((s) => {
      const p = s.gatherings[gatheringId];
      if (!p) return s;
      const updated = { ...p, setIds, updatedAt: Date.now() };
      db.gatherings.put(updated).then(() => schedulePush({ gathering: gatheringId }));
      return { gatherings: { ...s.gatherings, [gatheringId]: updated } };
    }),

  goLive: async (gatheringId) => {
    const { gatherings } = get();
    const target = gatherings[gatheringId];
    if (!target) {
      console.error("[goLive] aborted — gathering not found in store:", gatheringId);
      return;
    }
    const session = useAuthStore.getState().session;
    if (!session) {
      console.error("[goLive] aborted — no session");
      return;
    }
    const userId = session.user.id;
    // "One live per scope": a group has one live gathering (shared across its
    // members); Personal has its own, independent one. So going live takes offline
    // only the OTHER gatherings in the same scope, and Personal and each group
    // never disturb each other.
    const groupId = target.group_id ?? null;
    const sameScope = (p: Gathering) => (groupId ? p.group_id === groupId : !p.group_id);

    // ── Supabase (source of truth) ────────────────────────────────────────────
    // 1. Take every other gathering in this scope offline first, so there is
    //    never a window with two live rows in the scope.
    const offlineOthers = supabase
      .from("gatherings")
      .update({ is_live: false })
      .neq("id", gatheringId);
    const { error: offlineErr } = await (groupId
      ? offlineOthers.eq("group_id", groupId) // any member's row in the group
      : offlineOthers.eq("user_id", userId).is("group_id", null)); // my personal only
    if (offlineErr) {
      console.error("[goLive] offline-others error:", offlineErr);
      throw offlineErr;
    }

    // 2. Flip the target live. `live_started_at` starts the 14-day expiry clock; the
    //    DB trigger stamps it too, but sending it explicitly restarts an EXPIRED
    //    session. A foreign group gathering (owned by another member) is UPDATEd
    //    in place so its ownership survives; my own is upserted so a never-pushed
    //    gathering is created atomically.
    const liveStartedAt = Date.now();
    const liveErr = target.shared
      ? (
          await supabase
            .from("gatherings")
            .update({ is_live: true, live_started_at: new Date(liveStartedAt).toISOString() })
            .eq("id", target.id)
        ).error
      : (
          await supabase.from("gatherings").upsert(
            {
              id: target.id,
              user_id: userId,
              title: target.name,
              share_token: target.share_token,
              group_id: groupId,
              is_live: true,
              live_started_at: new Date(liveStartedAt).toISOString(),
              // NOTE: hidden_sections is deliberately NOT written here — section
              // hiding is a saved per-gathering setting that persists across
              // sessions, so going live must leave it untouched.
              current_set_index: 0,
              current_slide_index: 0,
              created_at: new Date(target.createdAt).toISOString(),
              updated_at: new Date(target.updatedAt).toISOString(),
            },
            { onConflict: "id" },
          )
        ).error;
    if (liveErr) {
      console.error("[goLive] live write error:", liveErr);
      throw liveErr;
    }
    // His going-live rhythm (-.-.), wherever Go live was tapped.
    hapticRhythm("goLive");

    // ── Reflect into Dexie + Zustand (do NOT bump updatedAt — is_live is not a
    //    synced content change, and bumping it would trigger a false conflict).
    //    Only same-scope gatherings are taken offline locally, mirroring 1.
    const allGatherings = await db.gatherings.toArray();
    await db.transaction("rw", db.gatherings, async () => {
      for (const p of allGatherings) {
        if (p.id === gatheringId) {
          await db.gatherings.put({ ...p, is_live: true, live_started_at: liveStartedAt });
        } else if (p.is_live && sameScope(p)) {
          await db.gatherings.put({ ...p, is_live: false, live_started_at: null });
        }
      }
    });
    set((s) => {
      const updated = { ...s.gatherings };
      for (const id of Object.keys(updated)) {
        const p = updated[id];
        if (id === gatheringId) {
          updated[id] = { ...p, is_live: true, live_started_at: liveStartedAt };
        } else if (p.is_live && sameScope(p)) {
          updated[id] = { ...p, is_live: false, live_started_at: null };
        }
      }
      return { gatherings: updated };
    });
  },

  endSession: async (gatheringId) => {
    const { gatherings } = get();
    const target = gatherings[gatheringId];
    if (!target) return;
    const session = useAuthStore.getState().session;
    if (!session) {
      console.error("[endSession] aborted — no session");
      return;
    }

    // ── Supabase (source of truth) ────────────────────────────────────────────
    // My own row is scoped to me; a foreign group gathering is ended via the
    // group-member update policy (no user_id filter).
    const endUpdate = supabase.from("gatherings").update({ is_live: false }).eq("id", gatheringId);
    const { error } = await (target.shared ? endUpdate : endUpdate.eq("user_id", session.user.id));
    if (error) {
      console.error("[endSession] error:", error);
      throw error;
    }

    // ── Reflect locally without bumping updatedAt ─────────────────────────────
    const updated = { ...target, is_live: false, live_started_at: null };
    set((s) => ({ gatherings: { ...s.gatherings, [gatheringId]: updated } }));
    await db.gatherings.put(updated);
  },

  pushHiddenSections: async (gatheringId, hiddenBySet) => {
    const session = useAuthStore.getState().session;
    if (!session) return;
    // Only the sets actually in this gathering; a section key can't be hidden
    // for a set the viewer never sees, and this keeps the row small. Empty
    // arrays are dropped so an all-visible set doesn't linger in the map.
    const target = get().gatherings[gatheringId];
    const allowed = new Set(target?.setIds ?? []);
    const scoped: Record<string, string[]> = {};
    for (const [setId, keys] of Object.entries(hiddenBySet)) {
      if (allowed.has(setId) && keys.length > 0) scoped[setId] = keys;
    }
    // Server-authoritative session state, exactly like is_live: no updatedAt
    // bump (the DB trigger only advances it for title/share_token), and never
    // written back into Dexie/Zustand as content.
    // My own row is scoped to me; a foreign group gathering is written via the
    // group-member update policy (no user_id filter), like endSession.
    const update = supabase
      .from("gatherings")
      .update({ hidden_sections: scoped })
      .eq("id", gatheringId);
    const { error } = await (target?.shared ? update : update.eq("user_id", session.user.id));
    if (error) console.error("[pushHiddenSections] error:", error);
  },

  pushArrangements: async (gatheringId, bySet) => {
    const session = useAuthStore.getState().session;
    if (!session) return;
    // Same shape and rules as pushHiddenSections: only this gathering's sets,
    // empty entries dropped, no updatedAt bump, never written back as content.
    const target = get().gatherings[gatheringId];
    const allowed = new Set(target?.setIds ?? []);
    const scoped: Record<string, string[]> = {};
    for (const [setId, keys] of Object.entries(bySet)) {
      if (allowed.has(setId) && keys.length > 0) scoped[setId] = keys;
    }
    const update = supabase
      .from("gatherings")
      .update({ arrangements: scoped })
      .eq("id", gatheringId);
    const { error } = await (target?.shared ? update : update.eq("user_id", session.user.id));
    if (error) console.error("[pushArrangements] error:", error);
  },

  pushLeadChords: async (gatheringId, bySet) => {
    const session = useAuthStore.getState().session;
    if (!session) return;
    // Same rules as pushArrangements: only this gathering's sets, no updatedAt
    // bump, never written back as content.
    const target = get().gatherings[gatheringId];
    const allowed = new Set(target?.setIds ?? []);
    const scoped: LeadBySet = {};
    for (const [setId, lead] of Object.entries(bySet)) {
      if (allowed.has(setId)) scoped[setId] = lead;
    }
    const update = supabase
      .from("gatherings")
      .update({ lead_chords: scoped })
      .eq("id", gatheringId);
    const { error } = await (target?.shared ? update : update.eq("user_id", session.user.id));
    if (error) console.error("[pushLeadChords] error:", error);
  },

  refreshLiveState: async () => {
    const session = useAuthStore.getState().session;
    if (!session) return;
    // Scope the read to what this device can act on: my own gatherings plus
    // those of the groups I'm in, so a group's live session reflects for every
    // member. This must NOT be an unfiltered select: every gathering is publicly
    // readable (the share_token policy), so without a filter this poll would
    // pull the whole table for every account, every 12s, per tab.
    const localGatherings = await db.gatherings.toArray();
    const groupIds = new Set<string>(get().groups.map((g) => g.id));
    for (const p of localGatherings) if (p.group_id) groupIds.add(p.group_id);
    const uuidRe = /^[0-9a-f-]{36}$/i;
    const safeGroupIds = [...groupIds].filter((id) => uuidRe.test(id));
    const base = supabase.from("gatherings").select("id, is_live, live_started_at");
    const { data, error } = await (safeGroupIds.length
      ? base.or(`user_id.eq.${session.user.id},group_id.in.(${safeGroupIds.join(",")})`)
      : base.eq("user_id", session.user.id));
    if (error) {
      console.error("[refreshLiveState] error:", error);
      return;
    }
    // A row past its 14-day window is reported as not live, so the presenter's UI
    // agrees with what viewers actually get (see lib/live-session.ts).
    const liveById = new Map(
      (data ?? []).map((r) => {
        const live: LiveWindow = {
          is_live: (r.is_live as boolean) ?? false,
          live_started_at: r.live_started_at
            ? new Date(r.live_started_at as string).getTime()
            : null,
        };
        return [r.id as string, isLiveNow(live) ? live : { is_live: false, live_started_at: null }];
      }),
    );

    // Update only gatherings that exist on the server; leave local-only ones.
    await db.transaction("rw", db.gatherings, async () => {
      for (const p of localGatherings) {
        const live = liveById.get(p.id);
        if (!live) continue;
        if (p.is_live !== live.is_live || p.live_started_at !== live.live_started_at) {
          await db.gatherings.put({ ...p, ...live });
        }
      }
    });
    set((s) => {
      const updated = { ...s.gatherings };
      for (const id of Object.keys(updated)) {
        const live = liveById.get(id);
        if (live) updated[id] = { ...updated[id], ...live };
      }
      return { gatherings: updated };
    });
  },

  nullLocalLiveState: async () => {
    const localGatherings = await db.gatherings.toArray();
    await db.gatherings.bulkPut(
      localGatherings.map((p) => ({ ...p, is_live: null, live_started_at: null })),
    );
    set((s) => {
      const updated = { ...s.gatherings };
      for (const id of Object.keys(updated)) {
        updated[id] = { ...updated[id], is_live: null, live_started_at: null };
      }
      return { gatherings: updated };
    });
  },
}));

// Reactively mirror the in-memory store to Dexie. Dexie's `liveQuery` is
// cross-tab: any write in ANY tab/window (a local mutation, a sync merge, a push
// timestamp writeback, an import) re-emits here and re-derives the whole store.
// This is the load-bearing fix for multi-tab duplication — the store can never
// hold a stale id that was re-keyed/deleted in another tab, so mutations can't
// resurrect a deleted Dexie row. It also replaces the old `sync-complete` /
// `set-sync-v1` BroadcastChannels and the post-sync `loadFromDb()` calls.
if (typeof window !== "undefined") {
  liveQuery(() => Promise.all([db.sets.toArray(), db.gatherings.toArray()])).subscribe({
    next: ([allSets, allGatherings]) =>
      useLibrary.setState(
        buildLibraryState(allSets, allGatherings, useLibrary.getState().activeWorkspace),
      ),
    error: (err) => console.error("[store] liveQuery subscription error:", err),
  });
}

// Per-gathering section state for the presenter: the eye's hidden sections and
// the song arrangements, each keyed gathering id → set id → section keys. Keyed
// by gathering because the same set can sit in several gatherings with a
// different setup in each. Backed by sessionStorage so it survives leaving the
// presenter (home, set editor) and a gathering opened before in this tab shows
// its own state at once; the gathering's saved copy (Supabase) then replaces
// it. The two are kept apart, so switching Arrangements off brings the eye's
// hides back untouched.
const GATHERING_SECTIONS_KEY = "gathering-sections-v1";

type BySet = Record<string, string[]>;
type ByGathering = Record<string, BySet>;

interface SectionsState {
  hidden: ByGathering;
  arranged: ByGathering;
  /** The leader's key and capo per song (lib/lead-chords.ts), by gathering. */
  lead: Record<string, LeadBySet>;
}

function readGatheringSections(): SectionsState {
  const empty: SectionsState = { hidden: {}, arranged: {}, lead: {} };
  if (typeof window === "undefined") return empty;
  try {
    const raw = sessionStorage.getItem(GATHERING_SECTIONS_KEY);
    if (raw) return { ...empty, ...JSON.parse(raw) };
  } catch {}
  return empty;
}

function writeGatheringSections({ hidden, arranged, lead }: SectionsState) {
  try {
    sessionStorage.setItem(GATHERING_SECTIONS_KEY, JSON.stringify({ hidden, arranged, lead }));
  } catch {}
}

interface GatheringSectionsStore extends SectionsState {
  /** Gatherings whose saved state has been read this page load (or can't be). */
  loaded: Record<string, true>;
  setHidden: (gatheringId: string, setId: string, keys: string[]) => void;
  setArrangement: (gatheringId: string, setId: string, keys: string[]) => void;
  /** Replace a gathering's leader key and capo choices. */
  setLead: (gatheringId: string, bySet: LeadBySet) => void;
  /** Replace a gathering's state with its saved copy, and mark it loaded. */
  hydrate: (gatheringId: string, hidden: BySet, arranged: BySet) => void;
  markLoaded: (gatheringId: string) => void;
}
export const useGatheringSections = create<GatheringSectionsStore>((set) => ({
  ...readGatheringSections(),
  loaded: {},
  setHidden: (gid, setId, keys) =>
    set((s) => {
      const hidden = { ...s.hidden, [gid]: { ...s.hidden[gid], [setId]: keys } };
      writeGatheringSections({ ...s, hidden });
      return { hidden };
    }),
  setArrangement: (gid, setId, keys) =>
    set((s) => {
      const arranged = { ...s.arranged, [gid]: { ...s.arranged[gid], [setId]: keys } };
      writeGatheringSections({ ...s, arranged });
      return { arranged };
    }),
  setLead: (gid, bySet) =>
    set((s) => {
      const lead = { ...s.lead, [gid]: bySet };
      writeGatheringSections({ ...s, lead });
      return { lead };
    }),
  hydrate: (gid, h, a) =>
    set((s) => {
      const hidden = { ...s.hidden, [gid]: h };
      const arranged = { ...s.arranged, [gid]: a };
      writeGatheringSections({ ...s, hidden, arranged });
      return { hidden, arranged, loaded: { ...s.loaded, [gid]: true } };
    }),
  markLoaded: (gid) => set((s) => ({ loaded: { ...s.loaded, [gid]: true } })),
}));

/** True once a gathering's section state can be shown without first showing
 *  something else: it was read this page load, or this tab holds its own copy. */
export function gatheringSectionsReady(
  s: Pick<GatheringSectionsStore, "hidden" | "arranged" | "loaded">,
  gatheringId: string,
): boolean {
  return !!s.loaded[gatheringId] || gatheringId in s.hidden || gatheringId in s.arranged;
}

/** Load a gathering's saved hidden sections and arrangements (one read, so
 *  both land together) and replace its state in the presenter. Signed out,
 *  or on a failed read, the tab's own copy stands. */
export async function loadGatheringSections(gatheringId: string): Promise<void> {
  const store = useGatheringSections.getState();
  const session = useAuthStore.getState().session;
  if (!session) {
    store.markLoaded(gatheringId);
    return;
  }
  const { data, error } = await supabase
    .from("gatherings")
    .select("hidden_sections, arrangements")
    .eq("id", gatheringId)
    .eq("user_id", session.user.id)
    .maybeSingle();
  if (error || !data) {
    store.markLoaded(gatheringId);
    return;
  }
  store.hydrate(
    gatheringId,
    (data.hidden_sections as BySet | null) ?? {},
    (data.arrangements as BySet | null) ?? {},
  );
  // The leader's keys and capo, read on their own: a database without the
  // lead_chords column yet (2026-12-11-lead-chords.sql) must not stop the
  // sections above from loading. Then the tab's own copy stands.
  const lead = await supabase
    .from("gatherings")
    .select("lead_chords")
    .eq("id", gatheringId)
    .eq("user_id", session.user.id)
    .maybeSingle();
  if (!lead.error && lead.data) {
    store.setLead(gatheringId, parseLeadBySet(lead.data.lead_chords));
  }
}

// Ephemeral, non-persisted preview of the song template while the editor is
// open. When non-null, slide views should render with this draft instead of
// the saved `songTemplate` so the user can see changes live.
interface SongTemplateDraftStore {
  draft: SetTemplate | null;
  setDraft: (d: SetTemplate | null) => void;
}
export const useSongTemplateDraft = create<SongTemplateDraftStore>((set) => ({
  draft: null,
  setDraft: (d) => set({ draft: d }),
}));

// Ephemeral draft for scripture template preview.
interface ScriptureTemplateDraftStore {
  draft: SetTemplate | null;
  setDraft: (d: SetTemplate | null) => void;
}
export const useScriptureTemplateDraft = create<ScriptureTemplateDraftStore>((set) => ({
  draft: null,
  setDraft: (d) => set({ draft: d }),
}));

// --- Live presentation state, synced across windows via BroadcastChannel ---

const CHANNEL = "stage-live-v2";
const STORAGE_KEY = "stage-live-v2";

export interface LiveStore extends LiveState {
  setLive: (patch: Partial<LiveState>) => void;
  /** `occ`: which appearance of the slide in an arranged song (default 0). */
  go: (setId: string, slideId: string, occ?: number) => void;
  clearLive: () => void;
  toggleBlackout: () => void;
  toggleClear: () => void;
  /** Start/stop playback of the current video slide (broadcast to /output). */
  setVideoPlaying: (play: boolean) => void;
  /** Restart the current video from the beginning and play. */
  restartVideo: () => void;
  /** Marked by the output window when the current video finishes. */
  videoFinished: () => void;
  /** Jump the live video to `seconds` (the playbar), keeping it playing or
   *  paused as it was. */
  seekVideo: (seconds: number) => void;
}

const DEFAULT_VIDEO_CMD = { action: "pause" as const, nonce: 0 };

/** True when the live video slide is (intended to be) playing. */
export function isVideoPlaying(live: Pick<LiveState, "videoCmd" | "videoEnded">): boolean {
  const a = live.videoCmd?.action;
  return !live.videoEnded && (a === "play" || a === "restart");
}

function defaultLive(): LiveState {
  return {
    setId: null,
    slideId: null,
    slideOcc: 0,
    blackout: false,
    clear: false,
    blackoutFadeMs: 0,
    videoCmd: DEFAULT_VIDEO_CMD,
    videoEnded: false,
  };
}

// Computes the videoCmd for a freshly-shown slide: autoplay video slides start
// playing, everything else resets to paused so a prior video stops.
function videoCmdForSlide(
  setId: string,
  slideId: string,
  prevNonce: number,
): LiveState["videoCmd"] {
  const slide = useLibrary.getState().sets[setId]?.slides.find((s) => s.id === slideId);
  const action = slide?.kind === "video" && slide.autoplay ? "play" : "pause";
  return { action, nonce: prevNonce + 1 };
}

// When the live slide last changed, so a presenter opened after a long break
// starts fresh (lib/live-stale.ts).
const CHANGED_AT_KEY = "stage-live-changed-at";

function readInitial(): LiveState {
  if (typeof window === "undefined") return defaultLive();
  try {
    const at = Number(localStorage.getItem(CHANGED_AT_KEY));
    if (liveIsStale(at > 0 ? at : null, Date.now())) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultLive()));
      localStorage.removeItem(CHANGED_AT_KEY);
      return defaultLive();
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...defaultLive(), ...JSON.parse(raw) };
  } catch {}
  return defaultLive();
}

let bc: BroadcastChannel | null = null;
function getChannel() {
  if (typeof window === "undefined") return null;
  if (!bc) bc = new BroadcastChannel(CHANNEL);
  return bc;
}

export const useLive = create<LiveStore>((set, get) => ({
  ...readInitial(),
  setLive: (patch) => {
    const prev = get();
    set(patch);
    if (
      typeof window !== "undefined" &&
      (get().setId !== prev.setId || get().slideId !== prev.slideId)
    ) {
      try {
        localStorage.setItem(CHANGED_AT_KEY, String(Date.now()));
      } catch {}
    }
    const snapshot = liveSnapshot(get());
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      try {
        getChannel()?.postMessage(snapshot);
      } catch {}
    }
  },
  go: (setId, slideId, occ = 0) => {
    const videoCmd = videoCmdForSlide(setId, slideId, get().videoCmd?.nonce ?? 0);
    const slideOcc = occ;
    const refresh = refreshAfterGo(get(), setId, slideId, occ);
    if (get().blackout) {
      // Swap the slide silently under the blackout, then reveal with a fade.
      get().setLive({
        setId,
        slideId,
        slideOcc,
        clear: false,
        videoCmd,
        videoEnded: false,
        refresh,
      });
      if (typeof window !== "undefined") {
        setTimeout(() => get().setLive({ blackout: false, blackoutFadeMs: 500 }), 80);
      }
    } else {
      get().setLive({
        setId,
        slideId,
        slideOcc,
        blackout: false,
        clear: false,
        blackoutFadeMs: 0,
        videoCmd,
        videoEnded: false,
        refresh,
      });
    }
  },
  clearLive: () => {
    // Dissolve to black over 0.5s, then fully clear.
    get().setLive({ blackout: true, blackoutFadeMs: 500 });
    if (typeof window !== "undefined") {
      setTimeout(() => {
        get().setLive({
          setId: null,
          slideId: null,
          blackout: false,
          clear: false,
          blackoutFadeMs: 0,
        });
      }, 520);
    }
  },
  toggleBlackout: () => {
    const goingDark = !get().blackout;
    const patch: Partial<LiveState> = { blackout: goingDark, blackoutFadeMs: 500 };
    // Fading to black stops the current video and rewinds it to the start,
    // rather than leaving it playing behind the black cover.
    if (goingDark) {
      patch.videoCmd = { action: "stop", nonce: (get().videoCmd?.nonce ?? 0) + 1 };
      patch.videoEnded = false;
    }
    get().setLive(patch);
  },
  toggleClear: () => get().setLive({ clear: !get().clear }),
  setVideoPlaying: (play) =>
    get().setLive({
      videoCmd: { action: play ? "play" : "pause", nonce: (get().videoCmd?.nonce ?? 0) + 1 },
      videoEnded: false,
    }),
  restartVideo: () =>
    get().setLive({
      videoCmd: { action: "restart", nonce: (get().videoCmd?.nonce ?? 0) + 1 },
      videoEnded: false,
    }),
  seekVideo: (seconds) => {
    const cur = get().videoCmd;
    const action =
      cur?.action === "restart" ? "play" : cur?.action === "stop" ? "pause" : cur?.action;
    get().setLive({
      videoCmd: {
        action: action ?? "pause",
        nonce: (cur?.nonce ?? 0) + 1,
        seekTo: Math.max(0, seconds),
      },
      videoEnded: false,
    });
  },
  videoFinished: () =>
    get().setLive({
      videoCmd: { action: "pause", nonce: (get().videoCmd?.nonce ?? 0) + 1 },
      videoEnded: true,
    }),
}));

/** The live snapshot as it currently stands in this window. */
function liveSnapshot(s: LiveState): LiveState {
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

/** Adopt an incoming snapshot, ignoring one that says nothing new. The heartbeat
 *  below re-sends the same state on a timer, and without this every tick would
 *  re-render the output window for no reason. */
function adoptLive(next: LiveState) {
  if (JSON.stringify(liveSnapshot(useLive.getState())) === JSON.stringify(next)) return;
  adopting = true;
  try {
    useLive.setState(next);
  } finally {
    adopting = false;
  }
}

let adopting = false;
/** Inside a `useLive` subscription: whether this change came from another
 *  window of this browser, rather than being made in this one. */
export function isAdoptedLive(): boolean {
  return adopting;
}

/** When the live slide last changed in this browser (ms; 0 = unknown). */
export function liveChangedAt(): number {
  try {
    return Number(localStorage.getItem(CHANGED_AT_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Re-read live state from storage. `localStorage` is the durable copy, so this
 *  is how a window that missed a broadcast — because it was frozen, throttled,
 *  or opened late — catches up without waiting for the operator's next click. */
export function resyncLive() {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) adoptLive({ ...defaultLive(), ...JSON.parse(raw) });
  } catch {}
}

/**
 * Re-broadcast the live state on a timer, from whichever window is driving the
 * presentation.
 *
 * `setLive` already broadcasts on every change, so in a healthy pair of windows
 * this changes nothing. It exists for the output window that has stopped being
 * healthy: cast to a Chromecast, /output sits in a background tab, and Chrome
 * throttles then freezes tabs that have been backgrounded for a few minutes. A
 * broadcast that lands in that window may be delivered late or not at all, and
 * until the next one it holds the wrong slide. The heartbeat bounds that to one
 * interval instead of "until the operator changes something again".
 */
export function startLiveHeartbeat(intervalMs = 10000): () => void {
  if (typeof window === "undefined") return () => {};
  const timer = setInterval(() => {
    const snapshot = liveSnapshot(useLive.getState());
    // Nothing is live — no one is watching, so don't keep a timer's worth of
    // work going for it.
    if (!snapshot.setId && !snapshot.slideId) return;
    try {
      getChannel()?.postMessage(snapshot);
    } catch {}
  }, intervalMs);
  return () => clearInterval(timer);
}

// Subscribe to broadcast updates
if (typeof window !== "undefined") {
  const ch = getChannel();
  ch?.addEventListener("message", (e) => {
    adoptLive(e.data as LiveState);
  });
  // Coming back from hidden is the other half of the heartbeat: a tab that was
  // frozen wakes with whatever it last saw, and this corrects it immediately
  // rather than on the next tick.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) resyncLive();
  });
  window.addEventListener("pageshow", () => resyncLive());
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      try {
        adoptLive(JSON.parse(e.newValue));
      } catch {}
    }
    if (e.key === TEMPLATE_KEY && e.newValue) {
      try {
        useLibrary.setState({ songTemplate: JSON.parse(e.newValue) });
      } catch {}
    }
    if (e.key === SCRIPTURE_TEMPLATE_KEY && e.newValue) {
      try {
        useLibrary.setState({ scriptureTemplate: JSON.parse(e.newValue) });
      } catch {}
    }
    if (e.key === BACKGROUND_KEY && e.newValue) {
      try {
        const b = parseBackground(JSON.parse(e.newValue));
        if (b) useLibrary.setState({ background: b });
      } catch {}
    }
  });

  const bgc = new BroadcastChannel(BACKGROUND_KEY);
  bgc.addEventListener("message", (e) => {
    const b = parseBackground(e.data);
    if (b) useLibrary.setState({ background: b });
  });

  const tc = new BroadcastChannel(TEMPLATE_KEY);
  tc.addEventListener("message", (e) => {
    useLibrary.setState({ songTemplate: e.data });
  });

  const stc = new BroadcastChannel(SCRIPTURE_TEMPLATE_KEY);
  stc.addEventListener("message", (e) => {
    useLibrary.setState({ scriptureTemplate: e.data });
  });

  const ftc = new BroadcastChannel(FADE_KEY);
  ftc.addEventListener("message", (e) => {
    useLibrary.setState({ fadeMs: e.data });
  });
}
