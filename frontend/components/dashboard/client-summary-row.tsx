"use client"

/**
 * One row of the client list on the Summary screen.
 *
 * Collapsed by default: the progression request only goes out the first time the
 * coach opens the row (`useProgressionSummary` takes an `enabled` flag), and the
 * result is cached for the tab, so re-opening it or coming back to a period
 * already visited is instant. The routine counters come from the plans the
 * screen already loaded, so the header never waits for the sets.
 */

import { useMemo, useState } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/lib/i18n"
import {
  comparisonDayParams,
  type ChartPeriod,
} from "@/lib/progression-analytics"
import { useProgressionSummary } from "@/lib/use-progression-summary"
import { ExerciseProgressionList } from "./exercise-progression-list"

export interface ClientSummaryRowProps {
  trainee: { id: number; name: string }
  /** Routines of the selected period that are marked completed. */
  completed: number
  /** Routines scheduled inside the selected period. */
  total: number
  period: ChartPeriod
  dateLocale: string
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase()
}

export function ClientSummaryRow({
  trainee,
  completed,
  total,
  period,
  dateLocale,
}: ClientSummaryRowProps) {
  const { t } = useT()
  const cs = t.summary.clients

  const [expanded, setExpanded] = useState(false)
  const { from, to } = useMemo(() => comparisonDayParams(period), [period])
  const { rows, loading, error, retry } = useProgressionSummary(
    trainee.id,
    from,
    to,
    expanded,
  )

  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#161b22]">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        title={expanded ? cs.collapse : cs.expand}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.02]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#00ffff] to-[#00ff88]">
          <span className="text-xs font-bold text-black">{initialsOf(trainee.name)}</span>
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white">{trainee.name}</span>
          <span className="block truncate text-[11px] text-[#777777]">
            {total > 0
              ? cs.routinesHint
                  .replace("{completed}", String(completed))
                  .replace("{total}", String(total))
              : cs.unassigned}
          </span>
        </span>

        {total > 0 && (
          <span
            className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
            style={{
              backgroundColor:
                completed > 0 ? "rgba(0,255,136,0.15)" : "rgba(136,136,136,0.12)",
              color: completed > 0 ? "#00ff88" : "#888888",
            }}
          >
            {cs.routinesValue
              .replace("{completed}", String(completed))
              .replace("{total}", String(total))}
          </span>
        )}

        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-[#555555] transition-transform",
            expanded && "rotate-180 text-[#00ffff]",
          )}
        />
      </button>

      {expanded && (
        <div className="border-t border-white/[0.06] p-3">
          <ExerciseProgressionList
            rows={rows}
            period={period}
            dateLocale={dateLocale}
            loading={loading}
            error={error}
            onRetry={retry}
            targetUserId={trainee.id}
          />
        </div>
      )}
    </div>
  )
}
