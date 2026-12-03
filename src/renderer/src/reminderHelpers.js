/**
 * Pure helpers for reminder snooze count tracking (including grouped reminders).
 */

/**
 * Compute the effective snooze count for an item.
 * For a grouped reminder, evaluates the MAX count across the group id and all children.
 */
export function getReminderSnoozeCount(countsMap, item) {
  if (!item || !countsMap) return 0
  let maxCount = countsMap.get(item.id) || 0
  if (Array.isArray(item.groupedItems)) {
    for (const child of item.groupedItems) {
      if (child?.id) {
        const childCount = countsMap.get(child.id) || 0
        if (childCount > maxCount) {
          maxCount = childCount
        }
      }
    }
  }
  return maxCount
}

/**
 * Delete snooze counts for an item and all of its grouped children (used when
 * dismissed without snooze or firing fresh with no snooze).
 */
export function deleteReminderSnoozeCounts(countsMap, item) {
  if (!item || !countsMap) return
  countsMap.delete(item.id)
  if (Array.isArray(item.groupedItems)) {
    for (const child of item.groupedItems) {
      if (child?.id) {
        countsMap.delete(child.id)
      }
    }
  }
}

/**
 * Attempt to increment snooze counts up to maxLimit.
 * Copies the incremented count to every child id when snoozing a group.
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
  if (Array.isArray(item.groupedItems)) {
    for (const child of item.groupedItems) {
      if (child?.id) {
        countsMap.set(child.id, nextCount)
      }
    }
  }
  return { allowed: true, count: nextCount }
}
