/**
 * How the web reads `exercise_logs`.
 *
 * A set is identified by `(exercise_id, set_number)`, but the table keeps no
 * unique constraint for that pair: rows written by a client that posted the same
 * set twice share a set number. Counting raw rows therefore miscounts a session —
 * with two rows for set 3 of a 3-set exercise, `Math.max(sets, logs.length)`
 * renders a fourth, empty, numbered series while the last real set looks done.
 *
 * Everything that sizes a set table, looks a row up or counts progress goes
 * through this module instead, so a duplicate collapses into the set it belongs
 * to and never invents a row.
 */

/** The fields every `exercise_logs` row has on the client, camel or snake case. */
export interface SetLogLike {
  id?: number | string | null
  set_number?: number | null
  setNumber?: number | null
  completed?: boolean | null
  is_completed?: boolean | null
}

/** `set_number` of a log; `0` when the row carries none. */
export function logSetNumber(log: SetLogLike | null | undefined): number {
  const value = Number(log?.set_number ?? log?.setNumber ?? 0)
  return Number.isFinite(value) ? value : 0
}

/** True once the trainee ticked the set off (camel or snake case). */
export function isLogCompleted(log: SetLogLike | null | undefined): boolean {
  return Boolean(log?.completed || log?.is_completed)
}

/** Numeric id of a log, or `null` when the row has none. */
function logId(log: SetLogLike): number | null {
  const value = Number(log.id)
  return Number.isFinite(value) ? value : null
}

/**
 * One entry per set number, keyed by `set_number`.
 *
 * When a set number is duplicated the **newest** row wins: the highest `id`,
 * which is the one the API wrote last. If neither row carries a numeric id (a
 * locally built row), the later array position wins. Rows without a usable set
 * number are skipped — they never matched a series before either.
 */
export function logsBySetNumber<T extends SetLogLike>(
  logs: readonly T[] | null | undefined,
): Map<number, T> {
  const bySet = new Map<number, T>()

  for (const log of logs ?? []) {
    const setNumber = logSetNumber(log)
    if (setNumber < 1) continue

    const current = bySet.get(setNumber)
    if (!current) {
      bySet.set(setNumber, log)
      continue
    }

    const candidateId = logId(log)
    const currentId = logId(current)
    if (candidateId == null || currentId == null || candidateId >= currentId) {
      bySet.set(setNumber, log)
    }
  }

  return bySet
}

/**
 * Highest logged set number, `0` when nothing is logged.
 *
 * This is what keeps `rowCount` honest: the prescription says how many rows to
 * show when the trainee is ahead of plan (`sets`), not how many log rows the
 * server happens to return.
 */
export function maxLoggedSet(logs: readonly SetLogLike[] | null | undefined): number {
  let max = 0
  for (const setNumber of logsBySetNumber(logs).keys()) {
    if (setNumber > max) max = setNumber
  }
  return max
}

/** Set numbers that have a log, ascending. Extra sets above `sets` included. */
export function loggedSetNumbers(logs: readonly SetLogLike[] | null | undefined): number[] {
  return [...logsBySetNumber(logs).keys()].sort((a, b) => a - b)
}

/**
 * How many distinct sets are ticked off.
 *
 * `cap` is the number of rows the caller renders: a log for set 9 of a 3-set
 * exercise is a real extra series and gets its own row, but a completion count
 * can never exceed the rows on screen — which is exactly what the progress badge
 * and the "incomplete sets" warning need.
 */
export function countCompletedSets(
  logs: readonly SetLogLike[] | null | undefined,
  cap?: number,
): number {
  let completed = 0
  for (const log of logsBySetNumber(logs).values()) {
    if (isLogCompleted(log)) completed++
  }
  if (cap == null) return completed
  return Math.min(completed, Math.max(0, cap))
}
