"use client"

import { ArrowLeft } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * The single back arrow of the dashboard: icon-only, top-left corner.
 *
 * Panels used to close with an "X" in the top-right (sometimes two of them),
 * while the workout flow already navigated with an `ArrowLeft`. This is that
 * same arrow, lifted out of the Programs panel so every routine sheet — the
 * session detail, the builders, the pickers and the exercise reference dialog —
 * draws exactly the same control instead of a redundant close button.
 *
 * The arrow never shows a name or a title; `label` is only for screen readers.
 */
const SIZES = {
  /** Narrow side panel (the 18rem workout picker). */
  sm: { button: "h-7 w-7 rounded-lg", icon: "h-3.5 w-3.5" },
  /** Sheet/dialog header icon slot (9×9 box of the builders). */
  md: { button: "h-9 w-9 rounded-xl", icon: "h-4 w-4" },
  /** Full-height sheet header (the session detail sheet). */
  lg: { button: "h-10 w-10 rounded-xl", icon: "h-5 w-5" },
} as const

export function BackButton({ onClick, size = "md", label, className }: {
  onClick: () => void
  size?: keyof typeof SIZES
  /** Screen-reader only: the arrow carries no visible text. */
  label?: string
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "flex shrink-0 items-center justify-center border border-white/[0.08] bg-[#161b22] text-[#888888] transition-colors hover:text-white",
        SIZES[size].button,
        className,
      )}
    >
      <ArrowLeft className={SIZES[size].icon} />
    </button>
  )
}
