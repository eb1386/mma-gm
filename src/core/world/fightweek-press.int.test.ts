import { describe, expect, it } from 'vitest';
import { bookedCareer } from '../testing/fixtures';
import { ensureFightWeekTasks, PRESS_HANDLED_OUTCOME, settleHandledPress, tasksForBout } from './fightweek';
import { createSession, presserRng } from './presser';

/**
 * The setting that has the team handle media day and the press conference.
 *
 * Players asked for a way out of answering the same room of questions before every fight. The
 * stages are closed as attended with safe answers: nothing gained, nothing lost, and no goodwill
 * spent the way an outright skip spends it.
 */
describe('press handled by the team', () => {
  const press = (f: ReturnType<typeof bookedCareer>) =>
    tasksForBout(f.save, f.boutId).filter((t) => t.stage === 'media-day' || t.stage === 'press-conference');

  it('leaves the press stages for the player when the setting is off', () => {
    const f = bookedCareer(8101, { daysOut: 3 });
    ensureFightWeekTasks(f.save, f.boutId);
    expect(press(f).length).toBeGreaterThan(0);
    for (const t of press(f)) expect(t.status).not.toBe('complete');
    expect(settleHandledPress(f.save)).toBe(0);
  });

  it('closes them as attended, not skipped, when the setting is on, and touches no other stage', () => {
    const f = bookedCareer(8102, { daysOut: 3 });
    f.save.settings.pressHandledForYou = true;
    ensureFightWeekTasks(f.save, f.boutId);
    const stages = press(f);
    expect(stages.length).toBeGreaterThan(0);
    for (const t of stages) {
      expect(t.status).toBe('complete');
      expect(t.outcome).toBe(PRESS_HANDLED_OUTCOME);
      expect(t.resolvedOn).toBe(t.dueOn);
    }
    const others = tasksForBout(f.save, f.boutId).filter((t) => !stages.includes(t));
    expect(others.length).toBeGreaterThan(0);
    for (const t of others) expect(t.outcome ?? '').not.toBe(PRESS_HANDLED_OUTCOME);
    // Nothing left to close a second time.
    expect(settleHandledPress(f.save)).toBe(0);
  });

  it('closes stages already waiting when the setting is switched on mid week, except one already being answered', () => {
    const f = bookedCareer(8103, { daysOut: 3 });
    ensureFightWeekTasks(f.save, f.boutId);
    const stages = press(f);
    const started = stages.find((t) => t.stage === 'press-conference') ?? stages[0];
    const kind = started.stage === 'media-day' ? 'media-day' : 'press-conference';
    const session = createSession(f.save, f.boutId, kind, presserRng(f.save, f.boutId, kind))!;
    session.questions[0].selectedKey = session.questions[0].answers[0].key;
    f.save.pressers = { ...(f.save.pressers ?? {}), [`presser-${f.boutId}-${kind}`]: session };

    f.save.settings.pressHandledForYou = true;
    const closed = settleHandledPress(f.save);
    expect(closed).toBe(stages.length - 1);
    expect(started.status).not.toBe('complete');
    for (const t of stages.filter((x) => x !== started)) expect(t.status).toBe('complete');
  });
});
