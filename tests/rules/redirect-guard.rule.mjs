// Cross-Site Redirect Protection decision reducer as a gdp-wired rule.
//
// Decides whether an incoming top-level navigation should be canceled.
// Same-site navigation, traversals/reloads, browser user-initiated navigations,
// recent trusted gestures (for async click/submit handlers), trusted sites, and
// a one-shot Allow are always permitted; unsolicited cancelable cross-site
// navigations are blocked. The shipped reducer, redirectGuardStep in
// packages/redirect-guard/src/redirect-guard.user.js, is held to this rule.
import { bool, nat, no, oneOf, rule, when, yes } from 'gdp-wired';

export const OPS = ['gesture', 'allowOnce', 'trustSite', 'untrustSite', 'navigate'];

export const redirectGuard = rule('redirect guard')
  .params({ gestureGrace: nat })
  .inputs({
    op: oneOf(...OPS),
    t: nat,
    sameSite: bool,
    traversal: bool,
    userInitiated: bool,
    cancelable: bool,
  })
  .state({
    trusted: bool.from(false),
    gestureSeen: bool.from(false),
    gestureAt: 0,
    allowOnce: bool.from(false),
    block: bool.from(false),
  })
  .flags(({ op, t, sameSite, traversal, userInitiated, cancelable, gestureGrace, trusted, gestureSeen, gestureAt, allowOnce }) => {
    const recentGesture = gestureSeen.and(t.atMost(gestureAt.plus(gestureGrace)));
    const shouldBlock = op.is('navigate').and(
      cancelable,
      trusted.not(),
      sameSite.not(),
      traversal.not(),
      userInitiated.not(),
      recentGesture.not(),
      allowOnce.not(),
    );
    return { recentGesture, shouldBlock };
  })
  .step(({ op, t, trusted, gestureSeen, gestureAt, allowOnce, shouldBlock }) => ({
    trusted: when(op.is('trustSite'), yes, when(op.is('untrustSite'), no, trusted)),
    gestureSeen: when(op.is('gesture'), yes, gestureSeen),
    gestureAt: when(op.is('gesture'), t, gestureAt),
    allowOnce: when(op.is('allowOnce'), yes, when(op.is('navigate'), no, allowOnce)),
    block: shouldBlock,
  }));

export const laws = [];

export const stepLaws = [
  redirectGuard.stepLaw('only a navigate event can block',
    ({ op }, after) => after.block.implies(op.is('navigate'))),
  redirectGuard.stepLaw('non-cancelable navigation is never blocked',
    (_, after) => after.block.not(), ({ op, cancelable }) => op.is('navigate').and(cancelable.not())),
  redirectGuard.stepLaw('same-site navigation is never blocked',
    (_, after) => after.block.not(), ({ op, sameSite }) => op.is('navigate').and(sameSite)),
  redirectGuard.stepLaw('back, forward, and reload navigations are never blocked',
    (_, after) => after.block.not(), ({ op, traversal }) => op.is('navigate').and(traversal)),
  redirectGuard.stepLaw('user-initiated navigation is never blocked',
    (_, after) => after.block.not(), ({ op, userInitiated }) => op.is('navigate').and(userInitiated)),
  redirectGuard.stepLaw('navigations on a trusted site are never blocked',
    (_, after) => after.block.not(), ({ op, trusted }) => op.is('navigate').and(trusted)),
  redirectGuard.stepLaw('a recent trusted gesture permits an async cross-site redirect',
    (_, after) => after.block.not(),
    ({ op, t, gestureSeen, gestureAt, gestureGrace }) => op.is('navigate').and(gestureSeen, t.atMost(gestureAt.plus(gestureGrace)))),
  redirectGuard.stepLaw('allow-once permits the next redirect and is consumed',
    (_, after) => after.block.not().and(after.allowOnce.not()),
    ({ op, allowOnce }) => op.is('navigate').and(allowOnce)),
  redirectGuard.stepLaw('unsolicited cross-site cancelable navigation is blocked',
    (_, after) => after.block,
    ({ op, t, sameSite, traversal, userInitiated, cancelable, trusted, gestureSeen, gestureAt, gestureGrace, allowOnce }) =>
      op.is('navigate').and(
        cancelable,
        trusted.not(),
        sameSite.not(),
        traversal.not(),
        userInitiated.not(),
        gestureSeen.and(t.atMost(gestureAt.plus(gestureGrace))).not(),
        allowOnce.not(),
      )),
];

// Broken variant: forgets to consume allowOnce after a navigation, so a single
// one-time Allow permanently disables blocking on the page.
export const naive = redirectGuard.step(({ op, t, trusted, gestureSeen, gestureAt, allowOnce, shouldBlock }) => ({
  trusted: when(op.is('trustSite'), yes, when(op.is('untrustSite'), no, trusted)),
  gestureSeen: when(op.is('gesture'), yes, gestureSeen),
  gestureAt: when(op.is('gesture'), t, gestureAt),
  allowOnce: when(op.is('allowOnce'), yes, allowOnce),
  block: shouldBlock,
}));
