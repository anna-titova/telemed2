"use client"

import { useEffect, useState } from "react"
import { useDoctorStore } from "@/stores/doctor-store"
import { useDoctorAppointmentStore } from "@/stores/doctor-appointments-store"
import { Button } from "@/components/ui/button"
import { CalendarX, Calendar, Clock, User as UserIcon, MessageSquare, LogOut, CheckCircle2 } from "lucide-react"
import Link from "next/link"
import type { ApiDoctor, ApiAppointment } from "@/lib/api/types"
import { formatDate, getStatusLabel, getStatusColor, getUpcomingAppointment } from "@/lib/utils/date"
import { AppointmentCountdownBanner } from "@/components/appointment-countdown-banner"
import { cn } from "@/lib/utils"

interface LkMedContentProps {
  initialDoctor: ApiDoctor
  initialAppointments: ApiAppointment[]
}

export function LkMedContent({ initialDoctor, initialAppointments }: LkMedContentProps) {
  const { doctor: storeDoctor, setDoctor, logout } = useDoctorStore()
  const {
    appointments: storeAppointments,
    fetched: apptFetched,
    setAppointments,
  } = useDoctorAppointmentStore()

  const doctor = storeDoctor || initialDoctor
  const appointments = apptFetched ? storeAppointments : initialAppointments
  const upcomingAppointment = getUpcomingAppointment(appointments)
  
  const [filter, setFilter] = useState<'active' | 'completed'>('active')
  
  const activeAppointments = appointments.filter(a => a.status === 'confirmed')
  const completedAppointments = appointments.filter(a => a.status === 'completed')
  const filteredAppointments = filter === 'active' ? activeAppointments : completedAppointments

  // Sync doctor from server to store
  useEffect(() => {
    if (!storeDoctor && initialDoctor) {
      setDoctor(initialDoctor)
    }
  }, [storeDoctor, initialDoctor, setDoctor])

  // Sync appointments from server to store
  useEffect(() => {
    if (!apptFetched && initialAppointments.length > 0) {
      setAppointments(initialAppointments)
    } else if (!apptFetched) {
      setAppointments([])
    }
  }, [apptFetched, initialAppointments, setAppointments])

  return (
    <div className="flex-1">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-8 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">Кабинет врача</p>
            <h1 className="text-2xl font-semibold text-foreground mt-1">
              {doctor.name || doctor.email}
            </h1>
            <p className="text-muted-foreground mt-1">{doctor.email}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="gap-2" asChild>
              <Link href="/lk-med/chat">
                <MessageSquare className="w-4 h-4" />
                <span>Сообщения</span>
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              onClick={() => logout()}
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Выйти</span>
            </Button>
          </div>
        </div>

        {/* Upcoming appointment countdown */}
        {upcomingAppointment && (
          <AppointmentCountdownBanner
            appointment={upcomingAppointment}
            variant="hero"
            chatHref={`/lk-med/chat?appointment=${upcomingAppointment.id}`}
            className="mb-8"
          />
        )}

        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-foreground">
            Мои консультации
          </h2>
          
          {/* Filter tabs */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-muted">
            <button
              onClick={() => setFilter('active')}
              className={cn(
                "px-3 py-1.5 text-sm font-medium rounded-md transition-colors",
                filter === 'active' 
                  ? "bg-background text-foreground shadow-sm" 
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Активные
              {activeAppointments.length > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 text-xs rounded-full bg-green-100 text-green-700">
                  {activeAppointments.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setFilter('completed')}
              className={cn(
                "px-3 py-1.5 text-sm font-medium rounded-md transition-colors",
                filter === 'completed' 
                  ? "bg-background text-foreground shadow-sm" 
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Завершенные
              {completedAppointments.length > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 text-xs rounded-full bg-muted-foreground/20 text-muted-foreground">
                  {completedAppointments.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {filteredAppointments.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 flex flex-col items-center justify-center text-center gap-4">
            <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center">
              {filter === 'active' ? (
                <CalendarX className="w-7 h-7 text-muted-foreground" />
              ) : (
                <CheckCircle2 className="w-7 h-7 text-muted-foreground" />
              )}
            </div>
            <div>
              <p className="text-lg font-medium text-foreground">
                {filter === 'active' ? 'Нет активных консультаций' : 'Нет завершенных консультаций'}
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {filter === 'active' 
                  ? 'Новые консультации появятся здесь, когда пациенты запишутся к вам'
                  : 'Завершенные консультации будут отображаться здесь'
                }
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {filteredAppointments.map((appt) => (
              <div
                key={appt.id}
                className="rounded-xl border border-border bg-card p-5 flex flex-col sm:flex-row sm:items-center gap-4"
              >
                <div className="flex-1 flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <UserIcon className="w-4 h-4 text-primary" />
                    <span className="font-semibold text-foreground">
                      {appt.userName || "Пациент"}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      {formatDate(appt.date)}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {appt.time}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <div className="flex items-center gap-3">
                    {appt.price != null && (
                      <span className="text-lg font-bold text-foreground">
                        {appt.price.toLocaleString("ru-RU")} ₽
                      </span>
                    )}
                    <span
                      className={`text-xs font-medium px-2.5 py-1 rounded-full ${getStatusColor(appt.status)}`}
                    >
                      {getStatusLabel(appt.status)}
                    </span>
                  </div>
                  <Link
                    href={`/lk-med/chat?appointment=${appt.id}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border bg-card text-foreground hover:bg-secondary transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {appt.status === "confirmed" ? 'Написать' : 'Посмотреть'}
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
