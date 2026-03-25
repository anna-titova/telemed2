import type { CollectionConfig, PayloadRequest } from 'payload'
import { getCallerFromRequest } from './helpers/auth'
import { buildAppointmentAccessFilter } from '@/utils/buildAppointmentAccessFilter'

export const Messages: CollectionConfig = {
  slug: 'messages',
  defaultSort: '-createdAt',
  admin: {
    useAsTitle: 'text',
    defaultColumns: ['appointment', 'sender', 'text', 'createdAt'],
    group: 'Чат',
  },
  access: {
    read: ({ req }: { req: PayloadRequest }) => {
      // Admin can read all
      const callerAsUser = getCallerFromRequest(req, 'users')
      if (callerAsUser?.role === 'admin') return true

      // Check both tokens and build filter
      const callerAsDoctor = getCallerFromRequest(req, 'doctors')
      
      const userId = callerAsUser?.collection === 'users' && callerAsUser.id 
        ? Number(callerAsUser.id) 
        : null
      const doctorId = callerAsDoctor?.collection === 'doctors' && callerAsDoctor.id 
        ? Number(callerAsDoctor.id) 
        : null

      return buildAppointmentAccessFilter(userId, doctorId)
    },
    create: ({ req }) => {
      // Users and doctors can create messages
      const callerAsUser = getCallerFromRequest(req, 'users')
      if (callerAsUser?.collection === 'users' && callerAsUser.id) return true

      const callerAsDoctor = getCallerFromRequest(req, 'doctors')
      if (callerAsDoctor?.collection === 'doctors' && callerAsDoctor.id) return true

      return false
    },
    update: ({ req }) => {
      // Only admin can update messages (e.g., mark as read)
      const callerAsUser = getCallerFromRequest(req, 'users')
      if (callerAsUser?.role === 'admin') return true

      // Check both tokens and build filter
      const callerAsDoctor = getCallerFromRequest(req, 'doctors')
      
      const userId = callerAsUser?.collection === 'users' && callerAsUser.id 
        ? Number(callerAsUser.id) 
        : null
      const doctorId = callerAsDoctor?.collection === 'doctors' && callerAsDoctor.id 
        ? Number(callerAsDoctor.id) 
        : null

      return buildAppointmentAccessFilter(userId, doctorId)
    },
    delete: ({ req }) => {
      const caller = getCallerFromRequest(req, 'users')
      return caller?.role === 'admin'
    },
    admin: () => true,
  },
  hooks: {
    beforeValidate: [
      ({ data }) => {
        // Require either text or attachment
        const hasText = data?.text && data.text.trim().length > 0
        const hasAttachment = data?.attachment
        
        if (!hasText && !hasAttachment) {
          throw new Error('Сообщение должно содержать текст или прикрепленный файл')
        }
        
        return data
      },
    ],
    beforeChange: [
      ({ data, req }) => {
        // Защита от подделки sender - проверяем что sender соответствует токену
        if (!data?.sender) return data

        const senderRelationTo = data.sender.relationTo
        const senderValue = data.sender.value

        if (senderRelationTo === 'users') {
          // Проверяем токен пользователя
          const callerAsUser = getCallerFromRequest(req, 'users')
          
          if (!callerAsUser?.id || Number(callerAsUser.id) !== Number(senderValue)) {
            req.payload.logger.warn(
              `[Messages] Попытка подделки sender: senderType=user, senderId=${senderValue}, ` +
              `actualUserId=${callerAsUser?.id || 'none'}, IP=${req.headers?.get?.('x-forwarded-for') || 'unknown'}`
            )
            throw new Error('Forbidden: sender не соответствует авторизованному пользователю')
          }
        } else if (senderRelationTo === 'doctors') {
          // Проверяем токен врача
          const callerAsDoctor = getCallerFromRequest(req, 'doctors')
          
          if (!callerAsDoctor?.id || Number(callerAsDoctor.id) !== Number(senderValue)) {
            req.payload.logger.warn(
              `[Messages] Попытка подделки sender: senderType=doctor, senderId=${senderValue}, ` +
              `actualDoctorId=${callerAsDoctor?.id || 'none'}, IP=${req.headers?.get?.('x-forwarded-for') || 'unknown'}`
            )
            throw new Error('Forbidden: sender не соответствует авторизованному врачу')
          }
        }

        return data
      },
    ],
  },
  fields: [
    {
      name: 'appointment',
      type: 'relationship',
      relationTo: 'appointments',
      required: true,
      label: 'Консультация',
      index: true,
    },
    {
      name: 'sender',
      type: 'relationship',
      relationTo: ['users', 'doctors'],
      required: true,
      label: 'Отправитель',
      index: true,
      admin: {
        description: 'Полиморфная связь: может быть пользователем или врачом',
      },
    },
    {
      name: 'text',
      type: 'textarea',
      required: false,
      label: 'Текст сообщения',
    },
    {
      name: 'attachment',
      type: 'upload',
      relationTo: 'media',
      required: false,
      label: 'Прикрепленный файл',
    },
    {
      name: 'read',
      type: 'checkbox',
      defaultValue: false,
      label: 'Прочитано',
    },
  ],
  timestamps: true,
}
