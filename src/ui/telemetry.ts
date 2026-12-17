import { track } from '@vercel/analytics';
import type { SaveGame } from '@core/types/save';
import { isNativeApp } from './native';

/**
 * Anonymous product events.
 *
 * Page counts alone could not answer the questions that decide what to build: where new players
 * come from, how many start a career, how many reach a first fight, and how many come back. The
 * analytics visitor number resets every day, so it cannot see a returning player at all. These
 * events fill that gap without identifying anyone: the browser remembers only the date it first
 * opened the game and where that visit came from, and each event carries a coarse bucket ("came
 * back in the first week"), never an identifier, a name or anything from a save beyond its mode.
 *
 * Nothing is sent from the iPhone app or a local build, the same rule as the page counter.
 */

const FIRST_SEEN_KEY = 'mmagm-first-seen';
const SOURCE_KEY = 'mmagm-source';
const LAST_ACTIVE_KEY = 'mmagm-last-active-day';

/** Fights at which a career reports progress. Few enough that a long career sends a handful. */
export const FIGHT_MILESTONES = [1, 3, 10, 25, 50] as const;

export function analyticsEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  return !isNativeApp() && !['localhost', '127.0.0.1'].includes(window.location.hostname);
}

function send(name: string, props: Record<string, string | number | boolean>): void {
  if (!analyticsEnabled()) return;
  try {
    // The library drops an event sent before its queue exists, and the queue is only made when the
    // analytics component mounts. The visit events are sent before that, so the queue is made here
    // the same way the library makes it; the script drains it when it loads.
    const w = window as unknown as { va?: (...params: unknown[]) => void; vaq?: unknown[][] };
    if (!w.va) {
      w.va = (...params: unknown[]) => {
        (w.vaq ??= []).push(params);
      };
    }
    track(name, props);
  } catch {
    // Analytics must never be able to break the game.
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing can refuse storage. The event is then sent again next visit, which only
    // overcounts first visits slightly and never fails.
  }
}

function today(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Whole days between two calendar dates in ISO form. */
export function daysApart(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** How long after the first visit this visit is, as a retention bucket. */
export function returnBucket(days: number): string {
  if (days <= 0) return 'day 0';
  if (days === 1) return 'day 1';
  if (days <= 3) return 'days 2 to 3';
  if (days <= 7) return 'days 4 to 7';
  if (days <= 14) return 'days 8 to 14';
  if (days <= 30) return 'days 15 to 30';
  return 'after day 30';
}

/**
 * Where a first visit came from: a campaign tag on the link if there is one, else the referring
 * site, else 'direct'. Only the site's host is kept, never the full address.
 */
export function visitSource(search: string, referrer: string, ownHost: string): string {
  const params = new URLSearchParams(search);
  const tagged = params.get('utm_source') ?? params.get('ref');
  if (tagged) return tagged.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40) || 'direct';
  if (!referrer) return 'direct';
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, '');
    return host && host !== ownHost ? host : 'direct';
  } catch {
    return 'direct';
  }
}

/** The milestone a fight count has just reached, if the latest fight is the one that reached it. */
export function milestoneReached(previous: number, current: number): number | null {
  if (current !== previous + 1) return null;
  return (FIGHT_MILESTONES as readonly number[]).includes(current) ? current : null;
}

/** True when this browser already holds anything the game wrote, so it is not a new player. */
function hasPlayedBefore(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) ?? '';
      if (key.startsWith('mmagm') && key !== FIRST_SEEN_KEY && key !== SOURCE_KEY && key !== LAST_ACTIVE_KEY) return true;
    }
  } catch {
    // Unreadable storage counts as a new player.
  }
  return false;
}

/**
 * Called once when the game opens. Records a first visit with its source, and one 'active day'
 * for each day the game is opened with how long after the first visit it is.
 */
export function recordVisit(now: Date = new Date()): void {
  if (!analyticsEnabled()) return;
  const day = today(now);
  let firstSeen = read(FIRST_SEEN_KEY);
  if (!firstSeen) {
    // Players from before these events existed have no first visit date. They are marked as such
    // rather than counted as new, or the first week of numbers would call every regular a newcomer.
    const existing = hasPlayedBefore();
    const source = existing ? 'existing player' : visitSource(window.location.search, document.referrer, window.location.hostname);
    firstSeen = day;
    write(FIRST_SEEN_KEY, firstSeen);
    write(SOURCE_KEY, source);
    send('first_visit', { source });
  }
  if (read(LAST_ACTIVE_KEY) === day) return;
  write(LAST_ACTIVE_KEY, day);
  send('active_day', { since_first_visit: returnBucket(daysApart(firstSeen, day)), source: read(SOURCE_KEY) ?? 'direct' });
}

function careerStartOf(save: SaveGame): string {
  const me = save.player.fighterId ? save.fighters[save.player.fighterId] : null;
  return me?.circuit ? 'regional' : 'main';
}

/** A new career was created. */
export function recordCareerStarted(save: SaveGame): void {
  send('career_started', { mode: save.player.mode, start: careerStartOf(save), source: read(SOURCE_KEY) ?? 'direct' });
}

let watched: { saveId: string; fights: number } | null = null;

/**
 * Called whenever the open save changes. Reports the player's first fight and later milestones.
 * A count is only compared within one save, so loading a long career reports nothing.
 */
export function recordSaveProgress(save: SaveGame | null): void {
  const me = save?.player.fighterId ? save.fighters[save.player.fighterId] : null;
  if (!save || !me) {
    watched = null;
    return;
  }
  const fights = me.boutIds.length;
  const previous = watched && watched.saveId === save.saveId ? watched.fights : null;
  watched = { saveId: save.saveId, fights };
  if (previous === null) return;
  const milestone = milestoneReached(previous, fights);
  if (milestone === null) return;
  const last = save.history.results[me.boutIds[me.boutIds.length - 1]];
  send(milestone === 1 ? 'first_fight_finished' : 'fight_milestone', {
    fights: milestone,
    won: last ? last.winnerId === me.id : false,
    start: careerStartOf(save),
    source: read(SOURCE_KEY) ?? 'direct',
  });
}
