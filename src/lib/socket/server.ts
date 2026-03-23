import type { Socket, Server as SocketIOServer } from 'socket.io'
import type { Payload } from 'payload'
import type { AuthenticatedSocket, SendMessagePayload, JoinRoomPayload, MarkReadPayload, CallSignalPayload, CallAnswerPayload, CallRejectPayload, CallEndPayload } from './types'
import { createAuthMiddleware } from './middleware/authMiddleware'
import { createJoinRoomHandler } from './handlers/joinRoomHandler'
import { createLeaveRoomHandler } from './handlers/leaveRoomHandler'
import { createSendMessageHandler } from './handlers/sendMessageHandler'
import { createMarkReadHandler } from './handlers/markReadHandler'
import { createTypingHandler } from './handlers/typingHandler'
import { createStopTypingHandler } from './handlers/stopTypingHandler'
import { createDisconnectHandler } from './handlers/disconnectHandler'
import { createCallHandler, createCallAnswerHandler, createCallRejectHandler, createCallEndHandler } from './handlers/callHandler'
import { rateLimitMap } from './config/rate-limit.config'

/**
 * [RATE LIMITING] Cleanup expired rate limit entries periodically
 */
function cleanupRateLimits() {
  const now = Date.now()
  for (const [socketId, entry] of rateLimitMap.entries()) {
    if (now > entry.resetAt) {
      rateLimitMap.delete(socketId)
    }
  }
}

// Сокет io сервер запускается.
export function initializeSocketServer(io: SocketIOServer, payload: Payload) {
  // [RATE LIMITING] Cleanup expired entries every 30 seconds
  const cleanupInterval = setInterval(cleanupRateLimits, 30000)
  
  // Cleanup interval on server shutdown
  io.engine.on('close', () => {
    clearInterval(cleanupInterval)
  })

  // Проверка пользователя
  io.use(createAuthMiddleware())

  io.on('connection', (socket: Socket) => {
    const authSocket = socket as AuthenticatedSocket
    console.log(`[Socket] Client connected: ${socket.id}, type: ${authSocket.data.senderType}, id: ${authSocket.data.senderId}`)

    // Когда чувак входит в чат (именно в какую-то конкретную консультацию)
    socket.on('join-room', (data: JoinRoomPayload) => createJoinRoomHandler(payload)(authSocket, data))

    // Теперь leave-room, чтобы выйти из комнатки
    socket.on('leave-room', (data: JoinRoomPayload) => createLeaveRoomHandler()(authSocket, data))

    // Событие на отсылку сообщений
    socket.on('send-message', createSendMessageHandler(io, payload, authSocket))

    // Событие прочитки сообщений
    socket.on('mark-read', (data: MarkReadPayload) => createMarkReadHandler(io, payload)(authSocket, data))

    // Typing indicators
    socket.on('typing', (data: JoinRoomPayload) => createTypingHandler()(authSocket, data))
    socket.on('stop-typing', (data: JoinRoomPayload) => createStopTypingHandler()(authSocket, data))

    // Video call signaling
    socket.on('call-initiate', (data: CallSignalPayload) => createCallHandler(io)(authSocket, data))
    socket.on('call-answer', (data: CallAnswerPayload) => createCallAnswerHandler(io)(authSocket, data))
    socket.on('call-reject', (data: CallRejectPayload) => createCallRejectHandler(io)(authSocket, data))
    socket.on('call-end', (data: CallEndPayload) => createCallEndHandler(io)(authSocket, data))

    // Disconnect handler
    socket.on('disconnect', () => createDisconnectHandler()(authSocket))
  })

  console.log('[Socket] Socket.IO server initialized')
}
