/**
 * Pure analytics helpers for the progression screen.
 *
 * Everything in this module is side-effect free and framework agnostic so it can
 * be unit tested or reused by both the real dashboard view and the demo route.
 */

import { RIR_FAILURE } from "./intensity"

export interface ProgressionSetRow {
  date?: string
  completed_at?: string
  /**
   * Day of the routine (`workout_plans.scheduled_date`, a bare `YYYY-MM-DD`).
   * When present it wins over `date` for bucketing, so a session typed in late
   * counts in the week it was prescribed instead of the day it was ticked.
   */
  scheduledDate?: string
  /** Localised exercise name as sent by the summary endpoint. */
  exercise?: string
  /** Untranslated `exercises.name`; the key that ties sets to one exercise. */
  canonicalName?: string | null
  exerciseLibraryId?: number | null
  workoutPlanId?: number | null
  weight?: number | string | null
  weightUnit?: string
  weight_unit?: string
  reps?: number | string | null
  /** Per-side result of a unilateral set; `reps` already holds the lower side. */
  repsLeft?: number | string | null
  repsRight?: number | string | null
  reps_left?: number | string | null
  reps_right?: number | string | null
  setNumber?: number
  set_number?: number
  rpe?: number | string | null
  rir?: number | string | null
  oneRepMax?: number | string | null
  one_rep_max?: number | string | null
}

export interface NormalizedSet {
  when: Date
  weight: number | null
  reps: number | null
  /** Per-side result of a unilateral set; `null` on a bilateral one. */
  repsLeft: number | null
  repsRight: number | null
  unit: string
  setNumber: number | null
  rpe: number | null
  rir: number | null
  orm: number | null
  volume: number
  isMass: boolean
}

/** Chart granularity/preset selector: a month, a whole year or a free range. */
export type RangeMode = "month" | "year" | "range"

/**
 * Bucket used for the chart points, derived from the length of the period: a
 * trailing window of a few weeks reads better one point per day, a season one
 * point per week, and anything past a year one point per month.
 */
export type ChartBucket = "day" | "week" | "month"

export interface MonthPeriod {
  kind: "month"
  /** Any date of the month; factories normalize it to the first day. */
  anchor: Date
}

export interface YearPeriod {
  kind: "year"
  year: number
}

export interface RangePeriod {
  kind: "range"
  /** Local midnight of the first selected day. Inclusive. */
  start: Date
  /** Local midnight of the last selected day. Inclusive. */
  end: Date
}

/**
 * Everything the chart needs to know about "what am I looking at". Bounds are
 * derived once with `periodBounds()` and shared by the chart, the session
 * counter and the empty state, so they can never disagree.
 */
export type ChartPeriod = MonthPeriod | YearPeriod | RangePeriod

export interface ChartDatum {
  key: string
  label: string
  when: Date
  setCount: number
  oneRm: number | null
  maxWeight: number | null
  volume: number | null
  /**
   * Reps performed in the bucket. `null` when the bucket has no rep count at
   * all. On a unilateral exercise both sides add up: `reps` alone only holds
   * the weaker side, so counting it once would understate the work.
   */
  reps: number | null
  /** Per-side reps of the bucket; `null` unless it has unilateral sets. */
  repsLeft: number | null
  repsRight: number | null
  effort: number | null
  effortKind: "rpe" | "rir" | null
  bestSet: NormalizedSet | null
}

export type WeeklyState =
  | "improving"
  | "maintaining"
  | "stagnant"
  | "fatigued"
  | "insufficient"

export interface WeeklyMetrics {
  oneRmPeak: number | null
  maxWeight: number | null
  volume: number
  avgRpe: number | null
  totalReps: number
  setCount: number
  sessionCount: number
}

export interface WeeklyDelta {
  current: number | null
  previous: number | null
  /** Percent variation, one decimal. `null` when there is no comparable base. */
  pct: number | null
  absolute: number | null
}

export interface WeeklySummary {
  state: WeeklyState
  /** Amount of consecutive flat weeks detected (only meaningful for stagnation). */
  weeks: number
  current: WeeklyMetrics
  previous: WeeklyMetrics
  deltas: {
    oneRm: WeeklyDelta
    maxWeight: WeeklyDelta
    volume: WeeklyDelta
  }
  rpeFrom: number | null
  rpeTo: number | null
  hasData: boolean
}

export interface DecoratedLog {
  set: NormalizedSet
  pr: boolean
  deltaWeight: number | null
  deltaReps: number | null
  deltaRpe: number | null
  equal: boolean
}

const PLATE_UNITS = new Set(["plates", "plate"])

export function isPlateUnit(unit: string): boolean {
  return PLATE_UNITS.has(unit.trim().toLowerCase())
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "string" ? Number.parseFloat(value) : value
  return Number.isFinite(parsed) ? parsed : null
}

function normalizeUnit(rawUnit: string): string {
  const unit = rawUnit.trim().toLowerCase()
  if (isPlateUnit(unit)) return "plates"
  if (unit === "lb" || unit === "lbs") return "lb"
  return "kg"
}

/** Epley formula, rounded to one decimal. */
export function epleyOneRepMax(weight: number, reps: number): number {
  return round(weight * (1 + reps / 30), 1)
}

/**
 * Reads a set date without moving it to another day.
 *
 * The payload's `date` is `exercise_logs.completed_at` when the set was logged
 * (a full timestamp with a zone) and falls back to the plan's
 * `scheduled_date`, which is a bare `YYYY-MM-DD`. `new Date("2026-12-03")` is
 * parsed as *UTC* midnight, so anywhere west of Greenwich it lands on 2 Dec
 * 20:00 and the set shows up under the wrong day, month and week — including
 * the weekly diagnostic, which buckets by local week. A date-only value is
 * therefore built as local midnight; timestamps keep the native parse.
 */
export function parseSetDate(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value

  const raw = String(value).trim()
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (dateOnly) {
    const [, year, month, day] = dateOnly
    return new Date(Number(year), Number(month) - 1, Number(day))
  }

  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/**
 * Normalizes heterogeneous API/mock rows into a sorted, typed collection.
 * `rpe` and `rir` are enforced to be integers (the UI never shows decimals).
 */
export function normalizeSets(rows: ProgressionSetRow[]): NormalizedSet[] {
  const sets: NormalizedSet[] = []

  for (const row of rows) {
    const rawDate = row.date || row.completed_at
    if (!rawDate) continue

    const when = parseSetDate(rawDate)
    if (!when) continue

    const rawUnit = String(row.weightUnit ?? row.weight_unit ?? "kg")
    const plates = isPlateUnit(rawUnit)
    const unit = normalizeUnit(rawUnit)
    const weight = toNumber(row.weight)
    const reps = toNumber(row.reps)
    // A unilateral set keeps the exact pair; `reps` above is the lower side.
    const repsLeft = toNumber(row.repsLeft ?? row.reps_left)
    const repsRight = toNumber(row.repsRight ?? row.reps_right)
    const isMass = !plates && weight !== null

    const suppliedOrm = toNumber(row.oneRepMax ?? row.one_rep_max)
    const orm =
      suppliedOrm !== null
        ? round(suppliedOrm, 1)
        : isMass && weight !== null && reps !== null
          ? epleyOneRepMax(weight, reps)
          : null

    const rawRpe = toNumber(row.rpe)
    const rawRir = toNumber(row.rir)

    sets.push({
      when,
      weight,
      reps,
      repsLeft,
      repsRight,
      unit,
      setNumber: row.setNumber ?? row.set_number ?? null,
      rpe: rawRpe !== null ? Math.round(rawRpe) : null,
      rir: rawRir !== null ? Math.round(rawRir) : null,
      orm,
      volume: isMass && weight !== null && reps !== null ? weight * reps : 0,
      isMass,
    })
  }

  return sets.sort((a, b) => a.when.getTime() - b.when.getTime())
}

/** Dominant mass unit (kg/lb) used for the chart axes. */
export function pickMassUnit(sets: NormalizedSet[]): string {
  const counts = new Map<string, number>()
  for (const set of sets) {
    if (!set.isMass) continue
    counts.set(set.unit, (counts.get(set.unit) ?? 0) + 1)
  }

  let best = "kg"
  let bestCount = 0
  counts.forEach((count, unit) => {
    if (count > bestCount) {
      best = unit
      bestCount = count
    }
  })
  return best
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

/**
 * Local midnight of the given day. Every period boundary and every comparison
 * is done with local days: the payload mixes full timestamps with bare
 * `YYYY-MM-DD` values (see `parseSetDate`), so a period must never shift by a
 * day depending on the machine's timezone.
 */
export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function monthPeriod(anchor: Date): MonthPeriod {
  return { kind: "month", anchor: new Date(anchor.getFullYear(), anchor.getMonth(), 1) }
}

export function yearPeriod(year: number): YearPeriod {
  return { kind: "year", year }
}

/** Inclusive day range. The ends are swapped when they arrive reversed. */
export function rangePeriod(start: Date, end: Date): RangePeriod {
  const from = startOfLocalDay(start)
  const to = startOfLocalDay(end)
  return from.getTime() <= to.getTime()
    ? { kind: "range", start: from, end: to }
    : { kind: "range", start: to, end: from }
}

/** Trailing window of `days` days ending today (`today` included). */
export function lastDaysPeriod(today: Date, days: number): RangePeriod {
  const end = startOfLocalDay(today)
  return { kind: "range", start: addDays(end, -(Math.max(days, 1) - 1)), end }
}

export function periodMode(period: ChartPeriod): RangeMode {
  return period.kind
}

/** Half-open bounds used to filter sets: `start <= when < endExclusive`. */
export function periodBounds(period: ChartPeriod): { start: Date; endExclusive: Date } {
  if (period.kind === "month") {
    const start = monthPeriod(period.anchor).anchor
    return { start, endExclusive: new Date(start.getFullYear(), start.getMonth() + 1, 1) }
  }
  if (period.kind === "year") {
    return { start: new Date(period.year, 0, 1), endExclusive: new Date(period.year + 1, 0, 1) }
  }
  return {
    start: startOfLocalDay(period.start),
    endExclusive: addDays(startOfLocalDay(period.end), 1),
  }
}

/** Amount of calendar days covered, both ends included. */
export function periodLengthDays(period: ChartPeriod): number {
  const { start, endExclusive } = periodBounds(period)
  // Rounded because a DST switch makes a local day 23 or 25 hours long.
  return Math.max(1, Math.round((endExclusive.getTime() - start.getTime()) / 86_400_000))
}

export function containsDate(period: ChartPeriod, when: Date): boolean {
  const { start, endExclusive } = periodBounds(period)
  return when.getTime() >= start.getTime() && when.getTime() < endExclusive.getTime()
}

/**
 * A date that identifies the period, used when switching granularity (e.g. the
 * last month of the selected year). Clamped to `today` so jumping from a future
 * month/year never lands ahead of the current day.
 */
export function periodReferenceDate(period: ChartPeriod, today?: Date): Date {
  const { start, endExclusive } = periodBounds(period)
  const reference = period.kind === "month" ? start : addDays(endExclusive, -1)
  if (today && reference.getTime() > today.getTime()) return startOfLocalDay(today)
  return reference
}

/** Moves the period one step back/forward. Ranges slide by their own length. */
export function shiftPeriod(period: ChartPeriod, direction: -1 | 1): ChartPeriod {
  if (period.kind === "month") {
    return monthPeriod(
      new Date(period.anchor.getFullYear(), period.anchor.getMonth() + direction, 1),
    )
  }
  if (period.kind === "year") return yearPeriod(period.year + direction)

  const days = periodLengthDays(period)
  return rangePeriod(addDays(period.start, direction * days), addDays(period.end, direction * days))
}

/** True when the period already reaches today, i.e. "next" must be disabled. */
export function isCurrentPeriod(period: ChartPeriod, today: Date): boolean {
  const todayStart = startOfLocalDay(today)
  if (period.kind === "month") {
    const start = monthPeriod(period.anchor).anchor
    return (
      start.getFullYear() > todayStart.getFullYear() ||
      (start.getFullYear() === todayStart.getFullYear() &&
        start.getMonth() >= todayStart.getMonth())
    )
  }
  if (period.kind === "year") return period.year >= todayStart.getFullYear()
  return startOfLocalDay(period.end).getTime() >= todayStart.getTime()
}

export function formatPeriodLabel(period: ChartPeriod, dateLocale: string): string {
  if (period.kind === "month") {
    return monthPeriod(period.anchor).anchor.toLocaleDateString(dateLocale, {
      month: "long",
      year: "numeric",
    })
  }
  if (period.kind === "year") return String(period.year)

  const start = startOfLocalDay(period.start)
  const end = startOfLocalDay(period.end)
  const formatDay = (date: Date) =>
    date.toLocaleDateString(dateLocale, { day: "numeric", month: "short" })
  return `${formatDay(start)} – ${formatDay(end)} ${end.getFullYear()}`
}

/** Up to ~6 weeks one point per day, up to ~7 months one per week. */
const DAY_BUCKET_MAX_DAYS = 45
const WEEK_BUCKET_MAX_DAYS = 210

export function bucketForPeriod(period: ChartPeriod): ChartBucket {
  const days = periodLengthDays(period)
  if (days <= DAY_BUCKET_MAX_DAYS) return "day"
  if (days <= WEEK_BUCKET_MAX_DAYS) return "week"
  return "month"
}

function bucketStart(date: Date, bucket: ChartBucket): Date {
  if (bucket === "month") return new Date(date.getFullYear(), date.getMonth(), 1)
  if (bucket === "week") return startOfWeek(date)
  return startOfLocalDay(date)
}

function bucketKey(date: Date, bucket: ChartBucket): string {
  const start = bucketStart(date, bucket)
  if (bucket === "month") return `${start.getFullYear()}-${start.getMonth()}`
  return dayKey(start)
}

function bucketLabel(
  date: Date,
  bucket: ChartBucket,
  dateLocale: string,
  withYear: boolean,
): string {
  const start = bucketStart(date, bucket)
  if (bucket === "month") {
    return start.toLocaleDateString(
      dateLocale,
      withYear ? { month: "short", year: "2-digit" } : { month: "short" },
    )
  }
  // Day buckets are labelled with their own date, week ones with their Monday.
  return `${start.getDate()}/${start.getMonth() + 1}`
}

function aggregateGroup(
  group: NormalizedSet[],
  massUnit: string,
  bucket: ChartBucket,
  dateLocale: string,
  withYear: boolean,
): ChartDatum {
  const when = group[0].when
  const mass = group.filter((set) => set.isMass && set.unit === massUnit)

  const orms = mass
    .map((set) => set.orm)
    .filter((value): value is number => value !== null)
  const weights = mass
    .map((set) => set.weight)
    .filter((value): value is number => value !== null)
  const rpes = group
    .map((set) => set.rpe)
    .filter((value): value is number => value !== null)
  const rirs = group
    .map((set) => set.rir)
    // A set taken to failure is stored as `RIR_FAILURE` (-1); averaging it in
    // would drag the effort line below zero, so it is left out of the mean.
    .filter((value): value is number => value !== null && value !== RIR_FAILURE)

  let effort: number | null = null
  let effortKind: "rpe" | "rir" | null = null
  if (rpes.length > 0) {
    effort = Math.round(rpes.reduce((sum, value) => sum + value, 0) / rpes.length)
    effortKind = "rpe"
  } else if (rirs.length > 0) {
    effort = Math.round(rirs.reduce((sum, value) => sum + value, 0) / rirs.length)
    effortKind = "rir"
  }

  const bestSet =
    mass
      .filter((set) => set.orm !== null)
      .sort((a, b) => (b.orm ?? 0) - (a.orm ?? 0))[0] ?? null

  const volume = mass.reduce((sum, set) => sum + set.volume, 0)

  // Reps are the only series that survives a 0 kg log (bodyweight work, a
  // machine with no load reference) and the only one that tells a unilateral
  // story — so the two sides are summed per set instead of counting `reps`,
  // which only holds the weaker side, once.
  const sided = group.filter((set) => set.repsLeft !== null || set.repsRight !== null)
  const repsLeft = sided.length > 0
    ? sided.reduce((sum, set) => sum + (set.repsLeft ?? 0), 0)
    : null
  const repsRight = sided.length > 0
    ? sided.reduce((sum, set) => sum + (set.repsRight ?? 0), 0)
    : null
  const reps = group.reduce<number | null>((sum, set) => {
    const counted = set.repsLeft !== null || set.repsRight !== null
      ? (set.repsLeft ?? 0) + (set.repsRight ?? 0)
      : set.reps
    return counted === null ? sum : (sum ?? 0) + counted
  }, null)

  return {
    key: bucketKey(when, bucket),
    label: bucketLabel(when, bucket, dateLocale, withYear),
    when,
    setCount: group.length,
    oneRm: orms.length > 0 ? Math.max(...orms) : null,
    maxWeight: weights.length > 0 ? Math.max(...weights) : null,
    volume: mass.length > 0 ? round(volume, 1) : null,
    reps,
    repsLeft,
    repsRight,
    effort,
    effortKind,
    bestSet,
  }
}

/**
 * Groups the sets inside `period` into one point per day, week or month
 * (see `bucketForPeriod`). Points without mass data fall back to `null` so the
 * lines show a gap instead of a fake zero.
 */
export function buildChartData(
  sets: NormalizedSet[],
  options: {
    period: ChartPeriod
    dateLocale: string
    massUnit: string
  },
): ChartDatum[] {
  const { period, dateLocale, massUnit } = options
  const bucket = bucketForPeriod(period)
  // A very long custom range can repeat "jan"/"dec"; then the year is added.
  const withYear = bucket === "month" && periodLengthDays(period) > 366

  const groups = new Map<string, NormalizedSet[]>()
  for (const set of sets) {
    if (!containsDate(period, set.when)) continue

    const key = bucketKey(set.when, bucket)
    const existing = groups.get(key)
    if (existing) existing.push(set)
    else groups.set(key, [set])
  }

  return Array.from(groups.values())
    .map((group) => aggregateGroup(group, massUnit, bucket, dateLocale, withYear))
    .sort((a, b) => a.when.getTime() - b.when.getTime())
}

/** Distinct training days inside the visible period. */
export function countPeriodSessions(sets: NormalizedSet[], period: ChartPeriod): number {
  const days = new Set<string>()

  for (const set of sets) {
    if (containsDate(period, set.when)) days.add(dayKey(set.when))
  }

  return days.size
}

function startOfWeek(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const offset = (copy.getDay() + 6) % 7 // Monday = 0
  copy.setDate(copy.getDate() - offset)
  return copy
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}

function metricsForWeek(
  sets: NormalizedSet[],
  from: Date,
  to: Date,
  massUnit: string,
): WeeklyMetrics {
  const inWeek = sets.filter((set) => set.when >= from && set.when < to)
  const mass = inWeek.filter((set) => set.isMass && set.unit === massUnit)

  const orms = mass
    .map((set) => set.orm)
    .filter((value): value is number => value !== null)
  const weights = mass
    .map((set) => set.weight)
    .filter((value): value is number => value !== null)
  const reps = mass
    .map((set) => set.reps)
    .filter((value): value is number => value !== null)
  const rpes = inWeek
    .map((set) => set.rpe)
    .filter((value): value is number => value !== null)

  return {
    oneRmPeak: orms.length > 0 ? Math.max(...orms) : null,
    maxWeight: weights.length > 0 ? Math.max(...weights) : null,
    volume: round(
      mass.reduce((sum, set) => sum + set.volume, 0),
      1,
    ),
    avgRpe:
      rpes.length > 0
        ? round(rpes.reduce((sum, value) => sum + value, 0) / rpes.length, 1)
        : null,
    totalReps: reps.reduce((sum, value) => sum + value, 0),
    setCount: inWeek.length,
    sessionCount: new Set(inWeek.map((set) => dayKey(set.when))).size,
  }
}

function buildDelta(current: number | null, previous: number | null): WeeklyDelta {
  const absolute =
    current !== null && previous !== null ? round(current - previous, 1) : null
  const pct =
    current !== null && previous !== null && previous !== 0
      ? round(((current - previous) / previous) * 100, 1)
      : null

  return { current, previous, pct, absolute }
}

function isFlatWeek(current: WeeklyMetrics, previous: WeeklyMetrics): boolean {
  const ormFlat =
    current.oneRmPeak === null || previous.oneRmPeak === null
      ? current.oneRmPeak === previous.oneRmPeak
      : Math.abs(
          ((current.oneRmPeak - previous.oneRmPeak) / previous.oneRmPeak) * 100,
        ) < 0.5

  return ormFlat && current.totalReps === previous.totalReps
}

/**
 * Compares the current week (containing `today`) with the two previous weeks and
 * classifies the trend. Week starts on Monday.
 */
export function buildWeeklySummary(
  sets: NormalizedSet[],
  today: Date,
  massUnit: string,
): WeeklySummary {
  const currentStart = startOfWeek(today)
  const previousStart = addDays(currentStart, -7)
  const oldestStart = addDays(currentStart, -14)

  const current = metricsForWeek(sets, currentStart, addDays(currentStart, 7), massUnit)
  const previous = metricsForWeek(sets, previousStart, currentStart, massUnit)
  const oldest = metricsForWeek(sets, oldestStart, previousStart, massUnit)

  const oneRm = buildDelta(current.oneRmPeak, previous.oneRmPeak)
  const maxWeight = buildDelta(current.maxWeight, previous.maxWeight)
  const volume = buildDelta(current.volume, previous.volume)

  const hasData = current.setCount > 0 && previous.setCount > 0
  const rpeFrom = previous.avgRpe
  const rpeTo = current.avgRpe

  let state: WeeklyState = "insufficient"
  let weeks = 1

  if (hasData) {
    const loadStable =
      (maxWeight.pct === null || Math.abs(maxWeight.pct) <= 2) &&
      (volume.pct === null || Math.abs(volume.pct) <= 5)
    const effortRose = rpeFrom !== null && rpeTo !== null && rpeTo - rpeFrom >= 0.5

    if (loadStable && effortRose) {
      state = "fatigued"
    } else if (oneRm.pct !== null && oneRm.pct >= 0.5) {
      state = "improving"
    } else if (
      oldest.setCount > 0 &&
      isFlatWeek(current, previous) &&
      isFlatWeek(previous, oldest)
    ) {
      state = "stagnant"
      // current + previous + oldest are flat, i.e. three consecutive weeks.
      weeks = 3
    } else {
      state = "maintaining"
    }
  }

  return {
    state,
    weeks,
    current,
    previous,
    deltas: { oneRm, maxWeight, volume },
    rpeFrom,
    rpeTo,
    hasData,
  }
}

/**
 * Flags personal records (highest estimated 1RM so far) and computes the delta
 * against the immediately previous set. Returned newest first.
 */
export function decorateLogs(sets: NormalizedSet[]): DecoratedLog[] {
  const ordered = sets
    .slice()
    .sort((a, b) => a.when.getTime() - b.when.getTime())

  // Highest score seen so far. `null` until a comparable set establishes it, so
  // the first ever set is a baseline instead of a fake PR.
  let bestScore: number | null = null
  let previous: NormalizedSet | null = null
  const decorated: DecoratedLog[] = []

  for (const set of ordered) {
    const score =
      set.orm ??
      (set.isMass && set.weight !== null && set.reps !== null
        ? set.weight * set.reps
        : (set.weight ?? Number.NEGATIVE_INFINITY))

    // The first ever set only establishes the baseline; it is not a PR.
    const pr = bestScore !== null && score > bestScore
    if (Number.isFinite(score) && (bestScore === null || score > bestScore)) {
      bestScore = score
    }

    const deltaWeight =
      previous && previous.weight !== null && set.weight !== null
        ? round(set.weight - previous.weight, 2)
        : null
    const deltaReps =
      previous && previous.reps !== null && set.reps !== null
        ? set.reps - previous.reps
        : null
    const deltaRpe =
      previous && previous.rpe !== null && set.rpe !== null
        ? set.rpe - previous.rpe
        : null

    const equal =
      deltaWeight === 0 &&
      deltaReps === 0 &&
      (deltaRpe === null || deltaRpe === 0)

    decorated.push({ set, pr, deltaWeight, deltaReps, deltaRpe, equal })
    previous = set
  }

  return decorated.reverse()
}

export function formatClock(when: Date, locale: string): string {
  return when.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
}

/* -------------------------------------------------------------------------- */
/* Summary screen: period comparison, per exercise and per client             */
/* -------------------------------------------------------------------------- */

/** Local Monday–Sunday week containing `anchor`. */
export function weekPeriod(anchor: Date): RangePeriod {
  const monday = startOfWeek(anchor)
  return rangePeriod(monday, addDays(monday, 6))
}

/**
 * The period the summary screen compares against: the same length immediately
 * before. A week shifts 7 days, a month moves to the previous calendar month,
 * a year to the previous year and a free range slides back by its own length
 * (all delegated to `shiftPeriod`).
 */
export function previousPeriod(period: ChartPeriod): ChartPeriod {
  return shiftPeriod(period, -1)
}

/** `YYYY-MM-DD` of a local day — the format the summary endpoint expects. */
function dayParam(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

/** Inclusive local-day window of a period, as `from`/`to` query values. */
export function periodDayParams(period: ChartPeriod): { from: string; to: string } {
  const { start, endExclusive } = periodBounds(period)
  return { from: dayParam(start), to: dayParam(addDays(endExclusive, -1)) }
}

/**
 * Single window covering a period *and* the one before it. One request per
 * client carries both periods; the client splits them with `containsDate`,
 * because only the browser knows the viewer's local day.
 */
export function comparisonDayParams(period: ChartPeriod): { from: string; to: string } {
  const current = periodDayParams(period)
  const previous = periodDayParams(previousPeriod(period))
  return { from: previous.from, to: current.to }
}

/** Same normalisation the SQL `exercise_normalize_name()` applies. */
function normalizeExerciseKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/**
 * Normalises the summary payload, bucketing each set on the routine's day
 * (`scheduledDate`) when the API sends one. `normalizeSets` keeps reading `date`
 * for the progression chart, so the swap happens here instead of changing what
 * the existing screen shows.
 */
export function normalizeSummarySets(rows: ProgressionSetRow[]): NormalizedSet[] {
  return normalizeSets(
    rows.map((row) => ({
      ...row,
      date: row.scheduledDate || row.date || row.completed_at,
    })),
  )
}

export interface ExerciseGroup {
  /** Normalised canonical name: the identity of the exercise across locales. */
  key: string
  /** Name in the request language. */
  name: string
  canonicalName: string | null
  exerciseLibraryId: number | null
  /** Ascending by date. */
  sets: NormalizedSet[]
}

/**
 * Splits a window's sets per exercise. The first display name seen for a key is
 * kept; the API localises consistently inside one response.
 */
export function groupSetsByExercise(rows: ProgressionSetRow[]): ExerciseGroup[] {
  const groups = new Map<string, ExerciseGroup>()

  for (const row of rows) {
    const name = String(row.exercise ?? row.canonicalName ?? "").trim()
    const canonicalName = row.canonicalName ? String(row.canonicalName).trim() : null
    const key = normalizeExerciseKey(canonicalName || name)
    if (!key) continue

    const [set] = normalizeSummarySets([row])
    if (!set) continue

    const existing = groups.get(key)
    if (existing) {
      existing.sets.push(set)
    } else {
      groups.set(key, {
        key,
        name: name || key,
        canonicalName,
        exerciseLibraryId: row.exerciseLibraryId ?? null,
        sets: [set],
      })
    }
  }

  const list = Array.from(groups.values())
  for (const group of list) group.sets.sort((a, b) => a.when.getTime() - b.when.getTime())
  return list.sort((a, b) => a.name.localeCompare(b.name))
}

export interface PeriodSummary {
  /** Sets logged in the window, any unit. */
  setCount: number
  /** Distinct days with at least one set. */
  sessionCount: number
  /**
   * Reps performed. On a unilateral set both sides add up, like the chart does:
   * `reps` alone only holds the weaker side.
   */
  totalReps: number | null
  /** Weight moved, mass-unit sets only (`plates` are counts and never add up). */
  totalVolume: number
  /** Mean load of the mass sets, one decimal. */
  avgWeight: number | null
  maxWeight: number | null
  bestOneRm: number | null
  /** Mean reps of a set; on a unilateral set, the weaker side. */
  avgReps: number | null
  avgRpe: number | null
  /** A set taken to failure is stored as `RIR_FAILURE` and kept out of the mean. */
  avgRir: number | null
  firstDate: Date | null
  lastDate: Date | null
}

/** Aggregates the sets of one exercise (or one day) in a period. */
export function summarizeSets(sets: NormalizedSet[], massUnit?: string): PeriodSummary {
  const unit = massUnit ?? pickMassUnit(sets)
  const mass = sets.filter((set) => set.isMass && set.unit === unit)

  const orms = mass.map((set) => set.orm).filter((value): value is number => value !== null)
  const weights = mass.map((set) => set.weight).filter((value): value is number => value !== null)
  const rpes = sets.map((set) => set.rpe).filter((value): value is number => value !== null)
  const rirs = sets
    .map((set) => set.rir)
    .filter((value): value is number => value !== null && value !== RIR_FAILURE)
  const reps = sets.map((set) => set.reps).filter((value): value is number => value !== null)

  const totalReps = sets.reduce<number | null>((sum, set) => {
    const sided = set.repsLeft !== null || set.repsRight !== null
    const counted = sided ? (set.repsLeft ?? 0) + (set.repsRight ?? 0) : set.reps
    return counted === null ? sum : (sum ?? 0) + counted
  }, null)

  const mean = (values: number[], decimals: number): number | null =>
    values.length > 0
      ? round(values.reduce((sum, value) => sum + value, 0) / values.length, decimals)
      : null

  const dates = sets.map((set) => set.when.getTime())

  return {
    setCount: sets.length,
    sessionCount: new Set(sets.map((set) => dayKey(set.when))).size,
    totalReps,
    totalVolume: round(mass.reduce((sum, set) => sum + set.volume, 0), 1),
    avgWeight: mean(weights, 1),
    maxWeight: weights.length > 0 ? Math.max(...weights) : null,
    bestOneRm: orms.length > 0 ? Math.max(...orms) : null,
    avgReps: mean(reps, 1),
    avgRpe: mean(rpes, 1),
    avgRir: mean(rirs, 1),
    firstDate: dates.length > 0 ? new Date(Math.min(...dates)) : null,
    lastDate: dates.length > 0 ? new Date(Math.max(...dates)) : null,
  }
}

export type SummaryMetricKey = "reps" | "weight" | "volume" | "oneRm" | "rir" | "rpe"

/**
 * - `better` / `worse`: both periods have data and the change goes the right way.
 * - `same`: no meaningful change.
 * - `new`: nothing to compare against in the previous period.
 * - `none`: the current period has no value for this metric either.
 */
export type DeltaDirection = "better" | "worse" | "same" | "new" | "none"

export interface MetricDelta {
  key: SummaryMetricKey
  current: number | null
  previous: number | null
  /** `current - previous`, one decimal. `null` when either side is missing. */
  delta: number | null
  /** Percent change. `null` when the previous value is missing or zero. */
  pct: number | null
  direction: DeltaDirection
  /** `false` for RIR/RPE, where a lower number means the same work felt easier. */
  higherIsBetter: boolean
}

const SUMMARY_METRICS: {
  key: SummaryMetricKey
  higherIsBetter: boolean
  read: (summary: PeriodSummary) => number | null
}[] = [
  { key: "reps", higherIsBetter: true, read: (summary) => summary.totalReps },
  { key: "weight", higherIsBetter: true, read: (summary) => summary.avgWeight },
  {
    key: "volume",
    higherIsBetter: true,
    read: (summary) => (summary.setCount > 0 ? summary.totalVolume : null),
  },
  { key: "oneRm", higherIsBetter: true, read: (summary) => summary.bestOneRm },
  { key: "rir", higherIsBetter: false, read: (summary) => summary.avgRir },
  { key: "rpe", higherIsBetter: false, read: (summary) => summary.avgRpe },
]

/**
 * Compares the current period with the previous one, metric by metric.
 *
 * Colour rule (the caller renders `direction`): more reps, more load, more
 * volume or a higher estimated 1RM is an improvement; a lower RIR or RPE is an
 * improvement too, because the same or more work felt easier. Anything without
 * a base in the previous period is `new` and stays neutral.
 */
export function compareSummaries(current: PeriodSummary, previous: PeriodSummary | null): MetricDelta[] {
  return SUMMARY_METRICS.map(({ key, higherIsBetter, read }) => {
    const currentValue = read(current)
    const previousValue = previous ? read(previous) : null

    if (currentValue === null) {
      return {
        key,
        current: null,
        previous: previousValue,
        delta: null,
        pct: null,
        direction: "none" as const,
        higherIsBetter,
      }
    }
    if (previousValue === null) {
      return {
        key,
        current: currentValue,
        previous: null,
        delta: null,
        pct: null,
        direction: "new" as const,
        higherIsBetter,
      }
    }

    const delta = round(currentValue - previousValue, 1)
    const pct = previousValue !== 0 ? round((delta / previousValue) * 100, 1) : null
    // A tenth is the smallest step any metric shows, so a zero there means the
    // two periods are the same value.
    const direction: DeltaDirection = delta === 0 ? "same" : delta > 0 === higherIsBetter ? "better" : "worse"

    return { key, current: currentValue, previous: previousValue, delta, pct, direction, higherIsBetter }
  })
}

export interface DaySeriesEntry {
  /** Local midnight of the day. */
  date: Date
  summary: PeriodSummary
  /** Change against the previous day *with data* inside the period. */
  deltaReps: number | null
  deltaWeight: number | null
  deltaRir: number | null
  deltaRpe: number | null
}

export interface WeekSeriesGroup {
  /** Local Monday of the week. */
  weekStart: Date
  /** Newest day first. */
  days: DaySeriesEntry[]
}

function diffOrNull(current: number | null, previous: number | null): number | null {
  return current !== null && previous !== null ? round(current - previous, 1) : null
}

/** One summary per training day, ascending, each with its change vs the day before. */
export function buildDailySeries(sets: NormalizedSet[], massUnit?: string): DaySeriesEntry[] {
  const unit = massUnit ?? pickMassUnit(sets)
  const byDay = new Map<string, NormalizedSet[]>()
  for (const set of sets) {
    const key = dayKey(set.when)
    const bucket = byDay.get(key)
    if (bucket) bucket.push(set)
    else byDay.set(key, [set])
  }

  const days = Array.from(byDay.values())
    .map((group) => ({ date: startOfLocalDay(group[0].when), summary: summarizeSets(group, unit) }))
    .sort((a, b) => a.date.getTime() - b.date.getTime())

  return days.map((day, index) => {
    const previous = index > 0 ? days[index - 1].summary : null
    return {
      ...day,
      deltaReps: previous ? diffOrNull(day.summary.totalReps, previous.totalReps) : null,
      deltaWeight: previous ? diffOrNull(day.summary.maxWeight, previous.maxWeight) : null,
      deltaRir: previous ? diffOrNull(day.summary.avgRir, previous.avgRir) : null,
      deltaRpe: previous ? diffOrNull(day.summary.avgRpe, previous.avgRpe) : null,
    }
  })
}

/** Groups the daily series by Monday, newest week first, days newest first. */
export function bucketByWeek(days: DaySeriesEntry[]): WeekSeriesGroup[] {
  const groups = new Map<number, WeekSeriesGroup>()

  for (const day of days) {
    const weekStart = startOfWeek(day.date)
    const key = weekStart.getTime()
    const existing = groups.get(key)
    if (existing) existing.days.push(day)
    else groups.set(key, { weekStart, days: [day] })
  }

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      days: group.days.slice().sort((a, b) => b.date.getTime() - a.date.getTime()),
    }))
    .sort((a, b) => b.weekStart.getTime() - a.weekStart.getTime())
}
