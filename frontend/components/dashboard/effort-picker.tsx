"use client"

import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useT } from "@/lib/i18n"
import {
  EFFORT_MAX, EFFORT_MIN, RIR_FAILURE, effortColor, formatEffort, isRirFailure,
} from "@/lib/intensity"
import { cn } from "@/lib/utils"

/** 0…10, every value the INTEGER column holds besides the failure sentinel. */
const EFFORT_VALUES = Array.from(
  { length: EFFORT_MAX - EFFORT_MIN + 1 },
  (_, index) => EFFORT_MIN + index,
)

/**
 * Tap-to-pick RPE/RIR control.
 *
 * A number input is the wrong control for effort: on a phone the keyboard covers
 * half the set table, and a typed "8" says nothing about where it sits on the
 * scale. This opens a small grid painted with the shared effort colours
 * (`lib/intensity`), so one tap picks a value.
 *
 * RIR also offers "Fallo"/"Failure", stored as `RIR_FAILURE` (`-1`): a set taken
 * past the last good rep, which is *not* the same as RIR 0 ("nothing left").
 * RPE has no failure slot — maximum effort is already RPE 10.
 */
export function EffortPicker({ kind, value, onChange, allowFailure = false, ariaLabel, className }: {
  /** Which column this edits; only RIR has a failure target. */
  kind: "rpe" | "rir"
  /** Current value: 0–10, `RIR_FAILURE` (-1) or `null`. */
  value?: number | null
  /** Selected value; `RIR_FAILURE` (-1) when failure is picked. */
  onChange: (value: number) => void
  /** Show the failure target (RIR only). */
  allowFailure?: boolean
  /** Accessible name of the trigger button. */
  ariaLabel?: string
  className?: string
}) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const showFailure = kind === "rir" && allowFailure
  const tone = effortColor(kind, value) ?? "#888888"
  const failureTone = effortColor("rir", RIR_FAILURE) ?? "#ff4444"

  const pick = (next: number) => {
    onChange(next)
    setOpen(false)
  }

  const cell = (candidate: number) => {
    const active = value != null && Number(value) === candidate
    const cellTone = effortColor(kind, candidate) ?? "#888888"
    return (
      <button
        key={candidate}
        type="button"
        onClick={() => pick(candidate)}
        aria-pressed={active}
        className={cn(
          "flex h-9 items-center justify-center rounded-lg border text-sm font-bold tabular-nums transition-colors",
          active ? "ring-2 ring-white/70" : "border-white/[0.08] hover:bg-white/[0.06]",
        )}
        style={{
          color: cellTone,
          borderColor: active ? cellTone : undefined,
          backgroundColor: active ? `${cellTone}22` : undefined,
        }}
      >
        {candidate}
      </button>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel ?? kind.toUpperCase()}
          className={cn(
            "flex min-w-0 items-center justify-center rounded-md border px-1 py-1.5 text-sm font-bold tabular-nums transition-colors hover:bg-white/[0.06]",
            className,
          )}
          style={{ color: tone, borderColor: `${tone}55` }}
        >
          {formatEffort(kind, value)}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="center"
        sideOffset={6}
        // The routine builders host this picker inside a Radix sheet/dialog
        // stacked at z-200/210 (WorkoutBuilderSheet, assign-workout-modal,
        // PlanDayEditorSheet). The default popover z-50 paints underneath
        // them, so the menu opens but stays hidden; lift it above. `cn` uses
        // tailwind-merge, so this replaces the base z-50. pointer-events-auto
        // keeps it clickable while the parent modal disables body pointers.
        className="z-[300] pointer-events-auto w-auto min-w-[180px] p-2"
      >
        {showFailure && (
          <button
            type="button"
            onClick={() => pick(RIR_FAILURE)}
            aria-pressed={isRirFailure(value)}
            className={cn(
              "mb-1 flex h-8 w-full items-center justify-center rounded-lg border text-xs font-bold uppercase tracking-wide transition-colors",
              isRirFailure(value) ? "ring-2 ring-white/70" : "border-white/[0.08] hover:bg-white/[0.06]",
            )}
            style={{
              color: failureTone,
              borderColor: isRirFailure(value) ? failureTone : undefined,
              backgroundColor: isRirFailure(value) ? `${failureTone}22` : undefined,
            }}
          >
            {t.workouts.failure}
          </button>
        )}
        <div className="grid grid-cols-4 gap-1">
          {EFFORT_VALUES.map((candidate) => cell(candidate))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
