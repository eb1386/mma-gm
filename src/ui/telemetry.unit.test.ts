import { describe, expect, it } from 'vitest';
import { daysApart, milestoneReached, returnBucket, visitSource } from './telemetry';

describe('anonymous product events', () => {
  it('counts whole days between visits', () => {
    expect(daysApart('2026-12-01', '2026-12-01')).toBe(0);
    expect(daysApart('2026-12-01', '2026-12-08')).toBe(7);
    expect(daysApart('2026-12-31', '2027-01-01')).toBe(1);
  });

  it('puts a return visit in the right retention bucket', () => {
    expect(returnBucket(0)).toBe('day 0');
    expect(returnBucket(1)).toBe('day 1');
    expect(returnBucket(3)).toBe('days 2 to 3');
    expect(returnBucket(7)).toBe('days 4 to 7');
    expect(returnBucket(14)).toBe('days 8 to 14');
    expect(returnBucket(30)).toBe('days 15 to 30');
    expect(returnBucket(31)).toBe('after day 30');
  });

  it('names where a first visit came from without keeping the full address', () => {
    expect(visitSource('?utm_source=Reddit', '', 'mma-gm.vercel.app')).toBe('reddit');
    expect(visitSource('?ref=zengm', 'https://google.com/', 'mma-gm.vercel.app')).toBe('zengm');
    expect(visitSource('', 'https://www.reddit.com/r/EASportsUFC/comments/abc', 'mma-gm.vercel.app')).toBe('reddit.com');
    expect(visitSource('', 'https://mma-gm.vercel.app/dashboard', 'mma-gm.vercel.app')).toBe('direct');
    expect(visitSource('', '', 'mma-gm.vercel.app')).toBe('direct');
    expect(visitSource('', 'not a url', 'mma-gm.vercel.app')).toBe('direct');
  });

  it('reports a milestone only on the fight that reaches it', () => {
    expect(milestoneReached(0, 1)).toBe(1);
    expect(milestoneReached(2, 3)).toBe(3);
    expect(milestoneReached(1, 2)).toBeNull();
    // A loaded career jumps from nothing to many fights; that is not a milestone.
    expect(milestoneReached(0, 10)).toBeNull();
    expect(milestoneReached(10, 10)).toBeNull();
  });
});
