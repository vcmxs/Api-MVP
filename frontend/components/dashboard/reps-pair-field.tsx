"use client"

import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { NumberField } from "@/components/ui/number-field"

/**
 * Which side of the body a value belongs to.
 *
 * `left` is `reps_left` / `repsLeft` everywhere in the app, so the builders can
 * hand the same literal to `onChange` and merge it into their draft row.
 */
export type RepsSide = "left" | "right"

/**
 * Two rep inputs for a unilateral exercise (`10 izq / 12 der`).
 *
 * Every builder and the session table needed the same cell, and each side is an
 * independent prescription — the trainee's weak side usually gets fewer reps —
 * so the pair lives in one component instead of four copies of two inputs.
 *
 * `compact` drops the labels to the one/two-letter form; it is what the session
 * row used to take. That cell is a single grid track about 50px wide, so a
 * stacked label per field made every unilateral set row taller than a bilateral
 * one (and pushed its ✓ button out of line). The session table now names the
 * sides once, in the "Reps" column header, and passes `labelPlacement="none"`.
 *
 * `labelPlacement="inside"` is what the builders use. There, the three tracks
 * (series / reps / load) share one `h-5` header line, so a second line of side
 * labels made a unilateral row taller than a bilateral one and pushed its two
 * inputs out of line with Series and Kg. Painting a one-letter marker inside
 * each field keeps the pair on a single line: the row height no longer depends
 * on whether the exercise is unilateral.
 */
export function RepsPairField({
  left,
  right,
  onChange,
  inputClassName,
  labelClassName,
  className,
  disabled,
  compact = false,
  labelPlacement = "above",
}: {
  /** Prescribed/logged reps of the left side. */
  left: number
  /** Prescribed/logged reps of the right side. */
  right: number
  onChange: (side: RepsSide, value: number) => void
  inputClassName?: string
  labelClassName?: string
  className?: string
  disabled?: boolean
  /** One-letter labels, for the narrow session cell and the compact builder rows. */
  compact?: boolean
  /**
   * `above` stacks a label over each field. `inside` paints the side marker
   * inside the field, which is the only mode that keeps the pair exactly one
   * line tall. `none` drops the per-field label entirely: the session table
   * names the two sides once in the "Reps" column header instead, so each set
   * row stays as short as a bilateral one.
   */
  labelPlacement?: "above" | "inside" | "none"
}) {
  const { t } = useT()
  const inside = labelPlacement === "inside"

  const sides = [
    { side: "left" as const, label: t.workouts.repsLeft, value: left },
    { side: "right" as const, label: t.workouts.repsRight, value: right },
  ]

  return (
    <div className={cn("grid min-w-0 grid-cols-2 gap-1", className)}>
      {sides.map(({ side, label, value }) => (
        <div key={side} className="relative min-w-0">
          {inside && <RepsSideMarker side={side} />}
          {labelPlacement === "above" && (
            <label className={cn(
              "block truncate text-center font-bold uppercase leading-none tracking-normal text-[#777777]",
              compact ? "mb-0.5 text-[8px]" : "mb-1 text-[10px]",
              labelClassName,
            )}>
              {label}
            </label>
          )}
          <NumberField
            value={value}
            onChange={(next) => onChange(side, next)}
            decimal={false}
            min={0}
            max={999}
            disabled={disabled}
            aria-label={`${label}: ${t.workouts.repsColumn}`}
            className={cn(
              "text-center",
              compact && "px-1 py-1.5 text-[11px]",
              inputClassName,
              // Last, so it wins over any `px-*` a builder passes: the marker
              // sits in that gutter. Height is untouched, which is the point.
              inside && "pl-3",
            )}
          />
        </div>
      ))}
    </div>
  )
}

/**
 * One-letter side marker (`I` / `D` in Spanish, `L` / `R` in English) painted
 * over the left gutter of a reps input.
 *
 * It is absolutely positioned on purpose: it must not add a line, so a row that
 * swaps the single Reps field for the pair keeps the height it had. The first
 * letter of `workouts.repsLeft` / `repsRight` is enough identity next to the
 * Unilateral pill, and the full words stay on `aria-label`.
 */
export function RepsSideMarker({ side, className }: { side: RepsSide; className?: string }) {
  const { t } = useT()
  const label = side === "left" ? t.workouts.repsLeft : t.workouts.repsRight

  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute left-1 top-1/2 z-10 -translate-y-1/2 text-[8px] font-bold uppercase leading-none text-[#666666]",
        className,
      )}
    >
      {label.slice(0, 1)}
    </span>
  )
}

/**
 * The *Unilateral* switch as its own line of a builder row.
 *
 * Every editing and assignment surface needs the same control in the same
 * place — between the Sets/Reps/Load grid and the effort block — so it lives
 * here instead of five copies of a bordered strip. Painting it inside the
 * exercise-name button (where it used to sit) also nested a `<button>` inside
 * another one, so a tap could fall through to the picker instead of switching
 * the mode; this line is outside that button.
 *
 * The pill is always rendered, not only on a movement the heuristic detected:
 * the catalogue flag is a default (the picker turns it on for a unilateral
 * name), never a restriction, and a coach who turned it off must keep the way
 * back on. The hint follows the same wording as the effort block's, so both
 * rows read as the same kind of control.
 */
export function UnilateralField({
  active,
  onToggle,
  className,
  disabled,
}: {
  active: boolean
  onToggle: () => void
  className?: string
  disabled?: boolean
}) {
  const { t } = useT()

  return (
    <div className={cn(
      "mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-white/[0.06] bg-black/20 p-2",
      className,
    )}>
      <UnilateralToggle active={active} onToggle={onToggle} disabled={disabled} />
      <span className="min-w-0 text-[9px] leading-tight text-[#555555]">{t.workouts.unilateralHint}</span>
    </div>
  )
}

/**
 * Small "Unilateral" pill that flips the per-side mode of one exercise.
 *
 * The catalogue flag is only a default: a row can be a unilateral movement the
 * heuristic did not recognise (or a bilateral one it wrongly flagged), and the
 * coach is the one who knows. Turning it on seeds both sides with the reps the
 * row already had, so the pair never starts empty.
 */
export function UnilateralToggle({
  active,
  onToggle,
  className,
  disabled,
}: {
  active: boolean
  onToggle: () => void
  className?: string
  disabled?: boolean
}) {
  const { t } = useT()
  const tone = "#00ffff"

  return (
    <button
      type="button"
      aria-pressed={active}
      title={t.workouts.unilateralHint}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide transition-colors disabled:opacity-50",
        !active && "border-white/[0.12] text-[#666666] hover:border-white/[0.2] hover:text-[#888888]",
        className,
      )}
      style={active ? { backgroundColor: `${tone}1f`, borderColor: `${tone}66`, color: tone } : undefined}
    >
      {t.workouts.unilateral}
    </button>
  )
}
