/**
 * Pure analytics helpers for the progression screen.
 *
 * Everything in this module is side-effect free and framework agnostic so it can
 * be unit tested or reused by both the real dashboard view and the demo route.
 */

export interface ProgressionSetRow {
  date?: string
  completed_at?: string
  weight?: number | string | null
  weightUnit?: string
  weight_unit?: string
  reps?: number | string | null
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
  unit: string
  setNumber: number | null
  rpe: number | null
  rir: number | null
  orm: number | null
  volume: number
  isMass: boolean
}

export type RangeMode = "month" | "year"

export interface ChartDatum {
  key: string
  label: string
  when: Date
  setCount: number
  oneRm: number | null
  maxWeight: number | null
  volume: number | null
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

function pointKey(date: Date, mode: RangeMode): string {
  return mode === "month" ? dayKey(date) : `${date.getFullYear()}-${date.getMonth()}`
}

function aggregateGroup(
  group: NormalizedSet[],
  massUnit: string,
  mode: RangeMode,
  yearAnchor: number,
  dateLocale: string,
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
    .filter((value): value is number => value !== null)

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

  const label =
    mode === "month"
      ? `${when.getDate()}/${when.getMonth() + 1}`
      : new Date(yearAnchor, when.getMonth(), 1).toLocaleDateString(dateLocale, {
          month: "short",
        })

  return {
    key: pointKey(when, mode),
    label,
    when,
    setCount: group.length,
    oneRm: orms.length > 0 ? Math.max(...orms) : null,
    maxWeight: weights.length > 0 ? Math.max(...weights) : null,
    volume: mass.length > 0 ? round(volume, 1) : null,
    effort,
    effortKind,
    bestSet,
  }
}

/**
 * Groups sets into one point per day (month mode) or per month (year mode).
 * Points without mass data fall back to `null` so the lines show a gap.
 */
export function buildChartData(
  sets: NormalizedSet[],
  options: {
    mode: RangeMode
    monthAnchor: Date
    yearAnchor: number
    dateLocale: string
    massUnit: string
  },
): ChartDatum[] {
  const { mode, monthAnchor, yearAnchor, dateLocale, massUnit } = options

  const groups = new Map<string, NormalizedSet[]>()
  for (const set of sets) {
    const inPeriod =
      mode === "month"
        ? set.when.getFullYear() === monthAnchor.getFullYear() &&
          set.when.getMonth() === monthAnchor.getMonth()
        : set.when.getFullYear() === yearAnchor

    if (!inPeriod) continue

    const key = pointKey(set.when, mode)
    const bucket = groups.get(key)
    if (bucket) bucket.push(set)
    else groups.set(key, [set])
  }

  return Array.from(groups.values())
    .map((group) => aggregateGroup(group, massUnit, mode, yearAnchor, dateLocale))
    .sort((a, b) => a.when.getTime() - b.when.getTime())
}

/** Distinct training days inside the visible period. */
export function countPeriodSessions(
  sets: NormalizedSet[],
  options: { mode: RangeMode; monthAnchor: Date; yearAnchor: number },
): number {
  const { mode, monthAnchor, yearAnchor } = options
  const days = new Set<string>()

  for (const set of sets) {
    const inPeriod =
      mode === "month"
        ? set.when.getFullYear() === monthAnchor.getFullYear() &&
          set.when.getMonth() === monthAnchor.getMonth()
        : set.when.getFullYear() === yearAnchor

    if (inPeriod) days.add(dayKey(set.when))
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
