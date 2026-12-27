/**
 * The device's say in the scratchpad — a device-level opt-OUT.
 *
 * The scratchpad is the working space under a question (Write / Draw).
 * It is shown by default; this pref lets a device take it off the
 * question screen (Settings → Scratchpad), say for a learner who works
 * on paper. Hiding is display-only: notes already in it stay stored.
 *
 * Stored app-level (bare `quizmill.` prefix): about the device's
 * learner, not any one pack.
 */
import { devicePref } from './devicePref';

export const SCRATCHPAD_HIDDEN_KEY = 'quizmill.scratchpadHidden.v1';

/** Local event fired after a save so mounted hooks re-read. */
export const SCRATCHPAD_PREF_EVENT = 'quizmill:scratchpad';

/** '1' = hidden; absent = shown (the documented default). */
export const scratchpadShownPref = devicePref<boolean>({
  key: SCRATCHPAD_HIDDEN_KEY,
  event: SCRATCHPAD_PREF_EVENT,
  fallback: true,
  parse: (raw) => raw !== '1',
  serialise: (on) => (on ? null : '1'),
});

export const loadScratchpadShown = scratchpadShownPref.load;
export const saveScratchpadShown = scratchpadShownPref.save;
