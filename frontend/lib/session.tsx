"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { apiFetch, getToken, getUserInfo, setAuth } from "@/lib/api"
import type { SessionUserLike } from "@/lib/subscription"

/**
 * How often an open dashboard asks the API whether the session changed
 * (plan renewed, subscription lapsed, coach linked, …).
 */
const POLL_MS = 60_000

/** Event-driven refreshes closer together than this are collapsed: browsers
 *  fire `visibilitychange`, `focus` and `pageshow` for the same restoration. */
const EVENT_GAP_MS = 15_000

export type SessionUser = SessionUserLike & Record<string, unknown>

interface SessionContextValue {
  user: SessionUser | null
  refresh: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue>({
  user: null,
  refresh: async () => {},
})

function readCachedUser(): SessionUser | null {
  return getUserInfo() as SessionUser | null
}

/**
 * Keeps the cached session (`localStorage.userInfo`) honest while the app is
 * open.
 *
 * Sign-in writes the session once and nothing used to rewrite it, so a renewal
 * or a lapse only showed up after a re-login. The provider revalidates
 * `GET /auth/me` (the same payload `login` returns) on mount, when the tab
 * becomes visible again, when the window regains focus, when a page is restored
 * from the back/forward cache (`pageshow`), when the network comes back and on
 * a minute poll — then updates storage and re-renders only if something
 * actually changed, so the dashboard tree picks up the new state without a
 * reload or a request storm.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null)
  const inFlight = useRef(false)
  const lastEventRefresh = useRef(0)

  const refresh = useCallback(async () => {
    if (inFlight.current) return
    const token = getToken()
    if (!token) return

    inFlight.current = true
    try {
      const data = await apiFetch<{ user?: SessionUser }>("/auth/me", { cache: "no-store" })
      const next = data?.user
      if (!next) return

      const current = readCachedUser()
      // The server builds the payload, so an unchanged answer serialises the
      // same way: skip the storage write and the re-render when it matches.
      if (current && JSON.stringify(current) === JSON.stringify(next)) {
        setUser((prev) => prev ?? current)
        return
      }
      setAuth(token, next)
      setUser(next)
    } catch {
      // Offline or the API is restarting: keep the cached session, next tick retries.
    } finally {
      inFlight.current = false
    }
  }, [])

  useEffect(() => {
    const cached = readCachedUser()
    if (cached) setUser(cached)
    if (!getToken()) return

    lastEventRefresh.current = Date.now()
    void refresh()

    let cancelled = false
    const handleEvent = () => {
      if (cancelled) return
      if (document.visibilityState !== "visible") return
      const now = Date.now()
      if (now - lastEventRefresh.current < EVENT_GAP_MS) return
      lastEventRefresh.current = now
      void refresh()
    }

    const interval = window.setInterval(handleEvent, POLL_MS)
    document.addEventListener("visibilitychange", handleEvent)
    window.addEventListener("focus", handleEvent)
    window.addEventListener("pageshow", handleEvent)
    window.addEventListener("online", handleEvent)

    return () => {
      cancelled = true
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", handleEvent)
      window.removeEventListener("focus", handleEvent)
      window.removeEventListener("pageshow", handleEvent)
      window.removeEventListener("online", handleEvent)
    }
  }, [refresh])

  const value = useMemo(() => ({ user, refresh }), [user, refresh])

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  return useContext(SessionContext)
}
