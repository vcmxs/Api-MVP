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
