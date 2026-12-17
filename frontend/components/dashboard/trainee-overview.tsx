"use client"

import { useState, useEffect, useCallback, useMemo } from "react"
import { apiFetch, getUserInfo } from "@/lib/api"
import { useLanguage, useT } from "@/lib/i18n"
import { cn, getLocalISOString } from "@/lib/utils"
import { useNow } from "@/lib/use-now"
import { useSession, type SessionUser } from "@/lib/session"
import { useRefetchOnFocus } from "@/lib/use-refetch-on-focus"
import { formatSubscriptionDate, resolveEffectiveCoachLink } from "@/lib/subscription"
import {
  buildStreakDays,
  computeStreak,
  normalizeTrainingDays,
  type StreakSummary,
} from "@/lib/streaks"
import { StreaksModal } from "./streaks-modal"
import {
  MoodCheckinDialog,
  moodFace,
  type MoodCheckin,
  type MoodDialogWorkout,
} from "./mood-checkin-sheet"
import { 
  Dumbbell, 
  Flame, 
  TrendingUp, 
  TrendingDown, 
  Lock, 
  Clock, 
  Award,
  ChevronRight,
  AlertTriangle,
  Smile
} from "lucide-react"

/** Attendance window requested for the streak: plenty for the "record" figure. */
const STREAK_WINDOW_DAYS = 120

// --- Helper Functions ---

function calculateTotalWorkouts(workouts: any[]) {
  return workouts.filter(w => w.status === 'completed').length
}

export function TraineeOverview({ onChangeTab }: { onChangeTab: (tab: string, opts?: { keep?: boolean }) => void }) {
  const { t } = useT()
  const { language } = useLanguage()
  const { user: sessionUser } = useSession()
  const user = (sessionUser ?? getUserInfo()) as SessionUser | null
  // Re-evaluated every minute while the tab is visible, so a payment that lapses
  // (or a renewal) changes the card and banners with no reload.
  const now = useNow()
  const [workouts, setWorkouts] = useState<any[]>([])
  const [nutrition, setNutrition] = useState<any>(null)
  const [weightHistory, setWeightHistory] = useState<any[]>([])
  const [profile, setProfile] = useState<any>(null)
  // Training days + attendance for the streak stat. `null` until the first
  // response, which is why the card shows "--" instead of a 0 it cannot back up.
  const [streak, setStreak] = useState<{ trainingDays: number[]; trainedDates: string[] } | null>(null)
  const [streakOpen, setStreakOpen] = useState(false)
  // Mood check-ins (migrations/025_mood_checkins.sql): the coach's switch for
  // this trainee, today's answers and the dialog opened from the mood stat block.
  const [moodEnabled, setMoodEnabled] = useState(false)
  const [moodToday, setMoodToday] = useState<MoodCheckin[]>([])
  const [moodDialogOpen, setMoodDialogOpen] = useState(false)
  
  // The freshly fetched profile wins over the cached session: it is what the
  // coach's extension writes, and it is refreshed on focus below.
  const coachEndDate =
    profile?.coach_subscription_end_date ??
    profile?.coachSubscription?.endDate ??
    user?.coachSubscriptionEndDate ??
    user?.coach_subscription_end_date
  const coachRawStatus =
    profile?.coach_subscription_status ??
    profile?.coachSubscription?.rawStatus ??
    user?.coachSubscriptionStatus ??
    user?.coach_subscription_status
  const subscription = resolveEffectiveCoachLink({ status: coachRawStatus, endDate: coachEndDate }, now)
  const expiryDays = subscription.daysLeft
  const isExpired = subscription.expired
  const subscriptionEndLabel = formatSubscriptionDate(subscription.endDate, language)

  const fetchData = useCallback(async () => {
    if (!user?.id) return
    const dateStr = getLocalISOString()

    try {
      // Fetch workouts
      const wRes = await apiFetch<any>(`/trainees/${user.id}/workout-plans`)
      if (wRes && wRes.workoutPlans) {
        setWorkouts(wRes.workoutPlans)
      }
    } catch (e) { console.error("Failed to fetch workouts", e) }

    try {
      // Fetch nutrition
      const nRes = await apiFetch<any>(`/nutrition/summary/${dateStr}`)
      if (nRes) {
        const fetchedMeals = nRes.meals ?? []
        const sum = nRes.summary ? { ...nRes.summary } : { calorie_goal: 2000, protein_goal: 150, carb_goal: 250, fat_goal: 70 }
        sum.total_calories = fetchedMeals.reduce((acc: number, m: any) => acc + (Number(m.calories) || 0), 0)
        sum.total_proteins = fetchedMeals.reduce((acc: number, m: any) => acc + (Number(m.proteins) || 0), 0)
        sum.total_carbs = fetchedMeals.reduce((acc: number, m: any) => acc + (Number(m.carbs) || 0), 0)
        sum.total_fats = fetchedMeals.reduce((acc: number, m: any) => acc + (Number(m.fats) || 0), 0)
        setNutrition(sum)
      }
    } catch (e) {}

    try {
      // Fetch weight history
      const whRes = await apiFetch<any>(`/users/${user.id}/weight-history`)
      if (whRes && Array.isArray(whRes)) setWeightHistory(whRes)
    } catch (e) {}

    try {
      // Fetch profile
      const pRes = await apiFetch<any>(`/users/${user.id}/profile`)
      if (pRes) setProfile(pRes)
    } catch (e) {}

    try {
      // Fetch streak: training days + the days with attendance. `tz` is explicit
      // because the API session runs in UTC and the days must be bucketed here,
      // where the trainee actually is. Failures are silent — the card just keeps
      // showing "--" and the panel offers a retry.
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      const sRes = await apiFetch<{ trainingDays?: number[]; trainedDates?: string[] }>(
        `/users/${user.id}/streak?days=${STREAK_WINDOW_DAYS}&tz=${encodeURIComponent(timeZone)}`
      )
      if (sRes) {
        setStreak({
          trainingDays: normalizeTrainingDays(sRes.trainingDays),
          trainedDates: Array.isArray(sRes.trainedDates) ? sRes.trainedDates : [],
        })
      }
    } catch (e) {}

    try {
      // Today's mood answers + the coach's switch for this trainee. A server
      // without the table answers 404, which just keeps the pill hidden.
      const mRes = await apiFetch<{ enabled?: boolean; checkins?: MoodCheckin[] }>(
        `/users/${user.id}/mood-checkins?date=${dateStr}`
      )
      setMoodEnabled(mRes?.enabled === true)
      setMoodToday(Array.isArray(mRes?.checkins) ? mRes.checkins : [])
    } catch (e) {
      setMoodEnabled(false)
      setMoodToday([])
    }

  }, [user?.id])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // Coming back to the app after the coach renewed is exactly when the old
  // end date would still be on screen.
  useRefetchOnFocus(fetchData)

  // Process data for UI
  const workoutsCompleted = calculateTotalWorkouts(workouts)

  // Rest days are skipped by `computeStreak`, so a Mon/Wed/Fri plan keeps its
  // streak through Tuesday instead of resetting every week.
  const streakSummary: StreakSummary = useMemo(
    () =>
      computeStreak(
        buildStreakDays({
          trainedDayKeys: streak?.trainedDates ?? [],
          trainingDays: streak?.trainingDays ?? [],
          windowDays: STREAK_WINDOW_DAYS,
        })
      ),
    [streak]
  )

  const todayStr = getLocalISOString()

  // Today's routines drive the mood stat block: it only shows when the coach
  // turned the switch on and there is a routine of today to answer for. With
  // several routines the block reads the first pending one; the dialog lets
  // the trainee pick.
  const todayWorkouts = useMemo(
    () => workouts.filter((w) => typeof w?.scheduledDate === "string" && w.scheduledDate.startsWith(todayStr)),
    [workouts, todayStr]
  )
  const moodWorkouts: MoodDialogWorkout[] = useMemo(
    () => todayWorkouts.map((w) => ({
      id: Number(w.id),
      name: String(w.name ?? ""),
      completed: w.status === "completed",
    })),
    [todayWorkouts]
  )
  const moodFocusPlanId = todayWorkouts.length > 0
    ? Number((todayWorkouts.find((w) => w.status !== "completed") ?? todayWorkouts[0]).id)
    : null
  const moodFocusPre = moodFocusPlanId == null
    ? undefined
    : moodToday.find((c) => c.workoutPlanId === moodFocusPlanId && c.phase === "pre")
  const moodFocusPost = moodFocusPlanId == null
    ? undefined
    : moodToday.find((c) => c.workoutPlanId === moodFocusPlanId && c.phase === "post")
  // Same faces the coach sees on the agenda pill; with no answer yet the block
  // invites the trainee in with `mood.homeCta`.
  const moodPreFace = moodFace(moodFocusPre?.score)
  const moodPostFace = moodFace(moodFocusPost?.score)
  const moodFaces = moodPreFace && moodPostFace ? `${moodPreFace} → ${moodPostFace}` : moodPreFace || moodPostFace
  const moodHasAnswer = moodFaces !== ""
  const showMoodCta = moodEnabled && todayWorkouts.length > 0

  const todaysWorkout = workouts.find(w => w.scheduledDate?.startsWith(todayStr) && w.status !== 'completed') || 
                        workouts.filter(w => new Date(w.scheduledDate) >= new Date() && w.status !== 'completed')
                                .sort((a, b) => new Date(a.scheduledDate).getTime() - new Date(b.scheduledDate).getTime())[0]

  const currentWeight: number | string = weightHistory.length > 0
    ? parseFloat(weightHistory[weightHistory.length - 1].weight)
    : ((user?.weight as number | undefined) ?? '--')
  let weightTrend = 0
  if (weightHistory.length >= 2) {
    const prev = parseFloat(weightHistory[0].weight)
    const cw = currentWeight as number
    if (Math.abs(cw - prev) >= 0.01 && prev !== 0) {
      weightTrend = ((cw - prev) / prev) * 100
    }
  }

  const handleLockedPress = () => {
    alert(t.traineeOverview.subscriptionExpiredAlert)
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      
      {/* Expiry Warning Banner */}
      {expiryDays !== null && expiryDays <= 5 && expiryDays > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-5 py-3 text-yellow-500">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <p className="text-sm font-medium">
            {t.traineeOverview.subscriptionExpiringBanner
              .replace('{days}', String(expiryDays))
              .replace('{date}', subscriptionEndLabel)}
          </p>
        </div>
      )}

      {isExpired && (
        <div className="flex items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-5 py-3 text-red-500">
          <Lock className="h-5 w-5 shrink-0" />
          <p className="text-sm font-medium">
            {subscriptionEndLabel
              ? t.traineeOverview.subscriptionExpiredBanner.replace('{date}', subscriptionEndLabel)
              : t.traineeOverview.subscriptionExpiredAlert}
          </p>
        </div>
      )}

      {/* Plan Status Card */}
      <div className="flex items-center justify-between rounded-2xl border border-[#00ffff]/20 bg-gradient-to-r from-[#00ffff]/10 to-[#00ffff]/5 p-5">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#00ffff]/20">
            <Award className="h-6 w-6 text-[#00ffff]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">{profile?.subscriptionTier || 'Standard Plan'}</h3>
            <p className="text-sm text-[#888888]">
              Coach: <span className="text-[#00ffff]">{profile?.assigned_coach || 'None'}</span>
              {profile?.assigned_coach && (
                <button
                  type="button"
                  onClick={() => onChangeTab("settings")}
                  className="ml-2 text-xs font-semibold text-[#888888] underline underline-offset-2 transition-colors hover:text-white"
                >
                  {t.traineeOverview.manageCoach}
                </button>
              )}
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#666]">{isExpired ? t.traineeOverview.statusLabel : t.traineeOverview.expiresInLabel}</p>
          <p className={`text-lg font-bold ${isExpired ? 'text-red-500' : 'text-[#00ffff]'}`}>
             {expiryDays !== null ? (isExpired ? t.traineeOverview.expiredLabel : `${expiryDays} ${t.traineeOverview.daysUnit}`) : t.traineeOverview.notAvailable}
          </p>
        </div>
      </div>

      {/* Quick Stats */}
      <div className={cn("grid grid-cols-2 gap-4", showMoodCta && "sm:grid-cols-3")}>
        <div className="flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#00ffff]/10">
            <Dumbbell className="h-6 w-6 text-[#00ffff]" />
          </div>
          <div>
            <p className="text-2xl font-bold text-white leading-none mb-1">{workoutsCompleted}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#888888]">{t.traineeOverview.workoutsCompleted}</p>
          </div>
        </div>
        {/* Clickable: opens the streak panel, where the trainee sets their
            training days and sees why rest days do not break the streak. */}
        <button
          type="button"
          onClick={() => setStreakOpen(true)}
          aria-haspopup="dialog"
          aria-label={t.traineeOverview.openStreaks}
          className={cn(
            "group flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-[#161b22] p-5 text-left",
            "transition-colors hover:border-[#00ffff]/40 hover:bg-[#00ffff]/[0.06]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00ffff]/60"
          )}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#00ffff]/10">
            <Flame className="h-6 w-6 text-[#00ffff]" />
          </div>
          <div>
            <p className="text-2xl font-bold text-white leading-none mb-1">
              {streak ? streakSummary.current : '--'}
            </p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#888888]">{t.traineeOverview.dayStreak}</p>
          </div>
          <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-[#555] transition-colors group-hover:text-[#00ffff]" />
        </button>
        {/* Mood: its own stat block, same shape as the routines and streak
            cards, opening the before/after dialog. Shown only when the coach's
            switch is on and there is a routine today to answer for. */}
        {showMoodCta && (
          <button
            type="button"
            onClick={() => setMoodDialogOpen(true)}
            aria-haspopup="dialog"
            aria-label={t.mood.pillLabel}
            title={t.mood.pillLabel}
            className={cn(
              "group col-span-2 flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-[#161b22] p-5 text-left sm:col-span-1",
              "transition-colors hover:border-[#a78bfa]/40 hover:bg-[#a78bfa]/[0.06]",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a78bfa]/60"
            )}
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#a78bfa]/10 text-2xl leading-none">
              {moodHasAnswer
                ? <span aria-hidden="true">{moodPostFace || moodPreFace}</span>
                : <Smile className="h-6 w-6 text-[#a78bfa]" />}
            </div>
            <div className="min-w-0">
              {moodHasAnswer
                ? <p className="text-2xl font-bold text-white leading-none mb-1">{moodFaces}</p>
                : <p className="mb-1 text-sm font-bold leading-tight text-[#c4b5fd]">{t.mood.homeCta}</p>}
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#888888]">{t.mood.pillLabel}</p>
            </div>
            <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-[#555] transition-colors group-hover:text-[#a78bfa]" />
          </button>
        )}
      </div>

      {/* Featured Workout */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">{t.traineeOverview.upNext}</h2>
          <button onClick={() => onChangeTab('workouts')} className="text-xs font-semibold text-[#00ffff] hover:text-[#00ffff]/80">{t.traineeOverview.viewAll}</button>
        </div>
        <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#161b22]">
          {/* Background gradient */}
          <div className="absolute inset-0 bg-gradient-to-br from-[#00ffff]/10 to-transparent opacity-50" />
          
          <div className="relative p-6">
            {!todaysWorkout ? (
               <div className="flex h-24 items-center justify-center">
                 <p className="text-sm italic text-[#888888]">No upcoming workouts scheduled.</p>
               </div>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <div className="mb-3 inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5">
                    <div className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00ffff]" />
                    <span className="text-[10px] font-bold uppercase tracking-wider text-white">{t.traineeOverview.todaySession}</span>
                  </div>
                  <h3 className="mb-1 text-2xl font-bold text-white">{todaysWorkout.name}</h3>
                  <p className="mb-4 text-sm text-[#888888]">{todaysWorkout.focus || 'Strength & Hypertrophy'}</p>
                  
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-1.5 text-xs text-[#ccc]">
                      <Clock className="h-4 w-4" />
                      <span>{todaysWorkout.duration || '60m'}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-[#ccc]">
                      <Dumbbell className="h-4 w-4" />
                      <span>{todaysWorkout.intensity || 'High'}</span>
                    </div>
                  </div>
                </div>

                <button 
                  onClick={isExpired ? handleLockedPress : () => onChangeTab('workouts')}
                  className={`mt-4 flex items-center justify-center gap-2 rounded-full px-6 py-3 font-bold transition-transform hover:scale-105 sm:mt-0 ${
                    isExpired ? 'bg-red-500 text-white' : 'bg-[#00ffff] text-black shadow-[0_0_20px_rgba(0,255,255,0.3)]'
                  }`}
                >
                  <span>{isExpired ? t.traineeOverview.locked : t.traineeOverview.start}</span>
                  {isExpired ? <Lock className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
              </div>
            )}
          </div>

          {/* Overlay if expired */}
          {isExpired && todaysWorkout && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/60 backdrop-blur-sm">
              <Lock className="h-12 w-12 text-white/80" />
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Nutrition Card */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-bold text-white">{t.traineeOverview.nutrition}</h2>
            <button onClick={() => onChangeTab('nutrition')} className="text-xs font-semibold text-[#00ffff] hover:text-[#00ffff]/80">{t.traineeOverview.details}</button>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5">
            <div className="flex items-center gap-6">
              {/* Circular Progress Placeholder */}
              <div className="relative flex h-20 w-20 shrink-0 items-center justify-center rounded-full border-4 border-white/[0.05]">
                <div className="absolute inset-0 rounded-full border-4 border-[#00ffff] border-l-transparent border-b-transparent transform rotate-45"></div>
                <div className="text-center">
                  <p className="text-lg font-bold leading-none text-white">{Math.round(nutrition?.total_calories || 0)}</p>
                  <p className="text-[9px] uppercase text-[#888888]">kcal</p>
                </div>
              </div>
              
              <div className="flex-1 space-y-3">
                <MacroBar label="Protein" current={nutrition?.total_proteins} target={nutrition?.protein_goal || 150} color="#00ffff" />
                <MacroBar label="Carbs" current={nutrition?.total_carbs} target={nutrition?.carb_goal || 250} color="#a3e635" />
                <MacroBar label="Fat" current={nutrition?.total_fats} target={nutrition?.fat_goal || 70} color="#c084fc" />
              </div>
            </div>
          </div>
        </div>

        {/* Body Stats Card */}
        <div className="cursor-pointer transition-transform hover:scale-[1.02]" onClick={() => onChangeTab('progression')}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-bold text-white">{t.traineeOverview.bodyStats}</h2>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-5 h-[130px] flex flex-col justify-between relative overflow-hidden">
             <div className="flex items-start justify-between relative z-10">
               <div>
                 <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#888888]">{t.traineeOverview.currentWeight}</p>
                 <div className="flex items-baseline gap-1">
                   <span className="text-3xl font-bold text-white">{currentWeight}</span>
                   <span className="text-sm font-semibold text-[#666]">kg</span>
                 </div>
               </div>
               {weightTrend !== 0 && (
                 <div className={`flex items-center gap-1 rounded-lg px-2 py-1 ${weightTrend > 0 ? 'bg-red-500/10 text-red-500' : 'bg-green-500/10 text-green-500'}`}>
                   {weightTrend > 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                   <span className="text-xs font-bold">{Math.abs(weightTrend).toFixed(1)}%</span>
                 </div>
               )}
             </div>
             {/* Decorative chart line */}
             <div className="absolute bottom-0 left-0 right-0 h-12 opacity-30">
               <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-full w-full stroke-[#00ffff] fill-transparent stroke-2">
                 <path d="M0,20 Q25,5 50,20 T100,10" />
               </svg>
             </div>
          </div>
        </div>
      </div>

      {/* Panel behind the streak stat. It refetches on open and hands the saved
          selection back so the number above updates without a page reload. */}
      {user?.id && (
        <StreaksModal
          open={streakOpen}
          onOpenChange={setStreakOpen}
          userId={user.id}
          onSaved={(trainingDays) =>
            setStreak(current => ({
              trainingDays,
              trainedDates: current?.trainedDates ?? [],
            }))
          }
        />
      )}

      {/* Trainee's own mood entry point: both halves (before / after training)
          in one dialog, opened from the mood stat block. The saved row updates
          the block in place, no reload needed. */}
      {user?.id && (
        <MoodCheckinDialog
          open={moodDialogOpen}
          onOpenChange={setMoodDialogOpen}
          traineeId={user.id}
          workouts={moodWorkouts}
          onSaved={(checkin) =>
            setMoodToday((prev) => [
              ...prev.filter((c) => !(c.workoutPlanId === checkin.workoutPlanId && c.phase === checkin.phase)),
              checkin,
            ])
          }
        />
      )}

    </div>
  )
}

function MacroBar({ label, current = 0, target = 1, color }: { label: string, current?: number, target?: number, color: string }) {
  const percent = Math.min(100, Math.max(0, (current / target) * 100))
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-[#888888]">{label}</span>
        <span className="font-bold text-white">{Math.round(current)}g <span className="font-normal text-[#555]">/ {target}g</span></span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#333]">
        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${percent}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}
