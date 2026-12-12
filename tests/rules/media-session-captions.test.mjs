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
    init: () => ({ syncedEnabled: false, pendingOff: false, lastPres: 'inline', enteredAt: 0, enable: false, disable: false }),
    params: rand => { t = 0; return { guard: rand(12) }; },
    draw: rand => {
      t += rand(5);
      return {
        op: OPS[rand(OPS.length)],
        showing: rand(2) === 1,
        pres: PRESENTATIONS[rand(PRESENTATIONS.length)],
        t: rand(10) === 0 ? rand(40) : t,
        probeOff: rand(2) === 1,
      };
    },
    mutate: step => (params, state, input) => {
      const next = step(params, state, input);
      // Re-introduce the 0.1.91-0.1.95 bug: dropping pendingOff on inline showing->disabled.
      if (input.op === 'sync' && !input.showing && state.syncedEnabled && input.probeOff && input.pres === 'inline') {
        return { ...next, pendingOff: false, syncedEnabled: false };
      }
      return next;
    },
  });
}
