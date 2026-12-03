"use client"

import { useMemo, useState } from "react"
import { Dumbbell } from "lucide-react"
import { cn } from "@/lib/utils"
import { useLanguage, useT } from "@/lib/i18n"
import { ProgressionAnalysis } from "@/components/dashboard/progression-analysis"
import type { ProgressionSetRow } from "@/lib/progression-analytics"

/**
 * Standalone preview of the redesigned progression section.
 *
 * It renders the exact `ProgressionAnalysis` component used by the dashboard,
 * but fed with deterministic sample rows so the four weekly states can be
 * reviewed without a database or a logged session.
 */

type Scenario = "improving" | "maintaining" | "stagnant" | "fatigued"

/** Friday of the last sample week: the weekly card compares that week. */
const DEMO_TODAY = new Date(2026, 10, 27, 12, 0, 0)

/** First Monday of the sample history (September 2026). */
const HISTORY_START = new Date(2026, 8, 7)

/** One entry per historical week: a steady ramp so the chart has context. */
const HISTORY_WEIGHTS = [82.5, 84, 85.5, 87, 88, 89, 90, 91.5, 92.5]

/** Last three weeks (oldest → current), tuned per weekly state. */
const SCENARIO_WEEKS: Record<Scenario, Array<{ weight: number; rpe: number }>> = {
  improving: [
    { weight: 95, rpe: 8 },
    { weight: 97.5, rpe: 8 },
    { weight: 100, rpe: 8 },
  ],
  maintaining: [
    { weight: 97.5, rpe: 8 },
    { weight: 100, rpe: 8 },
    { weight: 97.5, rpe: 8 },
  ],
  stagnant: [
    { weight: 100, rpe: 8 },
    { weight: 100, rpe: 8 },
    { weight: 100, rpe: 8 },
  ],
  fatigued: [
    { weight: 100, rpe: 8 },
    { weight: 100, rpe: 8 },
    { weight: 100, rpe: 9 },
  ],
}

/** Three sets per session: two straight sets plus a lighter back-off set. */
const SET_TEMPLATE = [
  { ratio: 1, reps: 8 },
  { ratio: 1, reps: 8 },
  { ratio: 0.95, reps: 10 },
]

const SCENARIO_ORDER: Scenario[] = ["improving", "maintaining", "stagnant", "fatigued"]

function addDays(date: Date, days: number): Date {
  const copy = new Date(date)
  copy.setDate(copy.getDate() + days)
  return copy
}

function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2
}

/** Deterministic sample rows shaped exactly like the progression endpoint. */
function buildDemoRows(scenario: Scenario): ProgressionSetRow[] {
  const weeks = [
    ...HISTORY_WEIGHTS.map((weight, index) => ({
      start: addDays(HISTORY_START, index * 7),
      weight,
      rpe: 8,
    })),
    ...SCENARIO_WEEKS[scenario].map((week, index) => ({
      start: addDays(new Date(2026, 10, 9), index * 7),
      weight: week.weight,
      rpe: week.rpe,
    })),
  ]

  const rows: ProgressionSetRow[] = []
  for (const week of weeks) {
    // Monday, Wednesday and Friday sessions.
    for (const dayOffset of [0, 2, 4]) {
      const when = addDays(week.start, dayOffset)
      when.setHours(7, 30, 0, 0)
      SET_TEMPLATE.forEach((set, index) => {
        rows.push({
          date: when.toISOString(),
          weight: roundToHalf(week.weight * set.ratio),
          weight_unit: "kg",
          reps: set.reps,
          set_number: index + 1,
          rpe: week.rpe,
        })
      })
    }
  }

  return rows
}

export default function ProgressionDemoPage() {
  const { t } = useT()
  const { language, setLanguage } = useLanguage()
  const pv = t.progressionView

  const [scenario, setScenario] = useState<Scenario>("improving")

  const exerciseName = language === "es" ? "Press de banca" : "Bench press"
  const rows = useMemo(() => buildDemoRows(scenario), [scenario])

  const scenarioLabel: Record<Scenario, string> = {
    improving: pv.demoScenarioImproving,
    maintaining: pv.demoScenarioMaintaining,
    stagnant: pv.demoScenarioStagnant,
    fatigued: pv.demoScenarioFatigued,
  }

  return (
    <div className="min-h-screen bg-[#0a0a0f] px-4 py-8 text-white sm:px-8">
      <div className="mx-auto max-w-3xl space-y-5">
        <header>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Dumbbell className="h-5 w-5 text-[#00ffff]" />
              <h1 className="text-xl font-bold">{exerciseName}</h1>
            </div>
            <button
              onClick={() => setLanguage(language === "es" ? "en" : "es")}
              className="rounded-md border border-white/[0.08] px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-[#888888] transition-colors hover:text-white"
            >
              {language === "es" ? "EN" : "ES"}
            </button>
          </div>
          <p className="mt-1 text-xs text-[#555555]">{pv.demoNote}</p>
        </header>

        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#555555]">
            {pv.demoScenarioLabel}
          </p>
          <div className="flex flex-wrap gap-2">
            {SCENARIO_ORDER.map((option) => (
              <button
                key={option}
                onClick={() => setScenario(option)}
                aria-pressed={scenario === option}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                  scenario === option
                    ? "border-[#00ffff]/40 bg-[#00ffff]/15 text-[#00ffff]"
                    : "border-white/[0.08] text-[#888888] hover:border-white/[0.16] hover:text-white",
                )}
              >
                {scenarioLabel[option]}
              </button>
            ))}
          </div>
        </div>

        <ProgressionAnalysis exerciseName={exerciseName} rows={rows} today={DEMO_TODAY} />
      </div>
    </div>
  )
}
