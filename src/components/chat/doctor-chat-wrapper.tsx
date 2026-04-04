'use client'

import { ChatPage } from './chat-page'
import { useDoctorAppointmentStore } from '@/stores/doctor-appointments-store'
import type { ApiAppointment } from '@/lib/api/types'

interface DoctorChatWrapperProps {
  appointments: ApiAppointment[]
  doctorId: number
  initialAppointmentId: number | null
}

export function DoctorChatWrapper({
  appointments,
  doctorId,
  initialAppointmentId,
}: DoctorChatWrapperProps) {
  const { updateAppointmentStatus } = useDoctorAppointmentStore()

  const handleAppointmentCompleted = (appointmentId: number) => {
    updateAppointmentStatus(appointmentId, 'completed')
  }

  return (
    <ChatPage
      appointments={appointments}
      currentSenderType="doctor"
      currentSenderId={doctorId}
      initialAppointmentId={initialAppointmentId}
      onAppointmentCompleted={handleAppointmentCompleted}
    />
  )
}
