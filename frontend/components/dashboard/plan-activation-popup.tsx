"use client"

import { useEffect, useMemo, type CSSProperties } from "react"
import { BadgeCheck, PartyPopper, Sparkles, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { formatNotification } from "@/lib/notifications"
import { useLanguage, useT } from "@/lib/i18n"
import { useSession } from "@/lib/session"
import { coachSubscriptionFromUser, ownSubscriptionFromUser } from "@/lib/subscription"
import { useActivationNotification, type ActivationNotificationType } from "@/lib/use-activation-notification"
import { useNow } from "@/lib/use-now"
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion"

const CONFETTI_COLORS = ["#ffd700", "#00ff88", "#00ffff", "#a78bfa", "#ffffff"]

interface ConfettiPiece {
  left: number
  size: number
  tall: boolean
  drift: number
  delay: number
  duration: number
}

// Fixed layout so the celebration is identical on every open (and never
// depends on Math.random, which would also be a hydration hazard).
const CONFETTI: ConfettiPiece[] = [
  { left: 5, size: 6, tall: true, drift: -14, delay: 80, duration: 1900 },
  { left: 12, size: 5, tall: false, drift: 10, delay: 260, duration: 2200 },
  { left: 20, size: 7, tall: true, drift: -8, delay: 0, duration: 2000 },
  { left: 28, size: 5, tall: false, drift: 16, delay: 380, duration: 2400 },
  { left: 36, size: 6, tall: true, drift: -20, delay: 140, duration: 2100 },
  { left: 44, size: 5, tall: false, drift: 8, delay: 300, duration: 2000 },
  { left: 52, size: 7, tall: true, drift: 18, delay: 40, duration: 2300 },
  { left: 60, size: 5, tall: false, drift: -12, delay: 420, duration: 2100 },
  { left: 68, size: 6, tall: true, drift: 14, delay: 200, duration: 1900 },
  { left: 76, size: 5, tall: false, drift: -16, delay: 100, duration: 2200 },
  { left: 84, size: 7, tall: true, drift: 12, delay: 340, duration: 2000 },
  { left: 92, size: 5, tall: false, drift: -10, delay: 60, duration: 2300 },
]

/**
 * One-off celebration shown when a coach's plan is (re)activated or when a
 * coach confirms a trainee's monthly payment (`subscription_activated` /
 * `trainee_subscription_activated`). No new dependencies: the icon bounce, the
 * glow ring and the confetti are plain CSS keyframes from `globals.css`.
 *
 * The notification row is the "only once" flag — the dialog shows while that
 * row is unread and every way of closing it (button, ✕, Escape, overlay) marks
 * it read, so it survives reloads/devices and never comes back. It is also
 * mounted once in `DashboardShell`; mounting it anywhere else would double it.
 */
export function PlanActivationPopup() {
  const { t } = useT()
  const { language } = useLanguage()
  const { user, refresh: refreshSession } = useSession()
  const now = useNow()
  const prefersReducedMotion = usePrefersReducedMotion()

  const role = String(user?.role ?? "").toLowerCase()
  const type: ActivationNotificationType | null =
    role === "coach" ? "subscription_activated"
      : role === "trainee" ? "trainee_subscription_activated"
        : null
  const { notification, dismiss } = useActivationNotification(type)

  // Only celebrate a state that is true right now: a stale unread row from a
  // period that already lapsed is left to the bell instead of popping up a
  // celebration that no longer holds.
  const eligible = useMemo(() => {
    if (!notification || !user) return false
    if (role === "coach") return ownSubscriptionFromUser(user, now)?.status === "active"
    return coachSubscriptionFromUser(user, now)?.active === true
  }, [notification, user, role, now])

  // The activation row usually lands before the cached session notices the
  // renewal (the session poll runs every 60s). Ask `/auth/me` once per row so
  // the popup does not wait a whole minute on a stale cached plan.
  const notificationId = notification?.id ?? null
  useEffect(() => {
    if (notificationId !== null && !eligible) void refreshSession()
  }, [notificationId, eligible, refreshSession])

  if (!notification || !eligible) return null

  const isCoach = role === "coach"
  const accent = isCoach ? "#ffd700" : "#00ff88"
  const accentSoft = isCoach ? "rgba(255, 215, 0, 0.14)" : "rgba(0, 255, 136, 0.14)"
  const { title, body } = formatNotification(notification, t, language)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) void dismiss() }}>
      <DialogContent
        showCloseButton={false}
        className="overflow-hidden border-white/[0.08] bg-[#0d1117] p-0 text-white shadow-2xl sm:max-w-sm"
        style={{ borderWidth: "1px" }}
      >
        {/* Confetti + glow backdrop (skipped when the OS asks for less motion) */}
        {!prefersReducedMotion && (
          <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            {CONFETTI.map((piece, index) => (
              <span
                key={index}
                className="activation-confetti absolute top-0 block rounded-sm"
                style={{
                  left: `${piece.left}%`,
                  width: `${piece.size}px`,
                  height: `${piece.tall ? piece.size * 2 : piece.size}px`,
                  backgroundColor: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
                  animationDelay: `${piece.delay}ms`,
                  animationDuration: `${piece.duration}ms`,
                  "--confetti-drift": `${piece.drift}px`,
                } as CSSProperties}
              />
            ))}
            <span
              className="absolute left-1/2 top-6 h-32 w-32 -translate-x-1/2 rounded-full blur-2xl"
              style={{ backgroundColor: accentSoft }}
            />
          </div>
        )}
        <button
          type="button"
          onClick={() => void dismiss()}
          aria-label={t.planActivation.close}
          title={t.planActivation.close}
          className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full text-[#666666] transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative flex flex-col items-center gap-4 px-6 pb-6 pt-9 text-center">
          <div className="relative flex h-20 w-20 items-center justify-center">
            {!prefersReducedMotion && (
              <span
                aria-hidden
                className="activation-ring absolute inset-0 rounded-full"
                style={{ borderColor: accent }}
              />
            )}
            <span
              className={`relative flex h-16 w-16 items-center justify-center rounded-full ${prefersReducedMotion ? "" : "activation-pop"}`}
              style={{ backgroundColor: accentSoft, color: accent, boxShadow: `0 0 32px ${accentSoft}` }}
            >
              {isCoach
                ? <PartyPopper className="h-8 w-8" />
                : <BadgeCheck className="h-8 w-8" />}
            </span>
          </div>

          <div className="space-y-1.5">
            <p
              className="flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em]"
              style={{ color: accent }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Dupla
            </p>
            <DialogTitle className="text-xl font-black leading-tight text-white">{title}</DialogTitle>
            {body && (
              <DialogDescription className="text-sm leading-relaxed text-[#9e9e9e]">
                {body}
              </DialogDescription>
            )}
          </div>

          <button
            type="button"
            onClick={() => void dismiss()}
            className="mt-1 w-full rounded-xl px-4 py-3 text-sm font-bold text-black transition-transform hover:scale-[1.02] active:scale-[0.98]"
            style={{ backgroundColor: accent }}
          >
            {t.planActivation.cta}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
