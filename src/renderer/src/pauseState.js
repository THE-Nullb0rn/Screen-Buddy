/**
 * Computes effective pause states for Screen Buddy.
 *
 * Stay put ONLY blocks autonomous walking.
 * Fullscreen auto-pause, startup delay, and power suspend/lock gate reminders, hunger, sounds, remarks, pomodoro ticks.
 *
 * @param {Object} params
 * @param {boolean} [params.fullscreenAutoPause=false]
 * @param {boolean} [params.powerSuspended=false]
 * @param {boolean} [params.startupDelayed=false]
 * @param {boolean} [params.isStayPut=false]
 * @returns {{ autoPaused: boolean, stayPut: boolean }}
 */
export function computeEffectivePauseState({
  fullscreenAutoPause = false,
  powerSuspended = false,
  startupDelayed = false,
  isStayPut = false,
} = {}) {
  const autoPaused = Boolean(fullscreenAutoPause || powerSuspended || startupDelayed)
  const stayPut = Boolean(isStayPut)
  return {
    autoPaused,
    stayPut,
  }
}
