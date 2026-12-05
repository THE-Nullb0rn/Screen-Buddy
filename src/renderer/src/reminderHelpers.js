/**
 * Pure helpers for reminder snooze count tracking and sequential queue ordering.
 */

/**
 * Compute the effective snooze count for an item.
 */
export function getReminderSnoozeCount(countsMap, item) {
  if (!item || !countsMap) return 0
  return countsMap.get(item.id) || 0
}

/**
 * Delete snooze count for an item (used when dismissed without snooze or firing fresh).
 */
export function deleteReminderSnoozeCounts(countsMap, item) {
  if (!item || !countsMap) return
  countsMap.delete(item.id)
}

/**
 * Attempt to increment snooze count up to maxLimit.
 */
export function applySnoozeCount(countsMap, item, maxLimit) {
  if (!item || !countsMap) return { allowed: false, count: 0 }
  const curCount = getReminderSnoozeCount(countsMap, item)
  if (curCount >= maxLimit) {
    deleteReminderSnoozeCounts(countsMap, item)
    return { allowed: false, count: curCount }
  }
  const nextCount = curCount + 1
  countsMap.set(item.id, nextCount)
  return { allowed: true, count: nextCount }
}

/**
 * Append due reminders sequentially to the queue without grouping or losing any item,
 * skipping only exact duplicate ids already active or queued.
 */
export function enqueueDueReminders(queue, currentItem, dueItems) {
  if (!Array.isArray(queue) || !Array.isArray(dueItems)) return queue
  for (const item of dueItems) {
    if (!item || !item.id) continue
    const isDuplicate =
      currentItem?.id === item.id ||
      queue.some((q) => q.id === item.id)
    if (!isDuplicate) {
      queue.push(item)
    }
  }
  return queue
}

/**
 * Pure suspend/restore helper for an open reminder interrupted by lock/hide.
 * Preserves the exact reminder without completing, snoozing, or marking it missed.
 */
export function captureInterruptedReminder(reminderState, currentItem, existingInterrupted) {
  if (existingInterrupted) return existingInterrupted
  if ((reminderState === 'ENTRANCE' || reminderState === 'ACTIVE') && currentItem) {
    return { ...currentItem }
  }
  return null
}

/**
 * Check whether a previously interrupted reminder can restore now and return it.
 */
export function takeRestorableReminder({
  interrupted,
  remindersEnabled = true,
  paused = false,
  chatState = 'idle',
  notificationVisible = false,
  isAsleep = false,
  reminderState = 'IDLE_COUNTING',
} = {}) {
  if (!interrupted || !remindersEnabled || paused || chatState !== 'idle' || notificationVisible || isAsleep) {
    return null
  }
  if (reminderState !== 'IDLE_COUNTING') {
    return null
  }
  return interrupted
}
