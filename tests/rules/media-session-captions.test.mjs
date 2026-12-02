// Media Session caption toggle synchronization: proven, and both shipped
// reducers (Tube Cleaner and Player Cleaner) held to the rule.
import {
  mediaSessionCaptions,
  laws,
  stepLaws,
  naive,
  OPS,
  PRESENTATIONS,
} from './media-session-captions.rule.mjs';
import { proveAndHold } from './shipped.mjs';

let t = 0;
for (const slug of ['tube-cleaner', 'player-cleaner']) {
  proveAndHold({
    title: `media-session caption sync (${slug})`,
    rule: mediaSessionCaptions,
    laws,
    stepLaws,
    naive,
    slug,
    fn: 'mediaSessionCaptionStep',
    init: () => ({ syncedEnabled: false, lastPres: 'inline', enteredAt: 0, enable: false, disable: false }),
    params: rand => { t = 0; return { guard: rand(12) }; },
    draw: rand => {
      t += rand(5);
      return {
        op: OPS[rand(OPS.length)],
        showing: rand(2) === 1,
        pres: PRESENTATIONS[rand(PRESENTATIONS.length)],
        t: rand(10) === 0 ? rand(40) : t,
      };
    },
    mutate: step => (params, state, input) => {
      const next = step(params, state, input);
      // Re-introduce the 0.1.83-0.1.90 bug: flipping from input.showing instead of !syncedEnabled.
      if (input.op === 'toggle' && !state.syncedEnabled && input.showing) {
        return { ...next, disable: true, syncedEnabled: false };
      }
      return next;
    },
  });
}
