// The leader's chords for a gathering: the key each song is played in this
// time, and the capo on the leader's guitar. Chosen in the leader's band views
// (the phone remote's band view, the Band circle and the presenter's Band
// view), saved on the gathering (like its arrangements, never on the song:
// next week the song is back in its own key) and sent to the band.
//
// Every band phone starts each song on the leader's key and capo. A musician
// can pick their own for any song, which stays theirs until they Reset it.

import { KEYS } from "./chords";

export interface LeadChords {
  /** The key the song is played in, when it isn't the song's own. One of the
   *  12 major KEYS (a minor song's relative major, like SongChords.key). */
  key?: string;
  /** The leader's capo fret, 1-11. Absent for none. */
  capo?: number;
}

/** A gathering's leader choices, by set id. */
export type LeadBySet = Record<string, LeadChords>;

/** The highest capo fret offered. */
export const MAX_CAPO = 11;

/** `bySet` with one song's choices changed. A key back to the song's own and a
 *  capo of 0 are dropped, and so is a song left with neither, so the map only
 *  holds what differs from the song. */
export function withLead(
  bySet: LeadBySet,
  setId: string,
  patch: LeadChords,
  writtenKey: string,
): LeadBySet {
  const merged: LeadChords = { ...bySet[setId], ...patch };
  const next: LeadChords = {};
  if (merged.key && merged.key !== writtenKey) next.key = merged.key;
  if (merged.capo && merged.capo > 0) next.capo = merged.capo;
  const out = { ...bySet };
  if (next.key || next.capo) out[setId] = next;
  else delete out[setId];
  return out;
}

/** Leader choices read from storage or the network: anything that isn't a
 *  known key or a capo fret is dropped. */
export function parseLeadBySet(v: unknown): LeadBySet {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: LeadBySet = {};
  for (const [setId, raw] of Object.entries(v as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null) continue;
    const { key, capo } = raw as { key?: unknown; capo?: unknown };
    const lead: LeadChords = {};
    if (typeof key === "string" && (KEYS as readonly string[]).includes(key)) lead.key = key;
    if (typeof capo === "number" && Number.isInteger(capo) && capo > 0 && capo <= MAX_CAPO) {
      lead.capo = capo;
    }
    if (lead.key || lead.capo) out[setId] = lead;
  }
  return out;
}
