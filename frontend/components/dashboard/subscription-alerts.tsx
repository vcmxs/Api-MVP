"use client"

import { useState } from "react"
import { AlertTriangle, Clock, Users, X } from "lucide-react"
import { useSession } from "@/lib/session"
import { useNow } from "@/lib/use-now"
import { useLanguage, useT } from "@/lib/i18n"
import {
  formatSubscriptionDate,
  ownSubscriptionFromUser,
  traineePaymentState,
} from "@/lib/subscription"
import {
  dismissPlanAlert,
  isPlanAlertDismissible,
  isPlanAlertSuppressed,
  planAlertStage,
  type DismissiblePlanAlertStage,
} from "@/lib/subscription-alert-state"
import type { ApiTrainee } from "./trainees-view"

/**
 * Coach home alerts about the coach's OWN plan.
 * Derived from the session on every tick of `useNow()`, so renewing (or a lapse
 * at midnight) changes the banner without a reload.
 *
 * Escalating reminders (see `lib/subscription-alert-state`): 15 days out and 7
 * days out show a yellow banner the coach can close; closing one only silences
 * the banner until the next threshold. The last day and the expired state are
 * red and cannot be closed.
 *
 * Lapsed client payments are a roster concern and live in the Clients section
 * (`ClientsExpiredAlert`), not on the home screen.
 */
export function SubscriptionAlerts() {
  const { t } = useT()
  const { language } = useLanguage()
  const { user } = useSession()
  const now = useNow()
  // Close press for this mount; the durable record lives in localStorage, keyed
  // by end date so a renewal is never hidden by the previous period's dismissal.
  const [dismissed, setDismissed] = useState<{ stage: DismissiblePlanAlertStage; endDate: string | null } | null>(null)

  if (!user || String(user.role ?? "").toLowerCase() !== "coach") return null

  const plan = ownSubscriptionFromUser(user, now)
  const stage = planAlertStage(plan)
  if (!plan || !stage) return null

  const planEnd = formatSubscriptionDate(plan.endDate, language)
  const rawTier = String(user.subscriptionTier ?? user.subscription_tier ?? "starter").toUpperCase()
  const dismissible = isPlanAlertDismissible(stage)

  // Yellow reminders stay hidden after being closed, but only until the next
  // threshold: `isPlanAlertSuppressed` lets a later stage through. `final` and
  // `expired` are never dismissible, so they are always rendered.
  const hidden =
    dismissible &&
    (isPlanAlertSuppressed(user.id, plan.endDate, stage) ||
      (dismissed?.stage === stage && dismissed.endDate === plan.endDate))
  if (hidden) return null

  const handleDismiss = () => {
    if (!isPlanAlertDismissible(stage)) return
    dismissPlanAlert(user.id, plan.endDate, stage)
    setDismissed({ stage, endDate: plan.endDate })
  }

  return (
    <div className="space-y-3">
      {stage === "expired" && (
        <div className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-3 text-red-400">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {t.subscriptionAlerts.planExpiredTitle.replace("{date}", planEnd)}
            </p>
            <p className="mt-0.5 text-xs text-red-400/80">{t.subscriptionAlerts.planExpiredBody}</p>
          </div>
        </div>
      )}

      {stage === "final" && (
        <div className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-3 text-red-400">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {t.subscriptionAlerts.planFinalTitle.replace("{date}", planEnd)}
            </p>
            <p className="mt-0.5 text-xs text-red-400/80">{t.subscriptionAlerts.planFinalBody}</p>
          </div>
        </div>
      )}

      {(stage === "twoWeeks" || stage === "week") && (
        <div className="flex items-start gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-5 py-3 text-yellow-500">
          <Clock className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">
              {t.subscriptionAlerts.planExpiringTitle
                .replace("{tier}", rawTier)
                .replace("{date}", planEnd)}
            </p>
            <p className="mt-0.5 text-xs text-yellow-500/80">
              {t.subscriptionAlerts.planExpiringBody.replace("{days}", String(plan.daysLeft ?? 0))}
            </p>
          </div>
          {dismissible && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label={t.subscriptionAlerts.dismiss}
              title={t.subscriptionAlerts.dismiss}
              className="-mr-1 -mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-yellow-500/60 transition-colors hover:bg-white/[0.06] hover:text-yellow-500"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

interface ClientsAlertProps {
  trainees: ApiTrainee[]
  /** Shared minute tick so a payment that lapses while the list is open flips the banner. */
  now: number
}

/**
 * Clients section banner: clients whose coach-assigned payment is no longer
 * live, with the real end date the API returns ("expired on Mar 3") so the
 * coach knows what to charge for. Same derivation as the card badges.
 */
export function ClientsExpiredAlert({ trainees, now }: ClientsAlertProps) {
  const { t } = useT()
  const { language } = useLanguage()

  const lapsed = trainees
    .map((trainee) => ({ trainee, state: traineePaymentState(trainee, now) }))
    .filter((row) => row.state.expired)

  if (lapsed.length === 0) return null

  const rows = lapsed.map(({ trainee, state }) => ({
    name: trainee.name,
    date: formatSubscriptionDate(state.endDate, language),
  }))

  return (
    <div className="flex items-start gap-3 rounded-xl border border-red-500/25 bg-[#161b22] px-5 py-3">
      <Users className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white">
          {t.subscriptionAlerts.clientsExpiredTitle.replace("{count}", String(rows.length))}
        </p>
        <p className="mt-0.5 text-xs text-[#888888]">
          {rows
            .map((row) => (row.date ? `${row.name} (${row.date})` : row.name))
            .join(", ")}
        </p>
      </div>
    </div>
  )
}

