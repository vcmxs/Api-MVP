"use client"

/**
 * The coach's own row on the Summary screen.
 *
 * Same dropdown as `ClientSummaryRow`, with one difference: the screen already
 * holds the coach's window (the header shows the period totals while the row is
 * closed), so this row receives the data instead of fetching it. Collapsed by
 * default; opening it reveals the coach's reps / volume / sessions / sets tiles
 * and, under them, the per-exercise progression list — the same block a client
 * row paints when expanded.
 */

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/lib/i18n"
import { formatDecimal } from "@/lib/format"
import type {
  ChartPeriod,
  PeriodSummary,
  ProgressionSetRow,
} from "@/lib/progression-analytics"
import { ExerciseProgressionList } from "./exercise-progression-list"
import { StatCard } from "./summary-stat-card"

export interface CoachSummaryRowProps {
  /** Viewer's display name; falls back to “You” until `getUserInfo` is read. */
  name: string
  /** Aggregated sets of the selected period; `null` while they load. */
  summary: PeriodSummary | null
  /** Unit the summary's weights are expressed in (`kg` / `lb`). */
  massUnit: string
  /** Raw rows of the current + previous period; `null` until they land. */
  rows: ProgressionSetRow[] | null
  period: ChartPeriod
  dateLocale: string
  loading: boolean
  error: boolean
  onRetry: () => void
  /** Coach id, so an exercise thumbnail opens the coach's own record. */
  targetUserId?: number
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

export function CoachSummaryRow({
  name,
  summary,
  massUnit,
  rows,
  period,
  dateLocale,
  loading,
  error,
  onRetry,
  targetUserId,
}: CoachSummaryRowProps) {
  const { t } = useT()
  const cs = t.summary.coach

  const [expanded, setExpanded] = useState(false)

  // Without a stored name the row already reads "You", so the pill would repeat.
  const named = name.trim().length > 0
  const displayName = named ? name.trim() : cs.you
  const hint =
    error && !summary
      ? t.summary.exercise.loadError
      : loading || !summary
        ? t.common.loading
        : cs.hint
            .replace("{sessions}", String(summary.sessionCount))
            .replace("{sets}", String(summary.setCount))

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
          <span className="text-xs font-bold text-black">{initialsOf(displayName)}</span>
        </span>

        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-semibold text-white">{displayName}</span>
            {named && (
              <span className="shrink-0 rounded-full bg-[#00ffff]/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[#00ffff]">
                {cs.you}
              </span>
            )}
          </span>
          <span className="block truncate text-[11px] text-[#777777]">{hint}</span>
        </span>

        {summary && summary.totalReps !== null && (
          <span
            className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
            style={{
              backgroundColor:
                summary.totalReps > 0 ? "rgba(0,255,136,0.15)" : "rgba(136,136,136,0.12)",
              color: summary.totalReps > 0 ? "#00ff88" : "#888888",
            }}
          >
            {cs.repsValue.replace("{reps}", formatDecimal(summary.totalReps, 0))}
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
          <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label={cs.reps}
              value={summary ? formatDecimal(summary.totalReps ?? 0, 0) : "—"}
              accent="#ff7a45"
              loading={loading}
            />
            <StatCard
              label={cs.volume}
              value={summary ? `${formatDecimal(summary.totalVolume, 0)} ${massUnit}` : "—"}
              accent="#a78bfa"
              loading={loading}
            />
            <StatCard
              label={cs.sessions}
              value={summary ? String(summary.sessionCount) : "0"}
              accent="#00ff88"
              loading={loading}
            />
            <StatCard
              label={cs.sets}
              value={summary ? String(summary.setCount) : "0"}
              accent="#00ffff"
              loading={loading}
            />
          </div>

          <ExerciseProgressionList
            rows={rows}
            period={period}
            dateLocale={dateLocale}
            loading={loading}
            error={error}
            onRetry={onRetry}
            targetUserId={targetUserId}
          />
        </div>
      )}
    </div>
  )
}
