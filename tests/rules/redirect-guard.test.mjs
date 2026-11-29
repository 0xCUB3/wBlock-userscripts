// Cross-Site Redirect Protection: proven, and the shipped redirectGuardStep
// held to the rule.
import { redirectGuard, laws, stepLaws, naive, OPS } from './redirect-guard.rule.mjs';
import { proveAndHold } from './shipped.mjs';

let t = 0;
proveAndHold({
  title: 'redirect guard', rule: redirectGuard, laws, stepLaws, naive,
  slug: 'redirect-guard', fn: 'redirectGuardStep',
  init: () => ({ trusted: false, gestureSeen: false, gestureAt: 0, allowOnce: false, block: false }),
  params: rand => { t = 0; return { gestureGrace: rand(12) }; },
  draw: rand => {
    t += rand(5);
    return {
      op: OPS[rand(OPS.length)],
      t: rand(10) === 0 ? rand(40) : t,
      sameSite: rand(2) === 1,
      traversal: rand(3) === 0,
      userInitiated: rand(2) === 1,
      cancelable: rand(4) !== 0,
    };
  },
  mutate: step => (params, state, input) => {
    const next = step(params, state, input);
    return input.op === 'navigate' && input.sameSite && input.cancelable && !state.trusted
      ? { ...next, block: true }
      : next;
  },
});
