// services/notificationI18n.js
//
// Server-side localization for notifications. The database stores the params as
// JSON (language-neutral) and every client renders it with its own dictionary;
// push notifications do leave the app, so they must be rendered here in the
// recipient's language (`users.language`).

const DEFAULT_LANGUAGE = 'es';

const TEMPLATES = {
    en: {
        fallbackTitle: 'Notification',
        workoutCompletedTitle: 'Workout Completed',
        workoutCompletedBody: '{name} completed the workout: {workoutName}',
        workoutCompletedBodyNamed: '{name} completed a workout',
        workoutCompletedBodyAnon: 'A client completed a workout',
        workoutCompletedByCoachTitle: 'Workout Filled In',
        workoutCompletedByCoachBody: '{name} filled in your workout: {workoutName}',
        workoutCompletedByCoachBodyNamed: '{name} filled in a workout for you',
        workoutCompletedByCoachBodyAnon: 'Your coach filled in a workout for you',
        workoutAssignedTitle: 'Workout Assigned',
        workoutAssignedTitleCoop: 'New Co-Op Workout Assigned',
        workoutAssignedBody: '{name} assigned you a new workout: {workoutName}',
        workoutAssignedBodyCoop: '{name} assigned you a new Co-Op workout: {workoutName}',
        workoutAssignedBodyWorkout: 'New workout assigned: {workoutName}',
        workoutAssignedBodyCoopWorkout: 'New Co-Op workout assigned: {workoutName}',
        workoutAssignedBodyAnon: 'A new workout was assigned',
        workoutAssignedBodyCoopAnon: 'A new Co-Op workout was assigned',
        subExpiringTitle: 'Subscription Expiring Soon',
        subExpiringBodyNamed: "{name}'s subscription is expiring soon",
        subExpiringBodyAnon: "A client's subscription is expiring soon",
        subExpiredTitle: 'Subscription Expired',
        subExpiredBodyNamed: "{name}'s subscription has expired",
        subExpiredBodyOwn: 'Your premium subscription has expired. You have been reverted to the Starter plan.',
        subReminderTitle: 'Subscription Reminder',
        subReminderBody3Days: 'Your subscription expires in 3 days ({date}). Renew now to keep your benefits!',
        subReminderBodyTomorrow: 'Your subscription expires tomorrow! Renew now to avoid losing premium features.',
        subReminderBodyGeneric: 'Your subscription is about to expire. Renew now to keep your benefits.',
        blastTitle: 'Blast Message',
        messageTitle: 'New message from {name}',
        messageTitleAnon: 'New message',
        newTraineeTitle: 'New Client',
        newTraineeBodyNamed: '{name} joined as a new client',
        newTraineeBodyAnon: 'A new client joined',
        coachUnlinkedTitle: 'Coach unlinked',
        coachUnlinkedBody: 'You are no longer training with {name}',
        coachUnlinkedBodyAnon: 'Your coach unlinked you',
        traineeUnlinkedTitle: 'Client unlinked',
        traineeUnlinkedBody: '{name} is no longer in your client list',
        traineeUnlinkedBodyAnon: 'A client left your list',
        releaseNoteTitle: "What's new in Dupla",
        releaseNoteBody: 'Version {version} is available. Open Novedades to see the latest updates.',
        releaseNoteBodyAnon: 'There are new updates available',
        subscriptionActivatedTitle: 'Congratulations! Your plan is active',
        subscriptionActivatedBody: 'Thank you for trusting Dupla! Your {tier} plan is active until {date}.',
        subscriptionActivatedBodyNoDate: 'Thank you for trusting Dupla! Your {tier} plan is now active.',
        traineeSubscriptionActivatedTitle: 'Subscription Activated',
        traineeSubscriptionActivatedBody: 'Your subscription with {name} was activated. It closes on {date}.',
        traineeSubscriptionActivatedBodyNoDate: 'Your subscription with {name} was activated.',
    },
    es: {
        fallbackTitle: 'Notificación',
        workoutCompletedTitle: 'Rutina Completada',
        workoutCompletedBody: '{name} completó la rutina: {workoutName}',
        workoutCompletedBodyNamed: '{name} completó una rutina',
        workoutCompletedBodyAnon: 'Un cliente completó una rutina',
        workoutCompletedByCoachTitle: 'Rutina Rellena',
        workoutCompletedByCoachBody: '{name} rellenó tu rutina: {workoutName}',
        workoutCompletedByCoachBodyNamed: '{name} rellenó una rutina por ti',
        workoutCompletedByCoachBodyAnon: 'Tu entrenador rellenó una rutina por ti',
        workoutAssignedTitle: 'Rutina Asignada',
        workoutAssignedTitleCoop: 'Nueva Rutina Co-Op Asignada',
        workoutAssignedBody: '{name} te asignó una nueva rutina: {workoutName}',
        workoutAssignedBodyCoop: '{name} te asignó una nueva rutina Co-Op: {workoutName}',
        workoutAssignedBodyWorkout: 'Nueva rutina asignada: {workoutName}',
        workoutAssignedBodyCoopWorkout: 'Nueva rutina Co-Op asignada: {workoutName}',
        workoutAssignedBodyAnon: 'Se asignó una nueva rutina',
        workoutAssignedBodyCoopAnon: 'Se asignó una nueva rutina Co-Op',
        subExpiringTitle: 'Suscripción por Expirar',
        subExpiringBodyNamed: 'La suscripción de {name} expira pronto',
        subExpiringBodyAnon: 'La suscripción de un cliente expira pronto',
        subExpiredTitle: 'Suscripción Expirada',
        subExpiredBodyNamed: 'La suscripción de {name} ha expirado',
        subExpiredBodyOwn: 'Tu suscripción premium ha expirado. Has vuelto al plan Starter.',
        subReminderTitle: 'Recordatorio de Suscripción',
        subReminderBody3Days: 'Tu suscripción vence en 3 días ({date}). ¡Renueva ahora para mantener tus beneficios!',
        subReminderBodyTomorrow: '¡Tu suscripción vence mañana! Renueva ahora para no perder las funciones premium.',
        subReminderBodyGeneric: 'Tu suscripción está por vencer. Renueva ahora para mantener tus beneficios.',
        blastTitle: 'Mensaje Masivo',
        messageTitle: 'Nuevo mensaje de {name}',
        messageTitleAnon: 'Nuevo mensaje',
        newTraineeTitle: 'Nuevo Cliente',
        newTraineeBodyNamed: '{name} se unió como nuevo cliente',
        newTraineeBodyAnon: 'Un nuevo cliente se unió',
        coachUnlinkedTitle: 'Coach desvinculado',
        coachUnlinkedBody: 'Ya no estás entrenando con {name}',
        coachUnlinkedBodyAnon: 'Tu coach se desvinculó',
        traineeUnlinkedTitle: 'Cliente desvinculado',
        traineeUnlinkedBody: '{name} ya no está en tu lista de clientes',
        traineeUnlinkedBodyAnon: 'Un cliente dejó tu lista',
        releaseNoteTitle: 'Novedades en Dupla',
        releaseNoteBody: 'La versión {version} ya está disponible. Abre Novedades para ver los cambios.',
        releaseNoteBodyAnon: 'Hay nuevas actualizaciones disponibles',
        subscriptionActivatedTitle: '¡Felicitaciones! Tu plan está activo',
        subscriptionActivatedBody: '¡Gracias por confiar en Dupla! Tu plan {tier} está activo hasta el {date}.',
        subscriptionActivatedBodyNoDate: '¡Gracias por confiar en Dupla! Tu plan {tier} ya está activo.',
        traineeSubscriptionActivatedTitle: '¡Mensualidad activada!',
        traineeSubscriptionActivatedBody: 'Tu mensualidad con {name} fue activada. Cierra el {date}.',
        traineeSubscriptionActivatedBodyNoDate: 'Tu mensualidad con {name} fue activada.',
    },
};

// {placeholder} interpolation
function fill(template, params) {
    return String(template).replace(/\{(\w+)\}/g, (_, key) => {
        const value = params[key];
        return value === undefined || value === null ? '' : String(value);
    });
}

function normalizeLanguage(language) {
    const code = String(language || DEFAULT_LANGUAGE).toLowerCase().slice(0, 2);
    return TEMPLATES[code] ? code : DEFAULT_LANGUAGE;
}

/**
 * Push copy is sent in the recipient's language, so dates are formatted here.
 * `YYYY-MM-DD` values are split by hand (never `new Date('YYYY-MM-DD')`, which
 * parses as UTC midnight and prints the previous day in western timezones) and
 * formatted in UTC so the day never drifts.
 */
function formatNotificationDate(value, language) {
    if (!value) return '';
    const text = String(value).trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    let year;
    let month;
    let day;
    if (match) {
        year = Number(match[1]);
        month = Number(match[2]);
        day = Number(match[3]);
    } else {
        const parsed = new Date(text);
        if (Number.isNaN(parsed.getTime())) return text;
        year = parsed.getFullYear();
        month = parsed.getMonth() + 1;
        day = parsed.getDate();
    }
    const date = new Date(Date.UTC(year, month - 1, day));
    if (Number.isNaN(date.getTime())) return text;
    const locale = normalizeLanguage(language) === 'en' ? 'en-US' : 'es-ES';
    return new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
    }).format(date);
}

/**
 * Rows created before the i18n change (and blast messages) store plain text;
 * everything else stores `JSON.stringify(params)`. Both shapes are accepted.
 */
function parseNotificationParams(value) {
    if (!value) return {};
    if (typeof value === 'object') return value;
    if (typeof value !== 'string') return {};
    const trimmed = value.trim();
    if (!trimmed.startsWith('{')) return {};
    try {
        const parsed = JSON.parse(trimmed);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

function isPlainText(value) {
    return typeof value === 'string' && value.trim().length > 0 && !value.trim().startsWith('{');
}

function buildNotificationText(type, params = {}, language = DEFAULT_LANGUAGE, fallback = {}) {
    const t = TEMPLATES[normalizeLanguage(language)];
    const p = params && typeof params === 'object' ? params : {};
    const key = String(type || '').toLowerCase();

    const rawTitle = isPlainText(fallback.title) ? fallback.title : '';
    const rawMessage = isPlainText(fallback.message) ? fallback.message : '';

    const reminderBody = () => {
        const days = Number(p.days);
        if (days === 3) {
            return p.date ? fill(t.subReminderBody3Days, p) : t.subReminderBody3Days.replace(/\s*\(\{date\}\)/, '');
        }
        if (days === 1) return t.subReminderBodyTomorrow;
        return t.subReminderBodyGeneric;
    };

    switch (key) {
        case 'workout_completed':
            return {
                title: t.workoutCompletedTitle,
                body: p.name && p.workoutName
                    ? fill(t.workoutCompletedBody, p)
                    : p.name ? fill(t.workoutCompletedBodyNamed, p) : t.workoutCompletedBodyAnon,
            };

        // A coach typed the session in for the trainee: the trainee is the one
        // being told, and the wording says the set log was not theirs.
        case 'workout_completed_by_coach':
            return {
                title: t.workoutCompletedByCoachTitle,
                body: p.name && p.workoutName
                    ? fill(t.workoutCompletedByCoachBody, p)
                    : p.name ? fill(t.workoutCompletedByCoachBodyNamed, p) : t.workoutCompletedByCoachBodyAnon,
            };

        case 'workout_assigned': {
            const coop = String(p.kind || '').toLowerCase() === 'coop' || /co-?op/i.test(rawTitle);
            const title = coop ? t.workoutAssignedTitleCoop : t.workoutAssignedTitle;
            if (p.name && p.workoutName) {
                return { title, body: fill(coop ? t.workoutAssignedBodyCoop : t.workoutAssignedBody, p) };
            }
            if (p.workoutName) {
                return { title, body: fill(coop ? t.workoutAssignedBodyCoopWorkout : t.workoutAssignedBodyWorkout, p) };
            }
            return { title, body: coop ? t.workoutAssignedBodyCoopAnon : t.workoutAssignedBodyAnon };
        }

        case 'subscription_expiring':
            return {
                title: t.subExpiringTitle,
                body: p.name ? fill(t.subExpiringBodyNamed, p) : t.subExpiringBodyAnon,
            };

        case 'subscription_expired':
            return {
                title: t.subExpiredTitle,
                body: p.name ? fill(t.subExpiredBodyNamed, p) : t.subExpiredBodyOwn,
            };

        case 'subscription_reminder':
            return { title: t.subReminderTitle, body: reminderBody() };

        case 'direct_message':
            return {
                title: p.name ? fill(t.messageTitle, p) : t.messageTitleAnon,
                body: p.preview || p.message || rawMessage,
            };

        case 'blast':
            return { title: rawTitle || t.blastTitle, body: rawMessage || p.message || p.body || '' };

        case 'new_trainee':
            return {
                title: t.newTraineeTitle,
                body: p.name ? fill(t.newTraineeBodyNamed, p) : t.newTraineeBodyAnon,
            };

        case 'coach_unlinked':
            return {
                title: t.coachUnlinkedTitle,
                body: p.name ? fill(t.coachUnlinkedBody, p) : t.coachUnlinkedBodyAnon,
            };

        case 'trainee_unlinked':
            return {
                title: t.traineeUnlinkedTitle,
                body: p.name ? fill(t.traineeUnlinkedBody, p) : t.traineeUnlinkedBodyAnon,
            };

        case 'release_note':
            // The note body itself lives in Settings; the notification is only
            // the pointer, so it stays short.
            return {
                title: t.releaseNoteTitle,
                body: p.version ? fill(t.releaseNoteBody, p) : t.releaseNoteBodyAnon,
            };

        // Coach plan (re)activated by an admin: also the row the dashboard
        // celebration popup reads, so it is only created for a genuine new period.
        case 'subscription_activated': {
            const date = formatNotificationDate(p.date, language);
            return {
                title: t.subscriptionActivatedTitle,
                body: date
                    ? fill(t.subscriptionActivatedBody, { ...p, date })
                    : fill(t.subscriptionActivatedBodyNoDate, p),
            };
        }

        // Coach confirmed the monthly payment for a trainee. `name` is the coach
        // and `date` the period's closing date.
        case 'trainee_subscription_activated': {
            const date = formatNotificationDate(p.date, language);
            return {
                title: t.traineeSubscriptionActivatedTitle,
                body: date
                    ? fill(t.traineeSubscriptionActivatedBody, { ...p, date })
                    : fill(t.traineeSubscriptionActivatedBodyNoDate, p),
            };
        }

        default:
            return {
                title: rawTitle || key || t.fallbackTitle,
                body: rawMessage || Object.values(p).join(' — '),
            };
    }
}

module.exports = {
    buildNotificationText,
    parseNotificationParams,
    normalizeLanguage,
    DEFAULT_LANGUAGE,
};
