"use client"

import type { ReactNode } from "react"
import { Info } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { formatDecimal, formatLoad } from "@/lib/format"
import { useLanguage, useT } from "@/lib/i18n"
import { effortColor, formatEffort } from "@/lib/intensity"
import { usePreviousSessionLogs, type PreviousSessionSet } from "@/lib/use-last-session-history"
import { formatSetReps } from "@/lib/unilateral"

/** Load pill of the block, the same cyan the read-only "Anterior" column uses. */
const LOAD_CHIP_STYLE = { backgroundColor: "rgba(0,255,255,0.08)", color: "#00ffff" } as const

/**
 * `2026-12-03` → "3 dic 2026" / "Dec 3, 2026".
 *
 * Date-only strings are parsed at local midnight on purpose: `new Date("...")`
 * is UTC midnight, which lands on the previous day in UTC-negative timezones
 * (the rule `lib/progression-analytics.ts#parseSetDate` already documents).
 */
function formatSessionDay(date: string | null, dateLocale: string): string | null {
  if (!date) return null
  const parsed = new Date(`${date}T00:00:00`)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toLocaleDateString(dateLocale, { day: "numeric", month: "short", year: "numeric" })
}

/** One effort value painted with the shared scale; `null` when it was not reported. */
function EffortChip({ kind, value, prefix = false }: {
  kind: "rpe" | "rir"
  value: number | null
  /** Print "RPE"/"RIR" before the number (the popup) or just the number (the rows). */
  prefix?: boolean
}) {
  const { t } = useT()
  if (value == null) return null
  const tone = effortColor(kind, value) ?? "#888888"
  const label = kind === "rpe" ? t.workouts.rpeLabel : t.workouts.rirLabel
  return (
    <span
      className="rounded px-1.5 py-0.5 text-[9px] font-bold tabular-nums"
      style={{ backgroundColor: `${tone}1f`, color: tone }}
    >
      {prefix ? `${label} ` : ""}
      {formatEffort(kind, value)}
    </span>
  )
}

/**
 * The whole previous session of one exercise behind a tap: the day it belongs to
 * plus one line per set (load and the RPE/RIR that set was reported with).
 *
 * Its own component because two very different surfaces need the very same
 * popup: the prescription editor has no per-set rows, so it paints the session as
 * a block under the exercise name (`PreviousSessionChips`), while the read-only
 * set table prints the load of each set in its "Anterior" column and makes every
 * one of those cells the trigger — tapping `62.5×12` opens the session that value
 * came from. The caller owns the trigger layout through `triggerClassName`,
 * because a table cell and a block have nothing in common but the popup.
 *
 * Renders the children untouched (no button, no popup) while there is no history:
 * a clickable "—" would steal the tap from the row and open an empty sheet.
 */
export function PreviousSessionDetail({ exerciseName, date, sets, weightUnit, triggerClassName, title, children }: {
  exerciseName: string
  /** Day the previous session belongs to, as the hook resolved it. */
  date: string | null
  sets: PreviousSessionSet[]
  /** Load type of the prescription, the fallback for old logs with no unit. */
  weightUnit?: string | null
  /** Layout of the trigger; it is a `button`, so the caller styles it. */
  triggerClassName?: string
  /** Tooltip of the trigger, defaulting to the "tap for the whole session" hint. */
  title?: string
  /** Trigger content: the block rows, or one table cell. */
  children: ReactNode
}) {
  const { t } = useT()
  const { language } = useLanguage()
  if (sets.length === 0) return <>{children}</>

  const sessionDay = formatSessionDay(date, language === "es" ? "es-ES" : "en-US")
  const withRpe = sets.filter(set => set.rpe != null)
  const withRir = sets.filter(set => set.rir != null)
  const loadOf = (set: PreviousSessionSet) =>
    formatLoad(set.weight, set.weightUnit ?? weightUnit, t.workouts.loadPlates)

  return (
    <Popover>
      <PopoverTrigger asChild>
        {/* `data-no-long-press` (already honoured by the reorder engine) keeps a
            slow tap from arming the editor row's hold-to-drag and swallowing the
            popup. */}
        <button
          type="button"
          data-no-long-press
          title={title ?? t.workouts.previousSessionTap}
          aria-label={`${t.workouts.previousSessionTitle}: ${exerciseName}`}
          className={triggerClassName}
        >
          {children}
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        sideOffset={6}
        // The routine builders host this block inside a Radix sheet stacked at
        // z-200, where the default popover z-50 paints underneath;
        // pointer-events-auto keeps it clickable while the parent modal
        // disables body pointers.
        className="z-[300] pointer-events-auto w-64 p-3"
      >
        <p className="text-[9px] font-bold uppercase tracking-wider text-[#888888]">
          {t.workouts.previousSessionTitle}
        </p>
        <p className="mt-0.5 text-xs font-bold text-white">{exerciseName}</p>
        {sessionDay && (
          <p className="mt-0.5 text-[10px] text-[#666666]">
            {t.workouts.previousSessionOn.replace("{date}", sessionDay)}
          </p>
        )}

        <div className="mt-2 space-y-1">
          {sets.map(set => (
            <div key={set.setNumber} className="flex items-center gap-2 rounded-md bg-white/[0.03] px-2 py-1">
              <span className="w-4 shrink-0 text-[10px] font-bold text-[#555555]">{set.setNumber}</span>
              <span
                className="min-w-0 flex-1 truncate text-[10px] font-bold tabular-nums text-[#00ffff]"
                title={loadOf(set)}
              >
                {loadOf(set)}×{formatSetReps(set)}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {set.rpe == null && set.rir == null ? (
                  <span className="text-[10px] text-[#444444]">—</span>
                ) : (
                  <>
                    <EffortChip kind="rpe" value={set.rpe} prefix />
                    <EffortChip kind="rir" value={set.rir} prefix />
                  </>
                )}
              </span>
            </div>
          ))}
        </div>

        <p className="mt-2 text-[9px] leading-snug text-[#555555]">
          {withRpe.length === 0 && withRir.length === 0
            ? t.workouts.previousSessionNoEffort
            : t.workouts.rirHint}
        </p>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The block itself, for a screen with no per-set rows: one chip per load
 * (`62.5×12`, or `62.5×10/8` for a set trained per side) and, under it, the effort
 * each of those sets was reported with, painted with the shared scale. Untracked
 * values are skipped, so a session logged without effort looks exactly like it did
 * before the effort rows existed.
 */
function SessionBlockRows({ sets }: { sets: PreviousSessionSet[] }) {
  const { t } = useT()
  const withRpe = sets.filter(set => set.rpe != null)
  const withRir = sets.filter(set => set.rir != null)
  const setLabel = (set: PreviousSessionSet) => `${t.workouts.setColumn} ${set.setNumber}`

  return (
    <>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-wider text-[#555555]">
          {t.workouts.lastColumn}
        </span>
        {sets.map(set => (
          <span
            key={set.setNumber}
            title={setLabel(set)}
            className="rounded px-1.5 py-0.5 text-[9px] font-bold tabular-nums"
            style={LOAD_CHIP_STYLE}
          >
            {formatDecimal(set.weight)}×{formatSetReps(set)}
          </span>
        ))}
        <Info className="h-2.5 w-2.5 shrink-0 text-[#444444]" aria-hidden />
      </span>

      {withRpe.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-wider text-[#555555]">
            {t.workouts.rpeLabel}
          </span>
          {withRpe.map(set => (
            <span key={set.setNumber} title={`${setLabel(set)} · RPE ${formatEffort("rpe", set.rpe)}`}>
              <EffortChip kind="rpe" value={set.rpe} />
            </span>
          ))}
        </span>
      )}

      {withRir.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-wider text-[#555555]">
            {t.workouts.rirLabel}
          </span>
          {withRir.map(set => (
            <span key={set.setNumber} title={`${setLabel(set)} · RIR ${formatEffort("rir", set.rir)}`}>
              <EffortChip kind="rir" value={set.rir} />
            </span>
          ))}
        </span>
      )}
    </>
  )
}

/**
 * The trainee's previous session of one exercise, as the block the prescription
 * editor paints under an exercise name — the editor has no rows per set, so this
 * is the only place a coach can see there how hard last session was.
 *
 * Its own component because hooks cannot be called inside the `draft.map` that
 * renders the rows, and because each row needs its own exercise. It renders
 * nothing until there is history, so a brand-new exercise does not flash an
 * empty "Anterior" label. The set tables do not mount this: they have one row per
 * set and print the same information inside their "Anterior" cell instead.
 */
export function PreviousSessionChips({ exerciseName, workoutDate, subjectId, weightUnit }: {
  exerciseName: string
  /** Day of the routine being edited; history is the session before it. */
  workoutDate?: string
  /** Whose logs to read (the assigned trainee), defaulting to the signed-in user. */
  subjectId?: number
  /** Load type of the prescription, the fallback for old logs with no unit. */
  weightUnit?: string | null
}) {
  const { date, sets } = usePreviousSessionLogs(exerciseName, workoutDate, subjectId)
  if (sets.length === 0) return null
  return (
    <PreviousSessionDetail
      exerciseName={exerciseName}
      date={date}
      sets={sets}
      weightUnit={weightUnit}
      triggerClassName="mt-2 flex w-full flex-col gap-1 rounded-lg px-1 py-1 text-left transition-colors hover:bg-white/[0.04]"
    >
      <SessionBlockRows sets={sets} />
    </PreviousSessionDetail>
  )
}
