"use client"

/**
 * Stat tile of the Summary screen.
 *
 * Shared by the coach's expanded panel (`CoachSummaryRow`) and by the client
 * counters, so every number on the screen paints the same way: label on top,
 * big figure, optional hint underneath, and a coloured left edge per metric.
 */

import { Loader2 } from "lucide-react"

export interface StatCardProps {
  label: string
  value: string
  hint?: string
  accent?: string
  loading?: boolean
}

export function StatCard({
  label,
  value,
  hint,
  accent = "#00ffff",
  loading,
}: StatCardProps) {
  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#161b22] p-4"
      style={{ borderLeftWidth: "3px", borderLeftColor: accent }}
    >
      <p className="text-[10px] font-bold uppercase tracking-wider text-[#666666]">{label}</p>
      <p className="mt-2 text-2xl font-light tabular-nums text-white">
        {loading ? <Loader2 className="h-5 w-5 animate-spin text-[#555555]" /> : value}
      </p>
      {hint && !loading && <p className="mt-1 text-[11px] text-[#777777]">{hint}</p>}
    </div>
  )
}
