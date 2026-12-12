// Media Session caption toggle synchronization as a gdp-wired rule.
//
// On sites with WebKit's caption quirk (YouTube on iOS 26+/macOS Safari),
// Page::captionPreferencesChanged() synchronously updates HTMLMediaElement's
// native <track> mode (and queues an async textTracks 'change' event), then
// immediately calls MediaSession::captionPreferencesChanged(), which fires
// 'togglecaptions' while MediaSession.captionsEnabled still holds the old
// value. A naive toggle handler that flips based on current track.mode sees
// the track WebKit just enabled (or disabled) and immediately reverses it.
//
// On iOS 26+ (pre-WebKit 762e22b2), tapping "On" in the inline Subtitles menu
// when captions are already On disables every <track> first and then calls
// setSelectedTextTrack(On) while CaptionDisplayMode is already AlwaysOn, which
// is a no-op. That leaves all tracks disabled (inline menu shows "Off", no
// captions render) while MACaptionAppearance stays AlwaysOn (fullscreen menu
// shows "On" and tapping "On" stops responding).
//
// Because MediaSession::captionPreferencesChanged() fires 'togglecaptions'
// (~20ms later) when inline "Off" actually changes AlwaysOn -> ForcedOnly —
// as long as MediaSession.captionsEnabled is still true — holding syncedEnabled
// in pendingOff during an inline showing->disabled drop lets 'togglecaptions'
// confirm a real "Off", while a 'probe' timeout with no 'togglecaptions' proves
// MACaptionAppearance stayed AlwaysOn and restores the disabled track.
//
// WebKit's MediaSession::presentationModeChanged() can also fire 'togglecaptions'
// when entering fullscreen or PiP with captions off (even in ForcedOnly mode,
// due to WebKit checking !m_captionsEnabled in both branches).
//
// The shipped reducer, mediaSessionCaptionStep in both Tube Cleaner and Player
// Cleaner, models all three behaviors.
import { bool, nat, no, oneOf, rule, same, when, yes } from 'gdp-wired';

export const OPS = ['sync', 'toggle', 'select', 'presentation', 'probe'];
export const PRESENTATIONS = ['inline', 'fullscreen', 'pip'];

const Presentation = oneOf(...PRESENTATIONS);

export const mediaSessionCaptions = rule('media-session caption sync')
  .params({ guard: nat })
  .inputs({ op: oneOf(...OPS), showing: bool, pres: Presentation, t: nat, probeOff: bool })
  .state({
    syncedEnabled: bool.from(false),
    pendingOff: bool.from(false),
    lastPres: Presentation.from('inline'),
    enteredAt: 0,
    enable: bool.from(false),
    disable: bool.from(false),
  })
  .flags(({ op, showing, pres, t, probeOff, guard, syncedEnabled, pendingOff, lastPres, enteredAt }) => {
    const entering = pres.is('inline').not().and(same(pres, lastPres).not());
    const nextEnteredAt = when(entering, t, enteredAt);
    const inEntryGuard = pres.is('inline').not().and(t.atMost(nextEnteredAt.plus(guard)));
    const wantOn = syncedEnabled.not();
    const spuriousEntry = op.is('toggle').and(wantOn, showing.not(), inEntryGuard);
    const startPendingOff = op.is('sync').and(showing.not(), syncedEnabled, probeOff, pres.is('inline'));
    const keepPendingOff = pendingOff.and(
      showing.not(),
      op.is('presentation').or(op.is('sync').and(probeOff.or(pres.is('inline').not()))),
    );
    const nextPendingOff = startPendingOff.or(keepPendingOff);
    const restore = op.is('probe').and(pendingOff, showing.not());
    return { entering, inEntryGuard, wantOn, spuriousEntry, nextPendingOff, restore };
  })
  .step(({ op, showing, pres, t, syncedEnabled, enteredAt, entering, wantOn, spuriousEntry, nextPendingOff, restore }) => {
    const nextEnteredAt = when(entering, t, enteredAt);
    const enable = restore
      .or(op.is('select').and(showing))
      .or(op.is('toggle').and(spuriousEntry.not(), wantOn, showing.not()));
    const disable = op.is('select').and(showing.not())
      .or(op.is('toggle').and(spuriousEntry.not(), wantOn.not(), showing));
    const nextSynced = when(
      nextPendingOff.or(restore),
      yes,
      when(
        op.is('sync').or(op.is('select')),
        showing,
        when(op.is('toggle'), when(spuriousEntry, no, wantOn), syncedEnabled),
      ),
    );
    return {
      syncedEnabled: nextSynced,
      pendingOff: nextPendingOff,
      lastPres: pres,
      enteredAt: nextEnteredAt,
      enable,
      disable,
    };
  });

export const laws = [
  mediaSessionCaptions.law('enable and disable are never both requested at once', ({ enable, disable }) =>
    enable.and(disable).not(),
  ),
  mediaSessionCaptions.law('pendingOff only holds while syncedEnabled is true', ({ pendingOff, syncedEnabled }) =>
    pendingOff.implies(syncedEnabled),
  ),
];

export const stepLaws = [
  mediaSessionCaptions.stepLaw(
    'inline On never gets reversed when WebKit already turned a track on before captionsEnabled synced',
    (_, after) => after.enable.not().and(after.disable.not(), after.syncedEnabled, after.pendingOff.not()),
    ({ op, syncedEnabled, showing }) => op.is('toggle').and(syncedEnabled.not(), showing),
  ),
  mediaSessionCaptions.stepLaw(
    'inline Off never gets reversed when WebKit already disabled all tracks before captionsEnabled synced',
    (_, after) => after.enable.not().and(after.disable.not(), after.syncedEnabled.not(), after.pendingOff.not()),
    ({ op, syncedEnabled, showing }) => op.is('toggle').and(syncedEnabled, showing.not()),
  ),
  mediaSessionCaptions.stepLaw(
    'toggling captions on when no track is showing enables a track outside the fullscreen/PiP entry guard',
    (_, after) => after.enable.and(after.disable.not(), after.syncedEnabled, after.pendingOff.not()),
    ({ op, syncedEnabled, showing, inEntryGuard }) =>
      op.is('toggle').and(syncedEnabled.not(), showing.not(), inEntryGuard.not()),
  ),
  mediaSessionCaptions.stepLaw(
    'toggling captions off when a track is showing disables tracks',
    (_, after) => after.disable.and(after.enable.not(), after.syncedEnabled.not(), after.pendingOff.not()),
    ({ op, syncedEnabled, showing }) => op.is('toggle').and(syncedEnabled, showing),
  ),
  mediaSessionCaptions.stepLaw(
    'a spurious off-to-on toggle during fullscreen or PiP entry is dropped while captions stay off',
    (_, after) => after.enable.not().and(after.disable.not(), after.syncedEnabled.not(), after.pendingOff.not()),
    ({ op, syncedEnabled, showing, inEntryGuard }) =>
      op.is('toggle').and(syncedEnabled.not(), showing.not(), inEntryGuard),
  ),
  mediaSessionCaptions.stepLaw(
    'sync and presentation events never mutate native tracks',
    (_, after) => after.enable.not().and(after.disable.not()),
    ({ op }) => op.is('sync').or(op.is('presentation')),
  ),
  mediaSessionCaptions.stepLaw(
    'toggle never enables an already-showing track or disables an already-disabled track',
    ({ op, showing }, after) =>
      op.is('toggle').implies(
        after.enable.implies(showing.not()).and(after.disable.implies(showing)),
      ),
  ),
  mediaSessionCaptions.stepLaw(
    'an inline showing-to-disabled sync with probeOff holds syncedEnabled and enters pendingOff',
    (_, after) => after.pendingOff.and(after.syncedEnabled, after.enable.not(), after.disable.not()),
    ({ op, showing, syncedEnabled, probeOff, pres }) =>
      op.is('sync').and(showing.not(), syncedEnabled, probeOff, pres.is('inline')),
  ),
  mediaSessionCaptions.stepLaw(
    'a probe timeout while pendingOff with no showing track restores captions and clears pendingOff',
    (_, after) => after.enable.and(after.disable.not(), after.syncedEnabled, after.pendingOff.not()),
    ({ op, pendingOff, showing }) => op.is('probe').and(pendingOff, showing.not()),
  ),
  mediaSessionCaptions.stepLaw(
    'a stale probe when not pendingOff or when already showing does not mutate tracks',
    (_, after) => after.enable.not().and(after.disable.not(), after.pendingOff.not()),
    ({ op, pendingOff, showing }) => op.is('probe').and(pendingOff.not().or(showing)),
  ),
  mediaSessionCaptions.stepLaw(
    'a non-probing inline sync with no showing track commits off and clears pendingOff',
    (_, after) => after.syncedEnabled.not().and(after.pendingOff.not(), after.enable.not(), after.disable.not()),
    ({ op, showing, probeOff, pres }) => op.is('sync').and(showing.not(), probeOff.not(), pres.is('inline')),
  ),
];

// The bug these laws rule out (Tube Cleaner 0.1.91-0.1.95): immediately syncing
// captionsEnabled=false on an inline showing->disabled drop without probing, so
// WebKit's inline-On bug leaves all tracks disabled while MACaptionAppearance
// stays AlwaysOn.
export const naive = mediaSessionCaptions.step(({ op, showing, pres, t, syncedEnabled, enteredAt, entering, wantOn, spuriousEntry }) => {
  const nextEnteredAt = when(entering, t, enteredAt);
  return {
    syncedEnabled: when(
      op.is('sync').or(op.is('select')),
      showing,
      when(op.is('toggle'), when(spuriousEntry, no, wantOn), syncedEnabled),
    ),
    pendingOff: no,
    lastPres: pres,
    enteredAt: nextEnteredAt,
    enable: op.is('select').and(showing)
      .or(op.is('toggle').and(spuriousEntry.not(), wantOn, showing.not())),
    disable: op.is('select').and(showing.not())
      .or(op.is('toggle').and(spuriousEntry.not(), wantOn.not(), showing)),
  };
});
