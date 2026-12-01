"use client"

import { NumberField } from "@/components/ui/number-field"
import { useT } from "@/lib/i18n"
import {
  DEFAULT_RIR, DEFAULT_RPE, EFFORT_MAX, EFFORT_MIN, rirColor, rpeColor,
} from "@/lib/intensity"
import { cn } from "@/lib/utils"

/**
 * The RPE/RIR patch an effort control sends back.
 *
 * Every builder keeps the prescription in its own draft shape, so instead of
 * duplicating this markup three times the fields hand back a partial row and the
 * host merges it (`{ ...row, ...patch }`).
 */
export interface EffortPatch {
  trackRpe?: boolean
  trackRir?: boolean
  rpe?: number | null
  rir?: number | null
}

/**
 * Target-effort controls of one prescribed exercise.
 *
 * RPE/RIR are opt-in per exercise — the API only asks the trainee for them when
 * `track_rpe` / `track_rir` are set — so the first thing here is the pair of
 * toggle pills, followed by the 0–10 fields once the coach turns one on. The
 * value is painted with its effort colour (see `lib/intensity`), which is the
 * same scale the session table and the trainee detail use for logged sets.
 *
 * `trackRpe` / `trackRir` arrive as `0 | 1` from the API and as booleans from a
 * fresh draft row, hence the `Number()` normalisation.
 */
export function EffortFields({ rpe, rir, trackRpe, trackRir, onChange, className, inputClassName }: {
  /** Target RPE of the exercise, `null` when the plan has none. */
  rpe?: number | null
  /** Target RIR of the exercise, `null` when the plan has none. */
  rir?: number | null
  /** `exercises.track_rpe`: `1`/`true` when the trainee must report RPE. */
  trackRpe?: boolean | number
  /** `exercises.track_rir`: `1`/`true` when the trainee must report RIR. */
  trackRir?: boolean | number
  onChange: (patch: EffortPatch) => void
  className?: string
  inputClassName?: string
}) {
  const { t } = useT()
  const showRpe = !!Number(trackRpe ?? 0)
  const showRir = !!Number(trackRir ?? 0)
  const rpeTone = rpeColor(rpe) ?? "#ffd700"
  const rirTone = rirColor(rir) ?? "#ffd700"

  const pillClass = (active: boolean) => cn(
    "rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide transition-colors",
    active ? "" : "border-white/[0.12] text-[#666666] hover:border-white/[0.2] hover:text-[#888888]",
  )

  return (
    <div className={cn("mt-2 rounded-xl border border-white/[0.06] bg-black/20 p-2", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-wider text-[#555555]">
          {t.workouts.effortTitle}
        </span>
        <button
          type="button"
          aria-pressed={showRpe}
          title={t.workouts.rpeHint}
          onClick={() => onChange(showRpe ? { trackRpe: false } : { trackRpe: true, rpe: rpe ?? DEFAULT_RPE })}
          className={pillClass(showRpe)}
          style={showRpe ? { backgroundColor: `${rpeTone}1f`, borderColor: `${rpeTone}66`, color: rpeTone } : undefined}
        >
          {t.workouts.rpeLabel}
        </button>
        <button
          type="button"
          aria-pressed={showRir}
          title={t.workouts.rirHint}
          onClick={() => onChange(showRir ? { trackRir: false } : { trackRir: true, rir: rir ?? DEFAULT_RIR })}
          className={pillClass(showRir)}
          style={showRir ? { backgroundColor: `${rirTone}1f`, borderColor: `${rirTone}66`, color: rirTone } : undefined}
        >
          {t.workouts.rirLabel}
        </button>
      </div>

      {showRpe || showRir ? (
        <div className={cn("mt-2 grid gap-2", showRpe && showRir ? "grid-cols-2" : "grid-cols-1")}>
          {showRpe && (
            <div>
              <div className="mb-0.5 flex h-4 items-center justify-between gap-2">
                <span className="text-[9px] text-[#555555]">{t.workouts.rpeLabel}</span>
                <span className="text-[10px] font-bold tabular-nums" style={{ color: rpeTone }}>{rpe ?? "—"}</span>
              </div>
              <NumberField
                value={rpe ?? DEFAULT_RPE}
                decimal={false}
                min={EFFORT_MIN}
                max={EFFORT_MAX}
                aria-label={t.workouts.rpeLabel}
                onChange={(value) => onChange({ rpe: value })}
                className={cn("px-1.5 py-1 text-center text-sm font-bold", inputClassName)}
                style={{ color: rpeTone, borderColor: `${rpeTone}55` }}
              />
              <p className="mt-0.5 text-[9px] leading-tight text-[#555555]">{t.workouts.rpeHint}</p>
            </div>
          )}
          {showRir && (
            <div>
              <div className="mb-0.5 flex h-4 items-center justify-between gap-2">
                <span className="text-[9px] text-[#555555]">{t.workouts.rirLabel}</span>
                <span className="text-[10px] font-bold tabular-nums" style={{ color: rirTone }}>{rir ?? "—"}</span>
              </div>
              <NumberField
                value={rir ?? DEFAULT_RIR}
                decimal={false}
                min={EFFORT_MIN}
                max={EFFORT_MAX}
                aria-label={t.workouts.rirLabel}
                onChange={(value) => onChange({ rir: value })}
                className={cn("px-1.5 py-1 text-center text-sm font-bold", inputClassName)}
                style={{ color: rirTone, borderColor: `${rirTone}55` }}
              />
              <p className="mt-0.5 text-[9px] leading-tight text-[#555555]">{t.workouts.rirHint}</p>
            </div>
          )}
        </div>
      ) : (
        <p className="mt-1 text-[9px] leading-tight text-[#555555]">{t.workouts.effortHint}</p>
      )}
    </div>
  )
}
