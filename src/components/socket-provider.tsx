'use client'

import { createContext, useContext, useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useChatStore } from '@/stores/chat-store'
import { useCallStore } from '@/stores/call-store'
import type { ApiMessage } from '@/lib/api/messages'
import { getSenderType, getSenderId } from '@/lib/api/messages'

interface SocketContextValue {
  socket: Socket | null
  isConnected: boolean
  joinRoom: (appointmentId: number) => void
  leaveRoom: (appointmentId: number) => void
  sendMessage: (appointmentId: number, text: string, attachmentId?: number) => void
  markAsRead: (appointmentId: number) => void
  startTyping: (appointmentId: number) => void
  stopTyping: (appointmentId: number) => void
  // Video call signaling
  initiateCall: (appointmentId: number, callerPeerId: string, callerName: string) => void
  answerCall: (appointmentId: number, answerPeerId: string) => void
  rejectCall: (appointmentId: number) => void
  endCall: (appointmentId: number) => void
}

const SocketContext = createContext<SocketContextValue | null>(null)

interface SocketProviderProps {
  children: ReactNode
  currentSenderType?: 'user' | 'doctor'
  currentSenderId?: number
}

// Play notification sound
function playNotificationSound() {
  try {
    // Create audio context for notification sound
    const audioContext = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
    const oscillator = audioContext.createOscillator()
    const gainNode = audioContext.createGain()
    
    oscillator.connect(gainNode)
    gainNode.connect(audioContext.destination)
    
    // Pleasant notification sound
    oscillator.frequency.setValueAtTime(880, audioContext.currentTime) // A5
    oscillator.frequency.setValueAtTime(1100, audioContext.currentTime + 0.1) // C#6
    
    gainNode.gain.setValueAtTime(0.3, audioContext.currentTime)
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.3)
    
    oscillator.start(audioContext.currentTime)
    oscillator.stop(audioContext.currentTime + 0.3)
  } catch {
    // Audio not supported or blocked
    console.log('[Socket] Could not play notification sound')
  }
}

export function SocketProvider({ children, currentSenderType, currentSenderId }: SocketProviderProps) {
  const [socket, setSocket] = useState<Socket | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  const { addMessage, setTypingUser, incrementUnreadCount, activeAppointmentId, markMessagesAsReadByType } = useChatStore()
  const { receiveCall, setRemotePeerId, endCall: endCallStore } = useCallStore()
  
  // Track current sender info in refs to use in socket event handlers
  const currentSenderTypeRef = useRef(currentSenderType)
  const currentSenderIdRef = useRef(currentSenderId)
  
  useEffect(() => {
    currentSenderTypeRef.current = currentSenderType
    currentSenderIdRef.current = currentSenderId
  }, [currentSenderType, currentSenderId])

  useEffect(() => {
    // Connect to the separate Socket.io server
    // In production, use the same domain with a custom path (proxied via nginx)
    // In development, connect directly to port 3001
    const socketUrl = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001'
    const socketPath = process.env.NEXT_PUBLIC_SOCKET_PATH || '/socket.io'

    const newSocket = io(socketUrl, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      autoConnect: true,
      path: socketPath,
    })

    newSocket.on('connect', () => {
      console.log('[Socket] Connected:', newSocket.id)
      setIsConnected(true)
    })

    newSocket.on('disconnect', () => {
      console.log('[Socket] Disconnected')
      setIsConnected(false)
    })

    newSocket.on('connect_error', (error) => {
      console.error('[Socket] Connection error:', error.message)
      setIsConnected(false)
    })

    // Handle new messages
    newSocket.on('new-message', (message: ApiMessage) => {
      addMessage(message)
      
      const msgAppointmentId = typeof message.appointment === 'object' 
        ? message.appointment.id 
        : message.appointment
      
      // Check if this is a message from the other party (not from us)
      // Используем хелперы для работы с полиморфной связью sender
      const messageSenderType = getSenderType(message)
      const messageSenderId = getSenderId(message)
      // isOwnMessage только если тип не null и совпадает с нашим
      const isOwnMessage = messageSenderType !== null && 
                           messageSenderType === currentSenderTypeRef.current && 
                           messageSenderId === currentSenderIdRef.current
      
      // Play sound and increment unread if:
      // 1. Not our own message AND
      // 2. Either not in active chat OR tab is not visible
      if (!isOwnMessage) {
        const isTabVisible = document.visibilityState === 'visible'
        const isInActiveChat = activeAppointmentId === msgAppointmentId
        
        if (!isInActiveChat || !isTabVisible) {
          incrementUnreadCount(msgAppointmentId)
          // Play notification sound if tab is not visible
          if (!isTabVisible) {
            playNotificationSound()
          }
        }
      }
    })

    // Handle typing indicators
    newSocket.on('user-typing', ({ appointmentId, senderType, senderId }) => {
      setTypingUser(appointmentId, { senderType, senderId })
    })

    newSocket.on('user-stop-typing', ({ appointmentId }) => {
      setTypingUser(appointmentId, null)
    })

    // Handle messages marked as read
    newSocket.on('messages-read', ({ appointmentId, readBy }) => {
      // Mark messages from the OTHER party as read
      // If readBy is 'user', mark all 'doctor' messages as read (user read them)
      // If readBy is 'doctor', mark all 'user' messages as read (doctor read them)
      const senderTypeToMarkRead = readBy === 'user' ? 'doctor' : 'user'
      markMessagesAsReadByType(appointmentId, senderTypeToMarkRead)
    })

    // Handle errors
    newSocket.on('error', ({ message }) => {
      console.error('[Socket] Error:', message)
    })

    // Video call signaling events
    newSocket.on('incoming-call', ({ appointmentId, callerPeerId, callerName, callerType }) => {
      console.log('[v0] Incoming call event received!')
      console.log('[v0] callerPeerId:', callerPeerId, 'callerName:', callerName, 'callerType:', callerType)
      console.log('[v0] currentSenderType:', currentSenderTypeRef.current)
      // Only handle if we're not the caller (different sender type)
      if (callerType !== currentSenderTypeRef.current) {
        console.log('[v0] Setting remotePeerId and triggering receiveCall')
        setRemotePeerId(callerPeerId)
        // Create a mock MediaConnection to trigger incoming call UI
        // The actual answer will happen in video-call.tsx
        receiveCall(null as never, callerName, appointmentId)
      } else {
        console.log('[v0] Ignoring - same sender type')
      }
    })

    newSocket.on('call-answered', ({ appointmentId, answerPeerId }) => {
      console.log('[Socket] Call answered, remote peer:', answerPeerId)
      setRemotePeerId(answerPeerId)
    })

    newSocket.on('call-rejected', ({ appointmentId }) => {
      console.log('[Socket] Call rejected')
      endCallStore()
    })

    newSocket.on('call-ended', ({ appointmentId }) => {
      console.log('[Socket] Call ended by remote')
      endCallStore()
    })

    setSocket(newSocket)

    return () => {
      newSocket.disconnect()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addMessage, setTypingUser, incrementUnreadCount, activeAppointmentId, markMessagesAsReadByType, receiveCall, setRemotePeerId, endCallStore])

  const joinRoom = useCallback((appointmentId: number) => {
    if (socket?.connected) {
      socket.emit('join-room', { appointmentId })
    }
  }, [socket])

  const leaveRoom = useCallback((appointmentId: number) => {
    if (socket?.connected) {
      socket.emit('leave-room', { appointmentId })
    }
  }, [socket])

  const sendMessage = useCallback((appointmentId: number, text: string, attachmentId?: number) => {
    if (socket?.connected) {
      socket.emit('send-message', { 
        appointmentId, 
        text, 
        preferredSenderType: currentSenderTypeRef.current,
        attachmentId,
      })
    }
  }, [socket])

  const markAsRead = useCallback((appointmentId: number) => {
    if (socket?.connected) {
      socket.emit('mark-read', { 
        appointmentId, 
        preferredSenderType: currentSenderTypeRef.current 
      })
    }
  }, [socket])

  const startTyping = useCallback((appointmentId: number) => {
    if (socket?.connected) {
      socket.emit('typing', { 
        appointmentId, 
        preferredSenderType: currentSenderTypeRef.current 
      })
    }
  }, [socket])

  const stopTyping = useCallback((appointmentId: number) => {
    if (socket?.connected) {
      socket.emit('stop-typing', { 
        appointmentId, 
        preferredSenderType: currentSenderTypeRef.current 
      })
    }
  }, [socket])

  // Video call signaling functions
  const initiateCall = useCallback((appointmentId: number, callerPeerId: string, callerName: string) => {
    console.log('[v0] initiateCall called - socket connected:', socket?.connected, 'appointmentId:', appointmentId, 'peerId:', callerPeerId)
    if (socket?.connected) {
      console.log('[v0] Emitting call-initiate event')
      socket.emit('call-initiate', { appointmentId, callerPeerId, callerName })
    } else {
      console.log('[v0] Socket not connected, cannot initiate call')
    }
  }, [socket])

  const answerCall = useCallback((appointmentId: number, answerPeerId: string) => {
    if (socket?.connected) {
      console.log('[Socket] Answering call, peerId:', answerPeerId)
      socket.emit('call-answer', { appointmentId, answerPeerId })
    }
  }, [socket])

  const rejectCall = useCallback((appointmentId: number) => {
    if (socket?.connected) {
      socket.emit('call-reject', { appointmentId })
    }
  }, [socket])

  const endCallSignal = useCallback((appointmentId: number) => {
    if (socket?.connected) {
      socket.emit('call-end', { appointmentId })
    }
  }, [socket])

  const value: SocketContextValue = {
    socket,
    isConnected,
    joinRoom,
    leaveRoom,
    sendMessage,
    markAsRead,
    startTyping,
    stopTyping,
    initiateCall,
    answerCall,
    rejectCall,
    endCall: endCallSignal,
  }

  return (
    <SocketContext.Provider value={value}>
      {children}
    </SocketContext.Provider>
  )
}

export function useSocket() {
  const context = useContext(SocketContext)
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider')
  }
  return context
}
