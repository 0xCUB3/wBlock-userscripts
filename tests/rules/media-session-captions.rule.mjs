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
// WebKit's MediaSession::presentationModeChanged() also fires 'togglecaptions'
// when entering fullscreen or PiP with captions off (even in ForcedOnly mode,
// due to WebKit checking !m_captionsEnabled in both branches).
//
// The shipped reducer, mediaSessionCaptionStep in both Tube Cleaner and Player
// Cleaner, decides the target state from the last synced captionsEnabled value
// (never reversing a native track that already matches the target) and drops a
// spurious off->on toggle during the short window after entering fullscreen or
// PiP when no native track is showing.
import { bool, nat, no, oneOf, rule, same, when } from 'gdp-wired';

export const OPS = ['sync', 'toggle', 'select', 'presentation'];
export const PRESENTATIONS = ['inline', 'fullscreen', 'pip'];

const Presentation = oneOf(...PRESENTATIONS);

export const mediaSessionCaptions = rule('media-session caption sync')
  .params({ guard: nat })
  .inputs({ op: oneOf(...OPS), showing: bool, pres: Presentation, t: nat })
  .state({
    syncedEnabled: bool.from(false),
    lastPres: Presentation.from('inline'),
    enteredAt: 0,
    enable: bool.from(false),
    disable: bool.from(false),
  })
  .flags(({ op, showing, pres, t, guard, syncedEnabled, lastPres, enteredAt }) => {
    const entering = pres.is('inline').not().and(same(pres, lastPres).not());
    const nextEnteredAt = when(entering, t, enteredAt);
    const inEntryGuard = pres.is('inline').not().and(t.atMost(nextEnteredAt.plus(guard)));
    const wantOn = syncedEnabled.not();
    const spuriousEntry = op.is('toggle').and(wantOn, showing.not(), inEntryGuard);
    return { entering, inEntryGuard, wantOn, spuriousEntry };
  })
  .step(({ op, showing, pres, t, syncedEnabled, enteredAt, entering, wantOn, spuriousEntry }) => {
    const nextEnteredAt = when(entering, t, enteredAt);
    const enable = op.is('select').and(showing)
      .or(op.is('toggle').and(spuriousEntry.not(), wantOn, showing.not()));
    const disable = op.is('select').and(showing.not())
      .or(op.is('toggle').and(spuriousEntry.not(), wantOn.not(), showing));
    const nextSynced = when(
      op.is('sync'),
      showing,
      when(
        op.is('select'),
        showing,
        when(op.is('toggle'), when(spuriousEntry, no, wantOn), syncedEnabled),
      ),
    );
    return {
      syncedEnabled: nextSynced,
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
];

export const stepLaws = [
  mediaSessionCaptions.stepLaw(
    'inline On never gets reversed when WebKit already turned a track on before captionsEnabled synced',
    (_, after) => after.enable.not().and(after.disable.not(), after.syncedEnabled),
    ({ op, syncedEnabled, showing }) => op.is('toggle').and(syncedEnabled.not(), showing),
  ),
  mediaSessionCaptions.stepLaw(
    'inline Off never gets reversed when WebKit already disabled all tracks before captionsEnabled synced',
    (_, after) => after.enable.not().and(after.disable.not(), after.syncedEnabled.not()),
    ({ op, syncedEnabled, showing }) => op.is('toggle').and(syncedEnabled, showing.not()),
  ),
  mediaSessionCaptions.stepLaw(
    'toggling captions on when no track is showing enables a track outside the fullscreen/PiP entry guard',
    (_, after) => after.enable.and(after.disable.not(), after.syncedEnabled),
    ({ op, syncedEnabled, showing, inEntryGuard }) =>
      op.is('toggle').and(syncedEnabled.not(), showing.not(), inEntryGuard.not()),
  ),
  mediaSessionCaptions.stepLaw(
    'toggling captions off when a track is showing disables tracks',
    (_, after) => after.disable.and(after.enable.not(), after.syncedEnabled.not()),
    ({ op, syncedEnabled, showing }) => op.is('toggle').and(syncedEnabled, showing),
  ),
  mediaSessionCaptions.stepLaw(
    'a spurious off-to-on toggle during fullscreen or PiP entry is dropped while captions stay off',
    (_, after) => after.enable.not().and(after.disable.not(), after.syncedEnabled.not()),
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
];

// The bug these laws rule out (Tube Cleaner 0.1.83-0.1.90): toggle flips
// directly from current track.mode (`showing`), reversing inline On/Off when
// WebKit already updated the track, and turning captions on during fullscreen
// entry.
export const naive = mediaSessionCaptions.step(({ op, showing, pres, t, syncedEnabled, enteredAt, entering }) => {
  const nextEnteredAt = when(entering, t, enteredAt);
  return {
    syncedEnabled: when(
      op.is('sync'),
      showing,
      when(op.is('select'), showing, when(op.is('toggle'), showing.not(), syncedEnabled)),
    ),
    lastPres: pres,
    enteredAt: nextEnteredAt,
    enable: op.is('select').and(showing).or(op.is('toggle').and(showing.not())),
    disable: op.is('select').and(showing.not()).or(op.is('toggle').and(showing)),
  };
});
