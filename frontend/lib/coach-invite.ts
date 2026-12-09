// frontend/lib/coach-invite.ts
//
// Helpers for the coach invite links (/join/<code> → /register?coach=<code>).
// Kept apart from the Win-Win referral code helpers on purpose: that one is
// the coach→coach commission program, this one only links a trainee account.

import { API_URL, getToken, getUserInfo, setAuth } from "./api"

export interface CoachInvitePreview {
  valid: boolean
  reason?: "not_found" | "revoked" | "expired" | "exhausted" | string
  message?: string
  code?: string
  coachId?: number
  coachName?: string
  slotsAvailable?: number | null
  maxTrainees?: number | null
  tier?: string | null
}

export interface CoachInvite {
  code: string
  url: string
  uses: number
  maxUses: number | null
  expiresAt: string | null
  createdAt?: string
  tier?: string
  maxTrainees?: number
  currentCount?: number
  slotsAvailable?: number
}

/** Reads ?coach=CODE (also accepts ?invite= / ?code=) from a search string or the current URL. */
export function readInviteCode(search?: string): string | null {
  const query = search ?? (typeof window !== "undefined" ? window.location.search : "")
  if (!query) return null
  const params = new URLSearchParams(query)
  const code = params.get("coach") ?? params.get("invite") ?? params.get("coachInvite")
  return code ? code.trim().toUpperCase() : null
}

/** Public preview of an invite code (coach name + free slots). Never throws on invalid codes. */
export async function fetchInvitePreview(code: string): Promise<CoachInvitePreview> {
  const res = await fetch(`${API_URL}/coach-invites/${encodeURIComponent(code)}`)
  const data = await res.json().catch(() => ({ valid: false, reason: "not_found" }))
  if (!res.ok) {
    throw new Error((data as CoachInvitePreview)?.message ?? "Could not load this invite link.")
  }
  return data as CoachInvitePreview
}

/** Links the logged-in account to the coach behind the code. */
export interface CoachInviteApplyResult {
  success: boolean
  coachId?: number
  coachName?: string
  message?: string
}

/**
 * Failure shape of POST /coach-invites/apply: the API serializes CoachLinkError
 * as `{ error, code, message, ...meta }`, and the `code`/`coachId` pair is what
 * tells "already linked to *this* coach" (harmless, the invite was reopened)
 * apart from "already linked to *another* coach" (a real error).
 */
export interface CoachInviteApplyError extends Error {
  code?: string
  coachId?: number
}

/**
 * Links the account to the coach. Unlike `apiFetch`, the thrown error keeps the
 * API `code`/`coachId`, which `/join/<code>` needs to treat a repeat visit as
 * success instead of a red "already assigned" dead end.
 */
export async function applyInviteCode(code: string): Promise<CoachInviteApplyResult> {
  const token = getToken()
  const res = await fetch(`${API_URL}/coach-invites/apply`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ code }),
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const payload = data as CoachInviteApplyError & { message?: string }
    const err = new Error(payload?.message ?? "Could not apply this invite code.") as CoachInviteApplyError
    err.code = payload?.code
    err.coachId = payload?.coachId
    throw err
  }

  const result = data as CoachInviteApplyResult

  // Login/registration cache the session *before* the invite is applied, so the
  // stored `coachId` would stay stale (null) until the next sign-in. Keep it in
  // sync: the dashboard and the /join fast path read it from localStorage.
  if (token && result?.coachId != null) {
    const user = getUserInfo()
    if (user) {
      setAuth(token, {
        ...user,
        coachId: result.coachId,
        coachName: result.coachName ?? null,
        assigned_coach: result.coachName ?? null,
      })
    }
  }

  return result
}
