"use client"

import { useState, useEffect } from "react"
import { apiFetch, API_URL } from "@/lib/api"
import { Loader2, Search, Eye, Lock, Unlock, Trash2, ShieldAlert, ArrowLeft, Crown } from "lucide-react"
import { format } from "date-fns"
import { es } from "date-fns/locale"
import { cn } from "@/lib/utils"

interface ApiUser {
  id: number
  name: string
  email: string
  role: string
  status: string
  subscriptionTier?: string
  createdAt: string
}

interface UserDetails extends ApiUser {
  age?: number
  sex?: string
  phone?: string
  gym?: string
  profile_pic_url?: string
  notes?: string
  subscriptionStartDate?: string
  traineeCount?: number
  trainees?: { id: number; name: string; email: string }[]
  assignedCoach?: { name: string; email: string }
}

const planColors: Record<string, { bg: string; color: string }> = {
  starter: { bg: "rgba(136,136,136,0.15)", color: "#888888" },
  bronze: { bg: "rgba(205,127,50,0.15)", color: "#cd7f32" },
  silver: { bg: "rgba(192,192,192,0.15)", color: "#c0c0c0" },
  gold: { bg: "rgba(255,215,0,0.15)", color: "#ffd700" },
}

const tierLabels: Record<string, string> = {
  starter: "Inicial",
  bronze: "Bronce",
  silver: "Plata",
  gold: "Oro",
}

function tierLabel(tier?: string) {
  if (!tier) return "Inicial"
  return tierLabels[tier.toLowerCase()] ?? tier
}

const roleLabels: Record<string, string> = {
  coach: "Entrenador",
  trainee: "Cliente",
  admin: "Admin",
}

function roleLabel(role?: string) {
  if (!role) return "—"
  return roleLabels[role.toLowerCase()] ?? role
}

const statusLabels: Record<string, string> = {
  active: "Activo",
  blocked: "Bloqueado",
}

function statusLabel(status?: string) {
  if (!status) return "—"
  return statusLabels[status.toLowerCase()] ?? status
}

export function AdminUsersView() {
  const [users, setUsers] = useState<ApiUser[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")

  // Detail View State
  const [selectedUser, setSelectedUser] = useState<number | null>(null)
  const [details, setDetails] = useState<UserDetails | null>(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  
  // Edit Plan State
  const [editingPlan, setEditingPlan] = useState(false)
  const [newPlan, setNewPlan] = useState("starter")
  const [isComped, setIsComped] = useState(false)
  const [actionLoading, setActionLoading] = useState(false)

  const fetchUsers = async () => {
    try {
      const data = await apiFetch<{ users: ApiUser[] }>("/admin/users")
      setUsers(data.users || [])
    } catch (err) {
      console.error("Failed to fetch users", err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchUsers()
  }, [])

  const handleViewDetails = async (userId: number) => {
    setSelectedUser(userId)
    setDetailsLoading(true)
    setEditingPlan(false)
    try {
      const data = await apiFetch<{ user: UserDetails }>(`/admin/users/${userId}/details`)
      setDetails(data.user)
      setNewPlan(data.user.subscriptionTier?.toLowerCase() || "starter")
      setIsComped((data.user as any).isComped ?? false)
    } catch (err: any) {
      alert(err.message || "No se pudieron cargar los detalles del usuario")
      setSelectedUser(null)
    } finally {
      setDetailsLoading(false)
    }
  }

  const handleBlockToggle = async (userId: number, currentStatus: string) => {
    const newStatus = currentStatus === "blocked" ? "active" : "blocked"
    const action = currentStatus === "blocked" ? "desbloquear" : "bloquear"
    if (!window.confirm(`¿Seguro que quieres ${action} a este usuario?`)) return

    setActionLoading(true)
    try {
      await apiFetch(`/admin/users/${userId}/block`, {
        method: "PATCH",
        body: JSON.stringify({ status: newStatus }),
      })
      await fetchUsers()
      if (selectedUser === userId && details) {
        setDetails({ ...details, status: newStatus })
      }
    } catch (err: any) {
      alert(err.message || `No se pudo ${action} al usuario`)
    } finally {
      setActionLoading(false)
    }
  }

  const handleDeleteUser = async (userId: number) => {
    if (!window.confirm("ADVERTENCIA: ¿Seguro que quieres ELIMINAR por completo a este usuario? ¡Esta acción no se puede deshacer!")) return

    setActionLoading(true)
    try {
      await apiFetch(`/admin/users/${userId}`, { method: "DELETE" })
      await fetchUsers()
      if (selectedUser === userId) {
        setSelectedUser(null)
        setDetails(null)
      }
    } catch (err: any) {
      alert(err.message || "No se pudo eliminar al usuario")
    } finally {
      setActionLoading(false)
    }
  }

  const handleUpdatePlan = async () => {
    if (!selectedUser) return
    setActionLoading(true)
    try {
      await apiFetch(`/admin/users/${selectedUser}/subscription`, {
        method: "PATCH",
        body: JSON.stringify({ tier: newPlan, status: "active", isComped }),
      })
      alert(isComped ? "Suscripción de cortesía otorgada (no se registró ingreso)." : "¡Suscripción actualizada y pago registrado!")
      setEditingPlan(false)
      handleViewDetails(selectedUser)
      fetchUsers()
    } catch (err: any) {
      alert(err.message || "No se pudo actualizar el plan")
    } finally {
      setActionLoading(false)
    }
  }

  const filteredUsers = users.filter((u) =>
    u.name.toLowerCase().includes(search.toLowerCase()) ||
    u.email.toLowerCase().includes(search.toLowerCase())
  )

  if (loading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#00ff88]" />
      </div>
    )
  }

  // --- DETAIL VIEW ---
  if (selectedUser) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <button
            onClick={() => { setSelectedUser(null); setDetails(null) }}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161b22] text-[#888888] transition-colors hover:bg-white/[0.05] hover:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h2 className="text-2xl font-bold text-white">Detalles del usuario</h2>
            <p className="text-sm text-[#888888]">Administra la información de la cuenta y las suscripciones</p>
          </div>
        </div>

        {detailsLoading || !details ? (
          <div className="flex min-h-[300px] items-center justify-center rounded-2xl border border-white/[0.08] bg-[#161b22]">
            <Loader2 className="h-8 w-8 animate-spin text-[#00ff88]" />
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-3">
            {/* Left Column: Profile Card */}
            <div className="space-y-6 lg:col-span-1">
              <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6 text-center">
                <div className="mx-auto mb-4 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-4 border-[#0a0a0f] bg-[#00ff88]/10 text-3xl font-bold text-[#00ff88]">
                  {details.profile_pic_url ? (
                    <img src={`${API_URL.replace("/api/v1", "")}${details.profile_pic_url}`} alt="Profile" className="h-full w-full object-cover" />
                  ) : (
                    details.name.charAt(0).toUpperCase()
                  )}
                </div>
                <h3 className="text-xl font-bold text-white">{details.name}</h3>
                <p className="text-sm text-[#888888]">{details.email}</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <span className="rounded-full bg-[#00ffff]/10 px-3 py-1 text-xs font-bold uppercase text-[#00ffff]">
                    {roleLabel(details.role)}
                  </span>
                  <span className={cn(
                    "rounded-full px-3 py-1 text-xs font-bold uppercase",
                    details.status === "active" ? "bg-[#00ff88]/10 text-[#00ff88]" : "bg-[#ff4444]/10 text-[#ff4444]"
                  )}>
                    {statusLabel(details.status)}
                  </span>
                </div>
              </div>

              {/* Danger Zone */}
              <div className="rounded-2xl border border-[#ff4444]/20 bg-[#ff4444]/5 p-6">
                <h4 className="mb-4 flex items-center gap-2 font-bold text-[#ff4444]">
                  <ShieldAlert className="h-5 w-5" /> Zona de peligro
                </h4>
                <div className="space-y-3">
                  <button
                    onClick={() => handleBlockToggle(details.id, details.status)}
                    disabled={actionLoading}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#ff4444]/30 bg-transparent px-4 py-2 text-sm font-bold text-[#ff4444] transition-colors hover:bg-[#ff4444]/10 disabled:opacity-50"
                  >
                    {details.status === "blocked" ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                    {details.status === "blocked" ? "Desbloquear usuario" : "Bloquear usuario"}
                  </button>
                  <button
                    onClick={() => handleDeleteUser(details.id)}
                    disabled={actionLoading}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#ff4444] px-4 py-2 text-sm font-bold text-black transition-colors hover:bg-[#ff4444]/90 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    Eliminar cuenta
                  </button>
                </div>
              </div>
            </div>

            {/* Right Column: Details & Plan */}
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6">
                <h4 className="mb-4 text-lg font-bold text-white">Información personal</h4>
                <div className="grid gap-y-4 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium text-[#555555] uppercase tracking-wider">Edad</p>
                    <p className="font-medium text-white">{details.age || "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-[#555555] uppercase tracking-wider">Sexo</p>
                    <p className="font-medium text-white capitalize">{details.sex || "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-[#555555] uppercase tracking-wider">Teléfono</p>
                    <p className="font-medium text-white">{details.phone || "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-[#555555] uppercase tracking-wider">Gimnasio</p>
                    <p className="font-medium text-white">{details.gym || "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-[#555555] uppercase tracking-wider">Se unió</p>
                    <p className="font-medium text-white">{format(new Date(details.createdAt), "d MMM yyyy", { locale: es })}</p>
                  </div>
                </div>
                {details.notes && (
                  <div className="mt-4 rounded-xl bg-[#0a0a0f] p-4">
                    <p className="text-xs font-medium text-[#555555] uppercase tracking-wider mb-2">Notas</p>
                    <p className="text-sm text-white">{details.notes}</p>
                  </div>
                )}
              </div>

              {/* Coach Specific: Subscription & Trainees */}
              {details.role.toLowerCase() === "coach" && (
                <>
                  <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6">
                    <div className="mb-4 flex items-center justify-between">
                      <h4 className="flex items-center gap-2 text-lg font-bold text-white">
                        <Crown className="h-5 w-5 text-[#ffd700]" /> Suscripción
                      </h4>
                      {!editingPlan ? (
                        <button
                          onClick={() => setEditingPlan(true)}
                          className="text-sm font-medium text-[#00ffff] hover:underline"
                        >
                          Editar plan
                        </button>
                      ) : (
                        <button
                          onClick={() => setEditingPlan(false)}
                          className="text-sm font-medium text-[#888888] hover:text-white"
                        >
                          Cancelar edición
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-4">
                      {editingPlan ? (
                        <div className="flex w-full flex-col gap-3">
                          <div className="flex items-center gap-3">
                            <select
                              value={newPlan}
                              onChange={(e) => setNewPlan(e.target.value)}
                              className="flex-1 rounded-xl border border-white/[0.08] bg-[#0a0a0f] px-4 py-2 text-white focus:border-[#00ffff]/50 focus:outline-none"
                            >
                              <option value="starter">INICIAL</option>
                              <option value="bronze">BRONCE</option>
                              <option value="silver">PLATA</option>
                              <option value="gold">ORO</option>
                            </select>
                            <button
                              onClick={handleUpdatePlan}
                              disabled={actionLoading}
                              className="rounded-xl bg-[#00ff88] px-4 py-2 font-bold text-black transition-colors hover:bg-[#00e57a] disabled:opacity-50"
                            >
                              {actionLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : "Guardar"}
                            </button>
                          </div>
                          {/* Comped Toggle */}
                          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#ffd700]/20 bg-[#ffd700]/5 px-4 py-2">
                            <input
                              type="checkbox"
                              checked={isComped}
                              onChange={(e) => setIsComped(e.target.checked)}
                              className="h-4 w-4 accent-[#ffd700]"
                            />
                            <div>
                              <p className="text-sm font-bold text-[#ffd700]">Suscripción de cortesía</p>
                              <p className="text-xs text-[#888888]">No se registrará ningún pago ni comisión por referido</p>
                            </div>
                          </label>
                        </div>
                      ) : (
                        <div className="flex w-full items-center justify-between rounded-xl bg-[#0a0a0f] px-4 py-3">
                          <span
                            className="rounded px-2 py-1 text-sm font-bold uppercase tracking-wider"
                            style={{
                              backgroundColor: planColors[details.subscriptionTier?.toLowerCase() || "starter"]?.bg,
                              color: planColors[details.subscriptionTier?.toLowerCase() || "starter"]?.color,
                            }}
                          >
                            {tierLabel(details.subscriptionTier)}
                          </span>
                          <span className="text-sm text-[#888888]">
                            Activado: {details.subscriptionStartDate ? format(new Date(details.subscriptionStartDate), "d MMM yyyy", { locale: es }) : "N/D"}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6">
                    <h4 className="mb-4 text-lg font-bold text-white">Clientes asignados ({details.traineeCount || 0})</h4>
                    <div className="space-y-2">
                      {details.trainees && details.trainees.length > 0 ? (
                        details.trainees.map(tr => (
                          <div key={tr.id} className="flex items-center justify-between rounded-xl bg-[#0a0a0f] px-4 py-3">
                            <span className="font-medium text-white">{tr.name}</span>
                            <span className="text-sm text-[#888888]">{tr.email}</span>
                          </div>
                        ))
                      ) : (
                        <p className="text-center text-sm text-[#555555] py-4">Sin clientes asignados</p>
                      )}
                    </div>
                  </div>
                </>
              )}

              {/* Trainee Specific: Coach */}
              {details.role.toLowerCase() === "trainee" && details.assignedCoach && (
                <div className="rounded-2xl border border-white/[0.08] bg-[#161b22] p-6">
                  <h4 className="mb-4 text-lg font-bold text-white">Entrenador asignado</h4>
                  <div className="flex items-center justify-between rounded-xl bg-[#0a0a0f] px-4 py-3">
                    <span className="font-medium text-white">{details.assignedCoach.name}</span>
                    <span className="text-sm text-[#888888]">{details.assignedCoach.email}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  // --- MAIN LIST VIEW ---
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold text-white">Todos los usuarios ({users.length})</h2>
        <div className="relative w-64">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#555555]" />
          <input
            type="text"
            placeholder="Buscar usuarios..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-white/[0.08] bg-[#161b22] py-2 pl-9 pr-4 text-sm text-white placeholder:text-[#555555] focus:border-[#00ffff]/50 focus:outline-none"
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#161b22]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#0a0a0f]">
                <th className="px-6 py-4 font-bold text-[#888888] uppercase tracking-wider text-xs">ID</th>
                <th className="px-6 py-4 font-bold text-[#888888] uppercase tracking-wider text-xs">Usuario</th>
                <th className="px-6 py-4 font-bold text-[#888888] uppercase tracking-wider text-xs">Rol</th>
                <th className="px-6 py-4 font-bold text-[#888888] uppercase tracking-wider text-xs">Estado</th>
                <th className="px-6 py-4 font-bold text-[#888888] uppercase tracking-wider text-xs">Plan</th>
                <th className="px-6 py-4 font-bold text-[#888888] uppercase tracking-wider text-xs">Creado</th>
                <th className="px-6 py-4 font-bold text-[#888888] uppercase tracking-wider text-xs text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-[#555555]">
                    No se encontraron usuarios que coincidan con "{search}"
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => (
                  <tr key={user.id} className="transition-colors hover:bg-white/[0.02]">
                    <td className="px-6 py-4 text-[#555555]">#{user.id}</td>
                    <td className="px-6 py-4">
                      <div className="font-medium text-white">{user.name}</div>
                      <div className="text-xs text-[#888888]">{user.email}</div>
                    </td>
                    <td className="px-6 py-4">
                      <span className="rounded bg-white/5 px-2 py-1 text-xs font-bold uppercase text-[#aaa]">
                        {roleLabel(user.role)}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-1.5">
                        <div className={cn("h-2 w-2 rounded-full", user.status === "active" ? "bg-[#00ff88]" : "bg-[#ff4444]")} />
                        <span className="text-sm capitalize text-[#aaa]">{statusLabel(user.status)}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      {user.role.toLowerCase() === "coach" ? (
                        <span
                          className="rounded px-2 py-1 text-[10px] font-bold uppercase tracking-wider"
                          style={{
                            backgroundColor: planColors[user.subscriptionTier?.toLowerCase() || "starter"]?.bg,
                            color: planColors[user.subscriptionTier?.toLowerCase() || "starter"]?.color,
                          }}
                        >
                          {tierLabel(user.subscriptionTier)}
                        </span>
                      ) : (
                        <span className="text-[#555555]">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-[#888888]">
                      {format(new Date(user.createdAt), "d MMM yyyy", { locale: es })}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => handleViewDetails(user.id)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#00ffff]/10 text-[#00ffff] transition-colors hover:bg-[#00ffff]/20"
                          title="Ver detalles"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleBlockToggle(user.id, user.status)}
                          disabled={actionLoading}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] text-[#888888] transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-50"
                          title={user.status === "blocked" ? "Desbloquear" : "Bloquear"}
                        >
                          {user.status === "blocked" ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                        </button>
                        <button
                          onClick={() => handleDeleteUser(user.id)}
                          disabled={actionLoading}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ff4444]/10 text-[#ff4444] transition-colors hover:bg-[#ff4444]/20 disabled:opacity-50"
                          title="Eliminar usuario"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
