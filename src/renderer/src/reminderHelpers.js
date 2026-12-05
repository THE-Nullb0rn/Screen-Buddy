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
