"use client"

import { useState, useRef, useEffect } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Mail } from "lucide-react"
import { useT } from "@/lib/i18n"
import { setAuth, API_URL } from "@/lib/api"
import { applyInviteCode } from "@/lib/coach-invite"

export default function VerifyEmailPage() {
  const { t } = useT()
  const router = useRouter()

  const [pins, setPins] = useState(["", "", "", "", "", ""])
  const [email, setEmail] = useState("")
  const [coachCode, setCoachCode] = useState("")
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [resent, setResent] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState(false)
  const inputs = useRef<(HTMLInputElement | null)[]>([])

  // /register and /login hand over the account email (?email=) and, when the
  // coach invite could not be consumed yet, the invite code (?coach=). Read them
  // from location instead of useSearchParams to avoid the <Suspense> requirement
  // (same approach as /reset-password and lib/coach-invite.ts).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const fromQuery = params.get("email")
    if (fromQuery) setEmail(fromQuery.trim())
    const coach = params.get("coach") ?? params.get("invite") ?? params.get("coachInvite")
    if (coach) setCoachCode(coach.trim().toUpperCase())
  }, [])

  const handleChange = (index: number, value: string) => {
    if (!/^\d*$/.test(value)) return
    const newPins = [...pins]
    newPins[index] = value.slice(-1)
    setPins(newPins)
    if (value && index < 5) inputs.current[index + 1]?.focus()
  }

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === "Backspace" && !pins[index] && index > 0) {
      inputs.current[index - 1]?.focus()
    }
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault()
    const text = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6)
    const newPins = [...pins]
    text.split("").forEach((char, i) => { if (i < 6) newPins[i] = char })
    setPins(newPins)
    inputs.current[Math.min(text.length, 5)]?.focus()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const pin = pins.join("")
    const cleanEmail = email.trim()
    if (!cleanEmail) { setError(t("verifyEmailPage.errorEmail")); return }
    if (pin.length < 6) { setError(t("verifyEmailPage.errorPinComplete")); return }

    setError("")
    setLoading(true)
    try {
      const res = await fetch(`${API_URL}/auth/verify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, pin }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message ?? t("verifyEmailPage.errorGeneric"))

      // Auto-login: the API signs the user in as part of the verification.
      if (data.token && data.user) {
        setAuth(data.token, data.user)
        if (coachCode) {
          try {
            await applyInviteCode(coachCode)
          } catch (err) {
            // Never block the sign-in because of the invite (already linked, etc.)
            console.warn("Could not link coach invite:", err)
          }
        }
        if (data.user?.role?.toLowerCase() === "admin") {
          router.push("/admin")
        } else {
          router.push("/dashboard")
        }
        return
      }

      // Older API responses only carried a message: fall back to the login page.
      setSuccess(true)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("verifyEmailPage.errorGeneric"))
    } finally {
      setLoading(false)
    }
  }

  const handleResend = async () => {
    const cleanEmail = email.trim()
    if (!cleanEmail) { setError(t("verifyEmailPage.errorEmail")); return }
    setError("")
    setResending(true)
    try {
      const res = await fetch(`${API_URL}/auth/resend-pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message ?? t("verifyEmailPage.errorGeneric"))
      setResent(true)
      setTimeout(() => setResent(false), 3000)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t("verifyEmailPage.errorGeneric"))
    } finally {
      setResending(false)
    }
  }

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "12px 16px",
    background: "rgba(255,255,255,0.04)",
    border: "1px solid rgba(255,255,255,0.10)",
    borderRadius: "10px",
    color: "#EDF2F7",
    fontSize: "15px",
    outline: "none",
    transition: "border-color 0.2s ease, background 0.2s ease",
    fontFamily: "'Inter', -apple-system, sans-serif",
  }

  const onFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    e.currentTarget.style.borderColor = "#00C4FF"
    e.currentTarget.style.background = "rgba(0,196,255,0.04)"
  }

  const onBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    e.currentTarget.style.borderColor = "rgba(255,255,255,0.10)"
    e.currentTarget.style.background = "rgba(255,255,255,0.04)"
  }

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: "12px",
    fontWeight: "600",
    color: "#8892A4",
    marginBottom: "6px",
    letterSpacing: "0.5px",
    textTransform: "uppercase",
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#07090F",
        padding: "20px 20px 60px",
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      <div
        style={{
          position: "fixed",
          top: "30%",
          left: "50%",
          transform: "translate(-50%,-50%)",
          width: "600px",
          height: "600px",
          background: "radial-gradient(circle, rgba(0,196,255,0.07) 0%, transparent 65%)",
          pointerEvents: "none",
          borderRadius: "50%",
        }}
      />

      <div style={{ width: "100%", maxWidth: "420px", position: "relative", zIndex: 1 }}>
        <div style={{ textAlign: "center", marginBottom: "36px" }}>
          <div
            style={{
              width: "56px",
              height: "56px",
              margin: "0 auto 16px",
              background: "linear-gradient(135deg, #00C4FF, #8B5CF6)",
              borderRadius: "16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 8px 24px rgba(0,196,255,0.22)",
            }}
          >
            <img src="/icon.png" alt="Dupla" style={{ width: "34px", height: "34px", objectFit: "contain" }} />
          </div>
          <h2 style={{ color: "#EDF2F7", fontSize: "22px", fontWeight: "900", letterSpacing: "3px", margin: "0 0 6px" }}>
            {t("verifyEmailPage.title")}
          </h2>
          <p style={{ color: "#8892A4", fontSize: "14px", margin: 0, fontWeight: "500" }}>
            {t("verifyEmailPage.subtitle")}
          </p>
        </div>

        <div
          style={{
            background: "rgba(255,255,255,0.03)",
            backdropFilter: "blur(20px)",
            WebkitBackdropFilter: "blur(20px)",
            border: "1px solid rgba(255,255,255,0.08)",
            borderRadius: "20px",
            padding: "32px",
            boxShadow: "0 24px 64px rgba(0,0,0,0.5)",
          }}
        >
          {success ? (
            <div style={{ textAlign: "center", display: "flex", flexDirection: "column", gap: "16px" }}>
              <div
                style={{
                  width: "64px",
                  height: "64px",
                  margin: "0 auto",
                  borderRadius: "50%",
                  background: "rgba(0,196,255,0.1)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "24px",
                }}
              >
                ✅
              </div>
              <p style={{ fontWeight: "700", color: "#EDF2F7", fontSize: "18px", margin: 0 }}>
                {t("verifyEmailPage.successTitle")}
              </p>
              <p style={{ color: "#8892A4", fontSize: "14px", lineHeight: "1.5", margin: 0 }}>
                {t("verifyEmailPage.successDesc")}
              </p>
              <Link
                href="/login"
                style={{
                  background: "linear-gradient(135deg, #00C4FF 0%, #8B5CF6 100%)",
                  color: "#fff",
                  fontWeight: "700",
                  padding: "13px",
                  borderRadius: "10px",
                  textDecoration: "none",
                  fontSize: "15px",
                  marginTop: "8px",
                  boxShadow: "0 4px 16px rgba(0,196,255,0.25)",
                }}
              >
                {t("verifyEmailPage.backToLogin")}
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
              {error && (
                <div
                  style={{
                    background: "rgba(239,68,68,0.08)",
                    border: "1px solid rgba(239,68,68,0.25)",
                    color: "#F87171",
                    padding: "10px 14px",
                    borderRadius: "10px",
                    fontSize: "13px",
                    lineHeight: "1.5",
                  }}
                >
                  {error}
                </div>
              )}

              <div style={{ display: "flex", alignItems: "flex-start", gap: "10px", background: "rgba(0,196,255,0.06)", border: "1px solid rgba(0,196,255,0.2)", borderRadius: "12px", padding: "12px 14px" }}>
                <Mail size={18} style={{ color: "#00C4FF", flexShrink: 0, marginTop: "2px" }} />
                <p style={{ color: "#8892A4", fontSize: "13px", lineHeight: "1.5", margin: 0 }}>
                  {t("verifyEmailPage.info")}
                </p>
              </div>

              <div>
                <label style={labelStyle}>{t("verifyEmailPage.emailLabel")}</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setError("") }}
                  required
                  placeholder={t("verifyEmailPage.emailPlaceholder")}
                  style={inputStyle}
                  onFocus={onFocus}
                  onBlur={onBlur}
                  autoComplete="email"
                />
              </div>

              <div>
                <label style={{ ...labelStyle, textAlign: "center", marginBottom: "12px" }}>
                  {t("verifyEmailPage.pinLabel")}
                </label>
                <div style={{ display: "flex", justifyContent: "center", gap: "10px" }} onPaste={handlePaste}>
                  {pins.map((pin, index) => (
                    <input
                      key={index}
                      ref={(el) => { inputs.current[index] = el }}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={pin}
                      onChange={(e) => handleChange(index, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(index, e)}
                      style={{
                        width: "48px",
                        height: "56px",
                        background: "rgba(255,255,255,0.04)",
                        border: `1px solid ${pin ? "#00C4FF" : "rgba(255,255,255,0.10)"}`,
                        borderRadius: "12px",
                        color: "#EDF2F7",
                        fontSize: "20px",
                        fontWeight: "700",
                        textAlign: "center",
                        outline: "none",
                        transition: "all 0.2s ease",
                        boxShadow: pin ? "0 0 12px rgba(0,196,255,0.15)" : "none",
                      }}
                    />
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                style={{
                  background: "linear-gradient(135deg, #00C4FF 0%, #8B5CF6 100%)",
                  color: "#fff",
                  fontWeight: "700",
                  padding: "13px",
                  borderRadius: "10px",
                  border: "none",
                  fontSize: "15px",
                  cursor: loading ? "wait" : "pointer",
                  marginTop: "6px",
                  transition: "opacity 0.2s, transform 0.2s",
                  letterSpacing: "0.5px",
                  boxShadow: "0 4px 16px rgba(0,196,255,0.25)",
                  opacity: loading ? 0.7 : 1,
                  fontFamily: "'Inter', -apple-system, sans-serif",
                }}
              >
                {loading ? t("verifyEmailPage.verifying") : t("verifyEmailPage.submit")}
              </button>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "4px", marginTop: "2px" }}>
                <span style={{ fontSize: "13px", color: "#8892A4" }}>{t("verifyEmailPage.didNotReceive")}</span>
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    color: "#00C4FF",
                    fontSize: "13px",
                    fontWeight: "600",
                    cursor: resending ? "wait" : "pointer",
                    fontFamily: "'Inter', -apple-system, sans-serif",
                    opacity: resending ? 0.6 : 1,
                  }}
                >
                  {resending ? t("verifyEmailPage.resending") : resent ? t("verifyEmailPage.resent") : t("verifyEmailPage.resend")}
                </button>
              </div>
            </form>
          )}
        </div>

        <div style={{ textAlign: "center", marginTop: "20px" }}>
          <Link
            href="/login"
            style={{
              textDecoration: "none",
              color: "#8892A4",
              fontWeight: "500",
              fontSize: "14px",
              cursor: "pointer",
              transition: "color 0.2s",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#EDF2F7")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "#8892A4")}
          >
            {t("verifyEmailPage.backToLogin")}
          </Link>
        </div>
      </div>
    </div>
  )
}