/**
 * Streak math for the trainee dashboard ("Rachas").
 *
 * A streak only means something if it knows what the week is *supposed* to look
 * like. A trainee on a Mon/Wed/Fri plan is not "missing" Tuesday and Thursday —
 * those are rest days, and a rest day must never break the streak. So the walk
 * below is driven by two inputs:
 *
 *   - `trainingDays`: ISO weekdays the trainee committed to (1 = Monday …
 *     7 = Sunday, stored in `users.training_days`). `Date#getDay()` returns
 *     0 for Sunday, hence `isoWeekday()`.
 *   - `trainedDayKeys`: local `YYYY-MM-DD` days with attendance, straight from
 *     `GET /users/:id/streak`. Those arrive already expressed in the browser's
 *     timezone, so they are used **as keys, never re-parsed**: `new Date("2026-
 *     12-08")` is UTC midnight and would land on 7 Dec west of Greenwich — the
 *     exact off-by-one-day bug `parseSetDate` closed for the Progression chart.
 *
 * The four day statuses:
 *
 *   trained  attendance that day (on a rest day too: `bonus`, still counts)
 *   missed   a training day with no attendance, in the past  → breaks the streak
 *   rest     not a training day and no attendance            → neutral, ignored
 *   pending  today, a training day, nothing logged *yet*     → neutral
 *
 * `pending` is what keeps the card from reading 0 at 9 a.m. on a training day
 * before the session happens: today neither extends nor breaks the streak.
 *
 * Everything here is pure so the panel can recompute the streak while the
 * trainee toggles days, before anything is saved.
 */

/** ISO weekday order: 1 = Monday … 7 = Sunday. */
export const TRAINING_DAY_ORDER = [1, 2, 3, 4, 5, 6, 7] as const

/** Mon–Sat, the week the plan builder defaults to. Mirrors the DB default. */
export const DEFAULT_TRAINING_DAYS = [1, 2, 3, 4, 5, 6]

export type StreakDayStatus = "trained" | "missed" | "rest" | "pending"

export interface StreakDay {
  /** Local `YYYY-MM-DD` — the same key domain the API returns. */
  key: string
  date: Date
  /** ISO weekday, 1 = Monday … 7 = Sunday. */
  weekday: number
  isTrainingDay: boolean
  status: StreakDayStatus
  /** Trained on a day that is not a training day: counts, but is not required. */
  bonus: boolean
  isToday: boolean
}

export interface StreakSummary {
  /** Consecutive training days attended, ignoring rest days. */
  current: number
  /** Longest run inside the loaded window. */
  longest: number
  trainedCount: number
  missedCount: number
  /** Training days that have already happened in the window. */
  expectedCount: number
  /** `YYYY-MM-DD` of the most recent attended day, or null. */
  lastTrainedKey: string | null
}

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** ISO weekday for a date: `getDay()` 0 (Sunday) becomes 7. */
export function isoWeekday(date: Date): number {
  const day = date.getDay()
  return day === 0 ? 7 : day
}

/** Local `YYYY-MM-DD` for a Date. */
export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

/** Local midnight for a `YYYY-MM-DD` key. */
export function parseDayKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number)
  return new Date(year, month - 1, day)
}

/**
 * Local day key for either a `YYYY-MM-DD` string (returned untouched, it is
 * already a local day) or a timestamp (`completed_at`), which is converted to
 * the local calendar day exactly once.
 */
export function dayKeyOf(value: string | Date): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : dayKey(value)
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (DAY_KEY_PATTERN.test(trimmed)) return trimmed
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : dayKey(parsed)
}

/** `date` shifted by `amount` days, at local midnight (DST-safe). */
export function addDays(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount)
}

/** Sorted, de-duplicated 1…7 list; falls back to the default week when empty. */
export function normalizeTrainingDays(input: unknown): number[] {
  if (!Array.isArray(input)) return [...DEFAULT_TRAINING_DAYS]
  const days = new Set<number>()
  for (const value of input) {
    const day = Number(value)
    if (!Number.isInteger(day) || day < 1 || day > 7) continue
    days.add(day)
  }
  if (days.size === 0) return [...DEFAULT_TRAINING_DAYS]
  return [...days].sort((a, b) => a - b)
}

/**
 * One entry per day of the window, oldest first, ending with today.
 *
 * `trainedDayKeys` is a set of local `YYYY-MM-DD` keys (the API's
 * `trainedDates`), so ordering and de-duplication are handled by the caller's
 * `Set` and the same key can never be counted twice.
 */
export function buildStreakDays({
  today,
  trainedDayKeys,
  trainingDays,
  windowDays = 90,
}: {
  today?: Date
  trainedDayKeys: Iterable<string>
  trainingDays: number[]
  windowDays?: number
}): StreakDay[] {
  const anchor = today ?? new Date()
  const todayDate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate())
  const todayKey = dayKey(todayDate)
  const total = Math.max(1, Math.floor(windowDays))
  const training = new Set(normalizeTrainingDays(trainingDays))
  const trained = new Set<string>()
  for (const key of trainedDayKeys) {
    const normalized = dayKeyOf(key)
    if (normalized) trained.add(normalized)
  }

  const days: StreakDay[] = []
  for (let offset = total - 1; offset >= 0; offset -= 1) {
    const date = addDays(todayDate, -offset)
    const key = dayKey(date)
    const weekday = isoWeekday(date)
    const isTrainingDay = training.has(weekday)
    const isToday = key === todayKey
    const attended = trained.has(key)

    let status: StreakDayStatus
    if (attended) status = "trained"
    else if (!isTrainingDay) status = "rest"
    else status = isToday ? "pending" : "missed"

    days.push({
      key,
      date,
      weekday,
      isTrainingDay,
      status,
      bonus: attended && !isTrainingDay,
      isToday,
    })
  }

  return days
}

/**
 * Current and longest streak over the built window.
 *
 * Current walks back from today: `trained` extends it, `rest` is skipped
 * entirely, `missed` ends it, and a `pending` today (nothing logged yet) is
 * skipped instead of breaking — the day is still in progress. Longest scans the
 * whole window with the same rule, so a rest day in the middle of a run does not
 * split it.
 */
export function computeStreak(days: StreakDay[]): StreakSummary {
  let current = 0
  let longest = 0
  let run = 0
  let trainedCount = 0
  let missedCount = 0
  let expectedCount = 0
  let lastTrainedKey: string | null = null

  for (const day of days) {
    if (day.status === "trained") {
      trainedCount += 1
      lastTrainedKey = day.key
      run += 1
      if (run > longest) longest = run
    } else if (day.status === "missed") {
      missedCount += 1
      run = 0
    } else if (day.status === "pending") {
      // Today, still in progress: neither extends nor breaks the run.
    } else {
      // Rest day: neutral, the run survives it.
    }
    if (day.isTrainingDay && day.status !== "pending") expectedCount += 1
  }

  for (let index = days.length - 1; index >= 0; index -= 1) {
    const day = days[index]
    if (day.status === "trained") current += 1
    else if (day.status === "pending" || day.status === "rest") continue
    else break
  }

  return { current, longest, trainedCount, missedCount, expectedCount, lastTrainedKey }
}
