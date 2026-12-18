import { describe, expect, it } from 'vitest';
import { newCareer } from '../testing/fixtures';
import { internProvenance } from './intern';

describe('sharing identical source citations', () => {
  it('changes no value, and makes the stored copy smaller', () => {
    const { save } = newCareer(7701, { light: true });
    const before = JSON.stringify(save);
    const removed = internProvenance(save);
    expect(removed).toBeGreaterThan(1000);
    // Every value reads exactly as it did.
    expect(JSON.stringify(save)).toBe(before);
    // A copy made the way storage makes one keeps the sharing, and so stays compact when read back.
    const copy = structuredClone(save);
    expect(JSON.stringify(copy)).toBe(before);
    expect(internProvenance(copy)).toBe(0);
    // A second pass has nothing left to do.
    expect(internProvenance(save)).toBe(0);
  });

  it('leaves two fighters with their own citations', () => {
    const { save } = newCareer(7702, { light: true });
    internProvenance(save);
    const real = Object.values(save.fighters).filter((f) => f.isRealPerson && f.provenance?.name);
    expect(real.length).toBeGreaterThan(10);
    expect(real[0].provenance.name).not.toBe(real[1].provenance.name);
    expect(real[0].provenance.name.sourceId).not.toBe(real[1].provenance.name.sourceId);
  });
});
