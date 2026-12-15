"use client"

import { useState } from "react"
import { Check, Flame, MoreVertical, X } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { formatLoad } from "@/lib/format"
import { useT } from "@/lib/i18n"
import { hasRampUp, type RampUp } from "@/lib/ramp-up"

/**
 * On-demand entry point of the ramp-up suggestion: the `⋮` button beside the
 * `3/4` done badge of an exercise card.
 *
 * It only renders when the API sent a suggestion (`rampUp` is additive, so an
 * older server leaves no trace in the header). The menu holds one item — the
 * suggestion is never shown by default — and picking it closes the popover and
 * toggles the in-card panel, which is where the sets are actually read.
 */
export function RampUpMenu({ rampUp, open, onToggle, exerciseName }: {
  rampUp: RampUp | null | undefined
  /** Whether the suggestion panel is currently visible. */
  open: boolean
  onToggle: () => void
  /** Used for the accessible name of the trigger button. */
  exerciseName: string
}) {
  const { t } = useT()
  const [menuOpen, setMenuOpen] = useState(false)

  if (!hasRampUp(rampUp)) return null

  const count = rampUp.sets.length
  const handleToggle = () => {
    setMenuOpen(false)
    onToggle()
  }

  return (
    <Popover open={menuOpen} onOpenChange={setMenuOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${t.workouts.rampUpMenu}: ${exerciseName}`}
          title={t.workouts.rampUpMenu}
          className={cn(
            "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[#888888] transition-colors hover:border-white/20 hover:text-white",
            open ? "border-white/25 bg-white/[0.06] text-white" : "border-white/[0.08]",
          )}
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="z-[300] pointer-events-auto w-56 p-1"
      >
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={open}
          onClick={handleToggle}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-white transition-colors hover:bg-white/[0.06]"
        >
          <Flame className="h-3.5 w-3.5 shrink-0 text-[#ffd700]" />
          <span className="min-w-0 flex-1 break-words">{t.workouts.rampUpTitle}</span>
          <span className="shrink-0 rounded-full bg-white/[0.08] px-1.5 text-[10px] font-bold tabular-nums text-white/70">
            {count}
          </span>
          {open && <Check className="h-3.5 w-3.5 shrink-0 text-[#00ff88]" />}
        </button>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The suggestion itself: a slim strip between the card header and the column
 * headers with one chip per ramp set (`50% 30kg × 8`).
 *
 * Deliberately outside the set rows: a ramp-up is a warm-up suggestion, not a
 * prescribed set, so it never adds to `rowCount`, the progress bar or the
 * `3/4` badge, and it cannot be logged. The `×` closes it; the `⋮` menu brings
 * it back.
 */
export function RampUpPanel({ rampUp, onClose }: {
  rampUp: RampUp
  onClose: () => void
}) {
  const { t } = useT()
  const platesLabel = t.workouts.loadPlates

  return (
    <div className="border-b border-white/[0.06] bg-white/[0.015] px-3 py-2 sm:px-4">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-[9px] font-bold uppercase tracking-wider text-[#888888] sm:text-[10px]">
          {t.workouts.rampUpTitle}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label={t.workouts.rampUpHide}
          title={t.workouts.rampUpHide}
          className="-mr-1 -mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#888888] transition-colors hover:text-white"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {rampUp.sets.map((set, index) => (
          <span
            key={`${set.percent}-${index}`}
            className="inline-flex items-baseline gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[11px] tabular-nums text-white"
          >
            <span className="text-[10px] font-bold text-[#888888]">{set.percent}%</span>
            <span className="font-bold">
              {formatLoad(set.weight, rampUp.weightUnit, platesLabel)}
            </span>
            <span className="text-[#888888]">
              × {set.reps}
              {rampUp.unilateral && ` ${t.workouts.rampUpPerSide}`}
            </span>
          </span>
        ))}
      </div>

      <p className="mt-1.5 text-[10px] text-[#555555]">
        {rampUp.source === "history" && `${t.workouts.rampUpFromHistory} · `}
        {t.workouts.rampUpHint}
      </p>
    </div>
  )
}
