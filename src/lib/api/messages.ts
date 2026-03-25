import { apiFetch } from './fetch'
import type { PayloadListResponse } from './types'

export interface ApiMessageAttachment {
  id: number
  url: string
  filename: string
  mimeType: string
  filesize: number
  width?: number
  height?: number
}

// Полиморфная связь sender
// При depth=0 возвращается просто ID, при depth>0 - объект с relationTo и value
export interface ApiMessageSender {
  relationTo: 'users' | 'doctors'
  value: number | { id: number }
}

export interface ApiMessage {
  id: number
  appointment: number | { id: number }
  // sender может быть полиморфным объектом или просто ID (при depth=0)
  sender: ApiMessageSender | number
  text?: string
  attachment?: ApiMessageAttachment | number
  read: boolean
  createdAt: string
  updatedAt: string
}

// Хелперы для работы с полиморфной связью
// Обрабатывают оба случая: когда sender - объект и когда sender - просто ID
export function getSenderType(message: ApiMessage): 'user' | 'doctor' | null {
  // Debug: проверяем что приходит в sender
  console.log('[v0] getSenderType:', {
    messageId: message.id,
    sender: message.sender,
    senderType: typeof message.sender
  })
  
  if (!message.sender) {
    console.log('[v0] sender is null/undefined')
    return null
  }
  if (typeof message.sender === 'number') {
    console.log('[v0] sender is number')
    return null
  }
  if (!message.sender.relationTo) {
    console.log('[v0] sender has no relationTo')
    return null
  }
  return message.sender.relationTo === 'users' ? 'user' : 'doctor'
}

export function getSenderId(message: ApiMessage): number {
  if (typeof message.sender === 'number') {
    return message.sender
  }
  return typeof message.sender.value === 'object' 
    ? message.sender.value.id 
    : message.sender.value
}

export class MessagesApi {
  /**
   * Fetch messages for a specific appointment
   */
  static async fetchByAppointment(appointmentId: number): Promise<ApiMessage[]> {
    const data = await apiFetch<PayloadListResponse<ApiMessage>>(
      `/api/messages?where[appointment][equals]=${appointmentId}&sort=createdAt&limit=500&depth=1`,
      { credentials: 'include' }
    )
    return data.docs
  }

  /**
   * Get unread message count for an appointment (messages from the other party)
   */
  static async getUnreadCount(appointmentId: number, senderType: 'user' | 'doctor'): Promise<number> {
    // Get messages NOT from the current sender type that are unread
    // С полиморфной связью: sender.relationTo указывает на коллекцию
    const otherRelationTo = senderType === 'user' ? 'doctors' : 'users'
    const data = await apiFetch<PayloadListResponse<ApiMessage>>(
      `/api/messages?where[appointment][equals]=${appointmentId}&where[sender.relationTo][equals]=${otherRelationTo}&where[read][equals]=false&limit=0`,
      { credentials: 'include' }
    )
    return data.totalDocs
  }

  /**
   * Get last message for an appointment
   */
  static async getLastMessage(appointmentId: number): Promise<ApiMessage | null> {
    const data = await apiFetch<PayloadListResponse<ApiMessage>>(
      `/api/messages?where[appointment][equals]=${appointmentId}&sort=-createdAt&limit=1&depth=1`,
      { credentials: 'include' }
    )
    return data.docs[0] || null
  }
}
