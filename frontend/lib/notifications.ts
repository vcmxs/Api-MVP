// Notification formatting — dictionary-first rendering.
//
// The backend stores notification params as a JSON string (normally in both
// `title` and `message`), e.g. {"name":"Carmen Centeno","workoutName":"Isquios"}.
// Older rows still carry English prose, so the templates below always win when a
// translation dictionary is available: legacy rows get localized too.

export interface RawNotification {
  id: number
  type: string
  title?: string
  message?: string
  body?: string
  createdAt?: string
  created_at?: string
  is_read: boolean
  related_id?: number
}

interface Formatted {
  title: string
  body: string
}

export type NotificationLanguage = "es" | "en"

const DATE_LOCALES: Record<NotificationLanguage, string> = { es: "es-ES", en: "en-US" }

/**
 * Localized short date from a `date` param. `YYYY-MM-DD` strings are split by
 * hand (never `new Date("YYYY-MM-DD")`, which is UTC midnight and prints the
 * previous day in western timezones); full timestamps fall back to `Date`.
 */
function formatDateParam(value: string | undefined, language: NotificationLanguage): string {
  if (!value) return ""
  const text = value.trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  let date: Date | null = null
  if (match) {
    const local = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    if (!Number.isNaN(local.getTime())) date = local
  } else {
    const parsed = new Date(text)
    if (!Number.isNaN(parsed.getTime())) date = parsed
  }
  if (!date) return text
  return date.toLocaleDateString(DATE_LOCALES[language], { day: "numeric", month: "short", year: "numeric" })
}

// Try to parse a string as JSON; return {} on failure
function tryParse(s?: string): Record<string, string> {
  if (!s || !s.trim().startsWith("{")) return {}
  try { return JSON.parse(s) } catch { return {} }
}

// {placeholder} interpolation. Missing values collapse to an empty string.
function fill(template: string, params: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => params[key] ?? "")
}

/**
 * JSON params stored in `title`/`message` (merged, message wins).
 *
 * Exposed for the deep-link resolver: clicking a notification needs the workout
 * name / chat sender that the formatted copy already hides behind a template.
 */
export function parseNotificationParams(n: RawNotification): Record<string, string> {
  return { ...tryParse(n.title), ...tryParse(n.message ?? n.body) }
}

export function formatNotification(
  n: RawNotification,
  t?: any,
  language: NotificationLanguage = "es",
): Formatted {
  const type = (n.type ?? "").toLowerCase()
  const nv = t?.notificationsView as Record<string, string> | undefined

  // Params can live in either field — merge both
  const msgParams = tryParse(n.message ?? n.body)
  const titleParams = tryParse(n.title)
  const params: Record<string, string> = { ...titleParams, ...msgParams }

  // Human-written text (blasts and legacy prose rows)
  const rawMessage = Object.keys(msgParams).length === 0 ? (n.message ?? n.body ?? "") : ""
  const rawTitle = Object.keys(titleParams).length === 0 ? (n.title ?? "") : ""

  // Translation dictionary first, English default last
  const dict = (englishDefault: string, ...keys: string[]): string => {
    for (const key of keys) {
      const value = nv?.[key]
      if (typeof value === "string" && value.trim()) return value
    }
    return englishDefault
  }
  // Drops the "({date})" fragment when the row has no date param
  const withDate = (template: string): string =>
    params.date ? fill(template, params) : template.replace(/\s*\(\{date\}\)/, "")

  // Localized date for the activation templates (formatted per the UI language)
  const dateText = formatDateParam(params.date, language)

  let title = ""
  let body = ""

  switch (type) {
    case "workout_completed":
      title = dict("Workout Completed", "workoutCompletedTitle")
      body = params.name && params.workoutName
        ? fill(dict("{name} completed the workout: {workoutName}", "workoutCompletedBodyWithWorkout"), params)
        : params.name
          ? fill(dict("{name} completed a workout", "workoutCompletedBodyNamed"), params)
          : dict("A trainee completed a workout", "workoutCompletedBodyAnon")
      break

    // The coach typed the session in for the trainee (a trainee that cannot use
    // the app mid-workout, a session done on paper). Same params as above, other
    // side of the relationship and other wording: the trainee is the reader.
    case "workout_completed_by_coach":
      title = dict("Workout Filled In", "workoutCompletedByCoachTitle")
      body = params.name && params.workoutName
        ? fill(dict("{name} filled in your workout: {workoutName}", "workoutCompletedByCoachBodyWithWorkout"), params)
        : params.name
          ? fill(dict("{name} filled in a workout for you", "workoutCompletedByCoachBodyNamed"), params)
          : dict("Your coach filled in a workout for you", "workoutCompletedByCoachBodyAnon")
      break

    case "workout_assigned": {
      // Co-Op sessions share the type: `kind` is explicit for new rows and
      // legacy rows are detected by their English title.
      const coop = String(params.kind ?? "").toLowerCase() === "coop" || /co-?op/i.test(rawTitle)
      title = coop
        ? dict("New Co-Op Workout Assigned", "workoutAssignedTitleCoop", "workoutAssignedTitle")
        : dict("Workout Assigned", "workoutAssignedTitle")
      if (params.name && params.workoutName) {
        body = fill(coop
          ? dict("{name} assigned you a new Co-Op workout: {workoutName}", "workoutAssignedBodyCoop", "workoutAssignedBodyNamed")
          : dict("{name} assigned you a new workout: {workoutName}", "workoutAssignedBodyNamed"), params)
      } else if (params.workoutName) {
        body = fill(coop
          ? dict("New Co-Op workout assigned: {workoutName}", "workoutAssignedBodyCoopWorkout", "workoutAssignedBodyWorkout")
          : dict("New workout assigned: {workoutName}", "workoutAssignedBodyWorkout"), params)
      } else {
        body = coop
          ? dict("A new Co-Op workout was assigned", "workoutAssignedBodyCoopAnon", "workoutAssignedBodyAnon")
          : dict("A new workout was assigned", "workoutAssignedBodyAnon")
      }
      break
    }

    case "subscription_expiring":
      title = dict("Subscription Expiring Soon", "subExpiringTitle")
      body = params.name
        ? fill(dict("{name}'s subscription is expiring soon", "subExpiringBodyNamed"), params)
        : dict("A client's subscription is expiring soon", "subExpiringBodyAnon")
      break

    case "subscription_expired":
      title = dict("Subscription Expired", "subExpiredTitle")
      // No name means the row is about the user's own premium plan (cron downgrade)
      body = params.name
        ? fill(dict("{name}'s subscription has expired", "subExpiredBodyNamed"), params)
        : dict(
            "Your premium subscription has expired. You have been reverted to the Starter plan.",
            "subExpiredBodyOwn",
            "subExpiredBodyAnon",
          )
      break

    case "subscription_reminder": {
      const days = Number(params.days)
      title = dict("Subscription Reminder", "subReminderTitle")
      body = days === 3
        ? withDate(dict("Your subscription expires in 3 days ({date}). Renew now to keep your benefits!", "subReminderBody3Days"))
        : days === 1
          ? dict("Your subscription expires tomorrow! Renew now to avoid losing premium features.", "subReminderBodyTomorrow")
          : dict("Your subscription is about to expire. Renew now to keep your benefits.", "subReminderBodyGeneric")
      break
    }

    case "direct_message":
      title = params.name
        ? fill(dict("New message from {name}", "messageTitle"), params)
        : dict("New message", "messageTitleAnon")
      body = params.preview || params.message || rawMessage
      break

    case "blast":
      // User-authored copy: never replace it with a template
      title = rawTitle || dict("Blast Message", "blastTitle")
      body = params.message || params.body || rawMessage || dict("A blast message was sent", "blastBodyDefault")
      break

    case "new_trainee":
      title = dict("New Client", "newTraineeTitle")
      body = params.name
        ? fill(dict("{name} joined as a new client", "newTraineeBodyNamed"), params)
        : dict("A new client joined", "newTraineeBodyAnon")
      break

    case "coach_unlinked":
      title = dict("Coach unlinked", "coachUnlinkedTitle")
      body = params.name
        ? fill(dict("You are no longer training with {name}", "coachUnlinkedBody"), params)
        : dict("Your coach unlinked you", "coachUnlinkedBodyAnon")
      break

    case "trainee_unlinked":
      title = dict("Client unlinked", "traineeUnlinkedTitle")
      body = params.name
        ? fill(dict("{name} is no longer in your client list", "traineeUnlinkedBody"), params)
        : dict("A client left your list", "traineeUnlinkedBodyAnon")
      break

    case "release_note":
      // The note body lives in Settings → What's new; the row is just a pointer.
      title = dict("What's new in Dupla", "releaseNoteTitle")
      body = params.version
        ? fill(dict("Version {version} is available. Open Settings to see the latest updates.", "releaseNoteBody"), params)
        : dict("There are new updates available", "releaseNoteBodyAnon")
      break

    // Coach's own plan (re)activated by an admin. Backs the celebration popup.
    case "subscription_activated":
      title = dict("Congratulations! Your plan is active", "subscriptionActivatedTitle")
      body = dateText
        ? fill(dict("Thank you for trusting Dupla! Your {tier} plan is active until {date}.", "subscriptionActivatedBody"), { ...params, date: dateText })
        : fill(dict("Thank you for trusting Dupla! Your {tier} plan is now active.", "subscriptionActivatedBodyNoDate"), params)
      break

    // Trainee's monthly payment with their coach was confirmed. Backs the popup.
    case "trainee_subscription_activated":
      title = dict("Subscription Activated", "traineeSubscriptionActivatedTitle")
      body = dateText
        ? fill(dict("Your subscription with {name} was activated. It closes on {date}.", "traineeSubscriptionActivatedBody"), { ...params, date: dateText })
        : fill(dict("Your subscription with {name} was activated.", "traineeSubscriptionActivatedBodyNoDate"), params)
      break

    default:
      // Unknown type: keep whatever text the backend stored
      title = rawTitle || type || dict("Notification", "notificationFallback")
      body = rawMessage || (Object.keys(params).length ? Object.values(params).join(" — ") : "")
  }

  return { title, body }
}
