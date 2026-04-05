'use client'

import { createContext, useContext, useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import { io, type Socket } from 'socket.io-client'
import { useCallStore, type CallStatus } from '@/stores/call-store'
import { useUserStore } from '@/stores/user-store'
import { useDoctorStore } from '@/stores/doctor-store'
import { toast } from 'sonner'
import type Peer from 'peerjs'
import type { ApiActiveCall, ApiAppointment } from '@/lib/api/types'
import { getBaseUrl } from '@/lib/api/fetch'

interface GlobalCallContextValue {
  // Socket
  socket: Socket | null
  isConnected: boolean
  
  // Peer
  initializePeer: (peerId: string) => Promise<Peer | null>
  getMediaStream: () => Promise<MediaStream | null>
  reconnectLocalStream: () => Promise<MediaStream | null>
  
  // Current user info
  currentSenderType: 'user' | 'doctor' | null
  currentSenderId: number | null
  
  // Call signaling
  initiateCall: (appointmentId: number, callerPeerId: string, callerName: string) => void
  answerCall: (appointmentId: number, answerPeerId: string) => void
  rejectCall: (appointmentId: number) => void
  endCallSignal: (appointmentId: number) => void
  
  // Active call info
  activeCallAppointment: ApiAppointment | null
  setActiveCallAppointment: (appointment: ApiAppointment | null) => void
  
  // Reconnection
  checkActiveCall: () => Promise<ApiAppointment | null>
  rejoinCall: (appointment: ApiAppointment) => void
}

const GlobalCallContext = createContext<GlobalCallContextValue | null>(null)

interface GlobalCallProviderProps {
  children: ReactNode
}

export function GlobalCallProvider({ children }: GlobalCallProviderProps) {
  // Socket state
  const [socket, setSocket] = useState<Socket | null>(null)
  const [isConnected, setIsConnected] = useState(false)
  
  // Peer state
  const peerRef = useRef<Peer | null>(null)
  
  // Active call appointment
  const [activeCallAppointment, setActiveCallAppointment] = useState<ApiAppointment | null>(null)
  
  // User info
  const user = useUserStore(s => s.user)
  const doctor = useDoctorStore(s => s.doctor)
  
  // Determine current sender type
  const currentSenderType = doctor ? 'doctor' : user ? 'user' : null
  const currentSenderId = doctor?.id ?? user?.id ?? null
  
  // Refs for socket event handlers
  const currentSenderTypeRef = useRef(currentSenderType)
  const currentSenderIdRef = useRef(currentSenderId)
  
  useEffect(() => {
    currentSenderTypeRef.current = currentSenderType
    currentSenderIdRef.current = currentSenderId
  }, [currentSenderType, currentSenderId])

  // Call store
  const {
    setPeer,
    setPeerId,
    localStream,
    setLocalStream,
    setRemoteStream,
    toggleVideo,
    toggleAudio,
    setStatus,
    setRemotePeerId,
    setCallerName,
    setAppointmentId,
    receiveCall,
    endCall: endCallStore,
  } = useCallStore()

  // Get media stream with fallback
  const getMediaStream = useCallback(async (): Promise<MediaStream | null> => {
    // If we already have a valid stream, return it
    if (localStream) {
      const tracks = localStream.getTracks()
      const allActive = tracks.every(t => t.readyState === 'live')
      if (allActive && tracks.length > 0) {
        console.log('[GlobalCallProvider] Reusing existing stream')
        return localStream
      }
    }

    // Try to get new stream with video + audio
    try {
      console.log('[GlobalCallProvider] Getting new video + audio stream...')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      })
      setLocalStream(stream)
      return stream
    } catch (err) {
      console.warn('[GlobalCallProvider] Failed to get video + audio:', err)
    }
    
    // Fallback: try audio only
    try {
      console.log('[GlobalCallProvider] Trying audio only...')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: true,
      })
      toggleVideo(false)
      toast.info('Камера недоступна, звонок будет только аудио')
      setLocalStream(stream)
      return stream
    } catch (err) {
      console.warn('[GlobalCallProvider] Failed to get audio only:', err)
    }
    
    toast.error('Выдайте доступ к микрофону и камере для видеозвонка')
    return null
  }, [localStream, setLocalStream, toggleVideo])

  // Reconnect local stream if tracks are inactive
  const reconnectLocalStream = useCallback(async (): Promise<MediaStream | null> => {
    console.log('[GlobalCallProvider] Reconnecting local stream...')
    
    // Stop old tracks if any
    if (localStream) {
      localStream.getTracks().forEach(t => t.stop())
      setLocalStream(null)
    }
    
    // Get new stream
    return getMediaStream()
  }, [localStream, setLocalStream, getMediaStream])

  // Initialize PeerJS
  const initializePeer = useCallback(async (peerId: string): Promise<Peer | null> => {
    // If peer already exists and is open, return it
    if (peerRef.current?.open && !peerRef.current.destroyed) {
      console.log('[GlobalCallProvider] Reusing existing peer:', peerRef.current.id)
      return peerRef.current
    }
    
    // Clean up old peer if exists
    if (peerRef.current) {
      peerRef.current.destroy()
      peerRef.current = null
    }

    try {
      const { default: PeerJS } = await import('peerjs')
      
      // ICE servers config - STUN and TURN for NAT traversal
      const iceServers: RTCIceServer[] = [
        // Google STUN servers
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        // OpenRelay TURN servers (free, reliable)
        {
          urls: 'turn:openrelay.metered.ca:80',
          username: 'openrelayproject',
          credential: 'openrelayproject'
        },
        {
          urls: 'turn:openrelay.metered.ca:443',
          username: 'openrelayproject',
          credential: 'openrelayproject'
        },
        {
          urls: 'turn:openrelay.metered.ca:443?transport=tcp',
          username: 'openrelayproject',
          credential: 'openrelayproject'
        },
        {
          urls: 'turns:openrelay.metered.ca:443',
          username: 'openrelayproject',
          credential: 'openrelayproject'
        },
        // Metered STUN (your account)
        { urls: 'stun:secondniceee.metered.live:80' },
        // Metered TURN servers (your account - fallback)
        { 
          urls: 'turn:secondniceee.metered.live:443',
          username: 'ac5baa70fa3a741d981527dd',
          credential: 'GQ8uoHDchehPcagM'
        },
        { 
          urls: 'turn:secondniceee.metered.live:443?transport=tcp',
          username: 'ac5baa70fa3a741d981527dd',
          credential: 'GQ8uoHDchehPcagM'
        },
      ]
      
      // Add custom TURN server if configured via env
      if (process.env.NEXT_PUBLIC_TURN_URL) {
        iceServers.push({
          urls: process.env.NEXT_PUBLIC_TURN_URL,
          username: process.env.NEXT_PUBLIC_TURN_USERNAME || '',
          credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL || '',
        })
      }
      
      // PeerJS server configuration
      // Use your own PeerJS server instead of public 0.peerjs.com
      const peerHost = process.env.NEXT_PUBLIC_PEER_HOST || window.location.hostname
      const peerPort = parseInt(process.env.NEXT_PUBLIC_PEER_PORT || '3002', 10)
      const peerPath = process.env.NEXT_PUBLIC_PEER_PATH || '/peerjs'
      const peerSecure = process.env.NEXT_PUBLIC_PEER_SECURE === 'true' || window.location.protocol === 'https:'
      
      const peerOptions = {
        host: peerHost,
        port: peerPort,
        path: peerPath,
        secure: peerSecure,
        debug: 2,
        config: {
          iceServers,
        },
      }
      
      console.log('[v0] PeerJS connecting to:', { host: peerHost, port: peerPort, path: peerPath, secure: peerSecure })

      const newPeer = new PeerJS(peerId, peerOptions)
      
      return new Promise((resolve) => {
        newPeer.on('open', (id) => {
          console.log('[GlobalCallProvider] Peer opened with ID:', id)
          peerRef.current = newPeer
          setPeer(newPeer)
          setPeerId(id)
          resolve(newPeer)
        })

        newPeer.on('error', (err) => {
          console.error('[GlobalCallProvider] Peer error:', err)
          if (err.type === 'unavailable-id') {
            // ID already taken, try with random suffix
            const newId = `${peerId}-${Math.random().toString(36).substr(2, 4)}`
            console.log('[GlobalCallProvider] Retrying with new ID:', newId)
            initializePeer(newId).then(resolve)
          } else {
            resolve(null)
          }
        })

        newPeer.on('disconnected', () => {
          console.log('[GlobalCallProvider] Peer disconnected, attempting reconnect...')
          if (!newPeer.destroyed) {
            newPeer.reconnect()
          }
        })

        // Timeout
        setTimeout(() => {
          if (!peerRef.current?.open) {
            console.warn('[GlobalCallProvider] Peer initialization timeout')
            resolve(null)
          }
        }, 10000)
      })
    } catch (error) {
      console.error('[GlobalCallProvider] Failed to initialize peer:', error)
      return null
    }
  }, [setPeer, setPeerId])

  // Socket initialization
  useEffect(() => {
    // Only connect if user is logged in
    if (!currentSenderType || !currentSenderId) {
      return
    }

    const socketUrl = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001'
    const socketPath = process.env.NEXT_PUBLIC_SOCKET_PATH || '/socket.io'

    const newSocket = io(socketUrl, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      autoConnect: true,
      path: socketPath,
    })

    newSocket.on('connect', () => {
      console.log('[GlobalCallProvider] Socket connected:', newSocket.id)
      setIsConnected(true)
    })

    newSocket.on('disconnect', () => {
      console.log('[GlobalCallProvider] Socket disconnected')
      setIsConnected(false)
    })

    newSocket.on('connect_error', (error) => {
      console.error('[GlobalCallProvider] Socket connection error:', error.message)
      setIsConnected(false)
    })

    // Video call signaling events
    newSocket.on('incoming-call', ({ appointmentId, callerPeerId, callerName, callerType }) => {
      console.log('[GlobalCallProvider] Incoming call:', { appointmentId, callerPeerId, callerName, callerType })
      
      // Only handle if we're not the caller
      if (callerType !== currentSenderTypeRef.current) {
        setRemotePeerId(callerPeerId)
        setAppointmentId(appointmentId)
        receiveCall(null as never, callerName, appointmentId)
        
        // Show toast notification
        toast.info(`Входящий звонок от ${callerName}`, {
          duration: 10000,
        })
      }
    })

    newSocket.on('call-answered', ({ appointmentId, answerPeerId }) => {
      console.log('[GlobalCallProvider] Call answered:', answerPeerId)
      setRemotePeerId(answerPeerId)
    })

    newSocket.on('call-rejected', ({ appointmentId }) => {
      console.log('[GlobalCallProvider] Call rejected')
      endCallStore()
      toast.error('Звонок отклонен')
    })

    newSocket.on('call-ended', ({ appointmentId }) => {
      console.log('[GlobalCallProvider] Call ended by remote')
      endCallStore()
      setActiveCallAppointment(null)
    })

    // New events for reconnection
    newSocket.on('call-participant-left', ({ appointmentId, participantType }) => {
      console.log('[GlobalCallProvider] Participant left:', participantType)
      const currentType = currentSenderTypeRef.current
      if (participantType !== currentType) {
        toast.warning(participantType === 'doctor' ? 'Врач отключился. Ожидание переподключения...' : 'Пациент отключился. Ожидание переподключения...')
      }
    })

    newSocket.on('call-participant-rejoined', ({ appointmentId, participantType, peerId }) => {
      console.log('[GlobalCallProvider] Participant rejoined:', participantType, peerId)
      const currentType = currentSenderTypeRef.current
      if (participantType !== currentType) {
        setRemotePeerId(peerId)
        toast.success(participantType === 'doctor' ? 'Врач вернулся!' : 'Пациент вернулся!')
      }
    })

    setSocket(newSocket)

    return () => {
      newSocket.disconnect()
    }
  }, [currentSenderType, currentSenderId, setRemotePeerId, setAppointmentId, receiveCall, endCallStore])

  // Handle visibility change - notify about leaving/returning
  useEffect(() => {
    if (!socket?.connected || !activeCallAppointment) return
    
    const handleBeforeUnload = () => {
      socket.emit('call-participant-leaving', {
        appointmentId: activeCallAppointment.id,
        participantType: currentSenderTypeRef.current,
      })
    }
    
    const handleVisibilityChange = async () => {
      if (document.visibilityState === 'visible' && activeCallAppointment) {
        // User returned - reconnect stream and notify
        const stream = await reconnectLocalStream()
        if (stream) {
          socket.emit('call-participant-rejoining', {
            appointmentId: activeCallAppointment.id,
            participantType: currentSenderTypeRef.current,
            peerId: peerRef.current?.id,
          })
        }
      }
    }
    
    window.addEventListener('beforeunload', handleBeforeUnload)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [socket, activeCallAppointment, reconnectLocalStream])

  // Check for active call on mount
  const checkActiveCall = useCallback(async (): Promise<ApiAppointment | null> => {
    if (!currentSenderType || !currentSenderId) return null
    
    try {
      const response = await fetch(`${getBaseUrl()}/api/appointments?where[activeCall.isActive][equals]=true&limit=1`, {
        credentials: 'include',
      })
      
      if (!response.ok) return null
      
      const data = await response.json()
      if (data.docs && data.docs.length > 0) {
        const appointment = data.docs[0] as ApiAppointment
        // Check if this user is part of this call
        const userId = typeof appointment.user === 'object' ? appointment.user.id : appointment.user
        const doctorId = typeof appointment.doctor === 'object' ? appointment.doctor.id : appointment.doctor
        
        if ((currentSenderType === 'user' && userId === currentSenderId) ||
            (currentSenderType === 'doctor' && doctorId === currentSenderId)) {
          return appointment
        }
      }
      return null
    } catch (error) {
      console.error('[GlobalCallProvider] Failed to check active call:', error)
      return null
    }
  }, [currentSenderType, currentSenderId])

  // Rejoin an active call
  const rejoinCall = useCallback((appointment: ApiAppointment) => {
    setActiveCallAppointment(appointment)
    setAppointmentId(appointment.id)
    setStatus('connecting')
    
    // Initialize peer and notify
    const peerId = `${currentSenderType}-${currentSenderId}-${Date.now()}`
    initializePeer(peerId).then((peer) => {
      if (peer && socket?.connected) {
        socket.emit('call-participant-rejoining', {
          appointmentId: appointment.id,
          participantType: currentSenderType,
          peerId: peer.id,
        })
      }
    })
  }, [currentSenderType, currentSenderId, socket, initializePeer, setAppointmentId, setStatus])

  // Call signaling functions
  const initiateCall = useCallback((appointmentId: number, callerPeerId: string, callerName: string) => {
    if (socket?.connected) {
      console.log('[GlobalCallProvider] Initiating call:', { appointmentId, callerPeerId, callerName })
      socket.emit('call-initiate', { 
        appointmentId, 
        callerPeerId, 
        callerName,
        callerType: currentSenderTypeRef.current,
      })
    }
  }, [socket])

  const answerCall = useCallback((appointmentId: number, answerPeerId: string) => {
    if (socket?.connected) {
      console.log('[GlobalCallProvider] Answering call:', { appointmentId, answerPeerId })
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
    setActiveCallAppointment(null)
  }, [socket])

  const value: GlobalCallContextValue = {
    socket,
    isConnected,
    initializePeer,
    getMediaStream,
    reconnectLocalStream,
    currentSenderType,
    currentSenderId,
    initiateCall,
    answerCall,
    rejectCall,
    endCallSignal,
    activeCallAppointment,
    setActiveCallAppointment,
    checkActiveCall,
    rejoinCall,
  }

  return (
    <GlobalCallContext.Provider value={value}>
      {children}
    </GlobalCallContext.Provider>
  )
}

export function useGlobalCall() {
  const context = useContext(GlobalCallContext)
  if (!context) {
    throw new Error('useGlobalCall must be used within a GlobalCallProvider')
  }
  return context
}
