'use client'

import { useEffect, useRef, useCallback, useState } from 'react'
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCallStore } from '@/stores/call-store'
import { useSocket } from '@/components/socket-provider'
import { cn } from '@/lib/utils'
import type Peer from 'peerjs'
import type { MediaConnection } from 'peerjs'

interface VideoCallProps {
  appointmentId: number
  currentSenderType: 'user' | 'doctor'
  currentSenderId: number
  otherPartyName: string
}

export function VideoCall({
  appointmentId,
  currentSenderType,
  currentSenderId,
  otherPartyName,
}: VideoCallProps) {
  const localVideoRef = useRef<HTMLVideoElement>(null)
  const remoteVideoRef = useRef<HTMLVideoElement>(null)
  const peerRef = useRef<Peer | null>(null)
  const callInitiatedRef = useRef(false)
  // Ref, а не state, потому что изменение не требует ре-рендера,
  // а нужно только для логического флага внутри эффектов
  const callAnsweredRef = useRef(false)
  
  // Generate peerId once on mount and store in state
  const [stablePeerId] = useState(() => {
    const timestamp = Date.now()
    return `${currentSenderType}-${currentSenderId}-${appointmentId}-${timestamp}`
  })
  
  const {
    peerId,
    status,
    currentCall,
    localStream,
    remoteStream,
    callerName,
    remotePeerId,
    isVideoEnabled,
    isAudioEnabled,
    setPeer,
    setPeerId,
    setStatus,
    setCurrentCall,
    setLocalStream,
    setRemoteStream,
    toggleVideo,
    toggleAudio,
    endCall: endCallStore,
  } = useCallStore()

  const { 
    initiateCall: initiateCallSocket, 
    answerCall: answerCallSocket, 
    rejectCall: rejectCallSocket,
    endCall: endCallSocket,
  } = useSocket()

  // Ref для handleEndCall, чтобы setupCallHandlers не пересоздавался при каждом ререндере
  const handleEndCallRef = useRef<() => void>(() => {})

  // End call handler
  const handleEndCall = useCallback(() => {
    console.log('[VideoCall] Ending call')
    callAnsweredRef.current = false
    endCallSocket(appointmentId)
    endCallStore()
  }, [appointmentId, endCallSocket, endCallStore])

  // Синхронизируем ref с актуальной функцией
  handleEndCallRef.current = handleEndCall

  // Helper to get media stream with fallback
  const getMediaStream = useCallback(async (): Promise<MediaStream | null> => {
    // First try with both video and audio
    try {
      console.log('[VideoCall] Trying to get video + audio...')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      })
      console.log('[VideoCall] Got video + audio stream')
      return stream
    } catch (err) {
      console.warn('[VideoCall] Failed to get video + audio:', err)
    }
    
    // Fallback: try audio only
    try {
      console.log('[VideoCall] Trying audio only...')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: true,
      })
      console.log('[VideoCall] Got audio-only stream')
      toggleVideo(false) // Explicitly disable video
      return stream
    } catch (err) {
      console.warn('[VideoCall] Failed to get audio only:', err)
    }
    
    // Fallback: try video only
    try {
      console.log('[VideoCall] Trying video only...')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      })
      console.log('[VideoCall] Got video-only stream')
      toggleAudio(false) // Explicitly disable audio
      return stream
    } catch (err) {
      console.error('[VideoCall] Failed to get any media stream:', err)
    }
    
    return null
  }, [toggleVideo, toggleAudio])

  // Wrap peer ready check in a Promise
  const waitForPeerReady = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      if (peerRef.current?.open) {
        resolve(true)
        return
      }
      
      const checkInterval = setInterval(() => {
        if (peerRef.current?.open) {
          clearInterval(checkInterval)
          resolve(true)
        }
      }, 100)
      
      // Timeout after 3 seconds
      setTimeout(() => {
        clearInterval(checkInterval)
        resolve(peerRef.current?.open ?? false)
      }, 3000)
    })
  }, [])

  // Start outgoing call - get media and signal via socket
  const startCall = useCallback(async () => {
    const peerReady = await waitForPeerReady()
    
    if (!peerReady) {
      console.error('[PeerJS] Peer not ready after waiting')
      setStatus('idle')
      return
    }

    try {
      console.log('[VideoCall] Starting call...')
      const stream = await getMediaStream()
      
      if (!stream) {
        console.error('[VideoCall] Could not get any media stream')
        setStatus('idle')
        return
      }
      
      setLocalStream(stream)

      // Get current peerId from store
      const currentPeerId = useCallStore.getState().peerId
      
      if (!currentPeerId) {
        console.error('[VideoCall] No peerId available')
        setStatus('idle')
        return
      }
      
      // Get caller name
      const callerDisplayName = currentSenderType === 'doctor' ? 'Врач' : 'Пациент'
      
      // Signal the call via socket - the other party will receive 'incoming-call'
      console.log('[VideoCall] Signaling call with peerId:', currentPeerId)
      initiateCallSocket(appointmentId, currentPeerId, callerDisplayName)
      
      console.log('[VideoCall] Call signaled via socket, waiting for answer...')
    } catch (err) {
      console.error('[VideoCall] Failed to start call:', err)
      setStatus('idle')
    }
  }, [currentSenderType, appointmentId, initiateCallSocket, setLocalStream, setStatus, getMediaStream, waitForPeerReady])

  // Setup call event handlers - returns cleanup function
  // Используем handleEndCallRef.current вместо handleEndCall напрямую,
  // чтобы избежать пересоздания setupCallHandlers при изменении зависимостей handleEndCall
  const setupCallHandlers = useCallback((call: MediaConnection): (() => void) => {
    const onStream = (remoteStream: MediaStream) => {
      console.log('[PeerJS] Received remote stream')
      setRemoteStream(remoteStream)
      setStatus('connected')
    }

    const onClose = () => {
      console.log('[PeerJS] Call closed')
      handleEndCallRef.current()
    }

    const onError = (err: Error) => {
      console.error('[PeerJS] Call error:', err)
      handleEndCallRef.current()
    }

    call.on('stream', onStream)
    call.on('close', onClose)
    call.on('error', onError)

    // Return cleanup function
    return () => {
      call.off('stream', onStream)
      call.off('close', onClose)
      call.off('error', onError)
    }
  }, [setRemoteStream, setStatus])

  // Initialize PeerJS - always connect so we can receive calls
  useEffect(() => {
    let destroyed = false
    
    const initPeer = async () => {
      // If peer is already connected and ready, skip
      if (peerRef.current && !peerRef.current.destroyed && peerRef.current.open) {
        console.log('[PeerJS] Already connected, skipping init')
        return
      }
      
      // Clean up any existing peer
      if (peerRef.current) {
        peerRef.current.destroy()
        peerRef.current = null
      }
      
      const { default: Peer } = await import('peerjs')
      
      if (destroyed) return
      
      const peerHost = process.env.NEXT_PUBLIC_PEER_HOST || 'localhost'
      const peerPort = parseInt(process.env.NEXT_PUBLIC_PEER_PORT || '3002', 10)
      const peerPath = process.env.NEXT_PUBLIC_PEER_PATH || '/peerjs'
      const isProduction = process.env.NODE_ENV === 'production'
      
      console.log('[PeerJS] Initializing with ID:', stablePeerId, 'host:', peerHost, 'port:', peerPort, 'path:', peerPath)
      
      const newPeer = new Peer(stablePeerId, {
        host: peerHost,
        port: peerPort,
        path: peerPath,
        secure: isProduction,
      })

      newPeer.on('open', (id) => {
        console.log('[PeerJS] Connected with ID:', id)
        setPeerId(id)
        peerRef.current = newPeer
      })

      // Handle incoming PeerJS calls centrally
      newPeer.on('call', async (call) => {
        console.log('[PeerJS] Incoming PeerJS call from:', call.peer)
        
        const currentStatus = useCallStore.getState().status
        
        if (currentStatus === 'incoming' || currentStatus === 'connecting') {
          // We know about this call from socket, store the call object
          setCurrentCall(call)
        } else {
          console.log('[PeerJS] Unexpected call, current status:', currentStatus)
        }
      })

      newPeer.on('error', (err) => {
        console.error('[PeerJS] Error:', err)
        if (err.type === 'unavailable-id') {
          console.log('[PeerJS] ID taken, will reinitialize')
          newPeer.destroy()
          peerRef.current = null
          setPeerId('')
          setTimeout(() => {
            if (!destroyed) {
              initPeer()
            }
          }, 500)
        }
      })

      newPeer.on('disconnected', () => {
        console.log('[PeerJS] Disconnected')
      })

      newPeer.on('close', () => {
        console.log('[PeerJS] Connection closed')
        peerRef.current = null
        setPeerId('')
      })

      setPeer(newPeer)
    }

    initPeer()

    return () => {
      destroyed = true
      if (peerRef.current) {
        peerRef.current.destroy()
        peerRef.current = null
      }
    }
  }, [stablePeerId, setPeer, setPeerId, setCurrentCall])

  // Set local video stream
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream
    }
  }, [localStream])

  // Set remote video stream
  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream
    }
  }, [remoteStream])

  // When status changes to 'calling' from button click, start the call process
  useEffect(() => {
    if (status === 'calling' && !localStream && !callInitiatedRef.current) {
      callInitiatedRef.current = true
      startCall()
    }
    if (status === 'idle') {
      callInitiatedRef.current = false
      callAnsweredRef.current = false
    }
  }, [status, localStream, startCall])

  // When we get remotePeerId from socket and status is 'calling', make the PeerJS call
  useEffect(() => {
    if (status === 'calling' && remotePeerId && localStream && peerRef.current) {
      console.log('[PeerJS] Making call to:', remotePeerId)
      
      try {
        const call = peerRef.current.call(remotePeerId, localStream)
        setCurrentCall(call)
        const cleanup = setupCallHandlers(call)
        return cleanup
      } catch (err) {
        console.error('[PeerJS] Failed to initiate call:', err)
        setStatus('ended')
      }
    }
  }, [remotePeerId, status, localStream, setCurrentCall, setupCallHandlers, setStatus])

  // Handle answering when currentCall is set (centralized approach)
  // Prevents double answer with callAnsweredRef
  useEffect(() => {
    if (status === 'connecting' && currentCall && !callAnsweredRef.current) {
      callAnsweredRef.current = true
      
      if (localStream) {
        console.log('[VideoCall] Answering PeerJS call with stream')
        currentCall.answer(localStream)
      } else {
        console.warn('[VideoCall] Answering without local stream (receive-only mode)')
        currentCall.answer()
      }
      
      const cleanup = setupCallHandlers(currentCall)
      return cleanup
    }
  }, [status, currentCall, localStream, setupCallHandlers])

  // Answer incoming call - only signals via socket, actual PeerJS answer is in useEffect
  const handleAnswerCall = useCallback(async () => {
    if (!peerRef.current || !peerId) {
      console.error('[PeerJS] Peer not ready')
      return
    }

    console.log('[VideoCall] Answering call...')
    setStatus('connecting')
    
    const stream = await getMediaStream()
    
    if (stream) {
      setLocalStream(stream)
    }
    
    // Only signal via socket! PeerJS answer will be handled in useEffect below
    answerCallSocket(appointmentId, peerId)
  }, [peerId, appointmentId, answerCallSocket, getMediaStream, setLocalStream, setStatus])

  // Decline incoming call
  const handleDeclineCall = useCallback(() => {
    console.log('[VideoCall] Declining call')
    rejectCallSocket(appointmentId)
    if (currentCall) {
      currentCall.close()
    }
    endCallStore()
  }, [appointmentId, rejectCallSocket, currentCall, endCallStore])

  // Render nothing visible if idle, but keep component mounted for PeerJS connection
  if (status === 'idle') {
    return <div className="hidden" aria-hidden="true" />
  }

  // Incoming call overlay
  if (status === 'incoming') {
    return (
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center">
        <div className="bg-card rounded-2xl p-8 text-center max-w-sm w-full mx-4">
          <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
            <Phone className="w-10 h-10 text-primary animate-pulse" />
          </div>
          <h2 className="text-xl font-semibold text-foreground mb-2">
            Входящий звонок
          </h2>
          <p className="text-muted-foreground mb-6">
            {callerName || otherPartyName}
          </p>
          <div className="flex gap-4 justify-center">
            <Button
              onClick={handleDeclineCall}
              variant="destructive"
              size="lg"
              className="rounded-full w-14 h-14"
            >
              <PhoneOff className="w-6 h-6" />
            </Button>
            <Button
              onClick={handleAnswerCall}
              size="lg"
              className="rounded-full w-14 h-14 bg-green-500 hover:bg-green-600"
            >
              <Phone className="w-6 h-6" />
            </Button>
          </div>
        </div>
      </div>
    )
  }

  // Calling overlay
  if (status === 'calling') {
    return (
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center">
        <div className="bg-card rounded-2xl p-8 text-center max-w-sm w-full mx-4">
          <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
            <Phone className="w-10 h-10 text-primary animate-bounce" />
          </div>
          <h2 className="text-xl font-semibold text-foreground mb-2">
            Вызов...
          </h2>
          <p className="text-muted-foreground mb-6">
            {otherPartyName}
          </p>
          <Button
            onClick={handleEndCall}
            variant="destructive"
            size="lg"
            className="rounded-full w-14 h-14"
          >
            <PhoneOff className="w-6 h-6" />
          </Button>
        </div>
      </div>
    )
  }

  // Connecting state
  if (status === 'connecting') {
    return (
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center">
        <div className="bg-card rounded-2xl p-8 text-center max-w-sm w-full mx-4">
          <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
            <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
          <h2 className="text-xl font-semibold text-foreground mb-2">
            Подключение...
          </h2>
        </div>
      </div>
    )
  }

  // Connected - full video call UI
  if (status === 'connected') {
    return (
      <div className="fixed inset-0 z-50 bg-black flex flex-col">
        {/* Remote video (full screen) */}
        <div className="flex-1 relative">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
          
          {/* Local video (picture-in-picture) */}
          <div className="absolute bottom-4 right-4 w-32 h-24 md:w-48 md:h-36 rounded-lg overflow-hidden border-2 border-white/20 shadow-lg">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={cn(
                'w-full h-full object-cover',
                !isVideoEnabled && 'hidden'
              )}
            />
            {!isVideoEnabled && (
              <div className="w-full h-full bg-muted flex items-center justify-center">
                <VideoOff className="w-8 h-8 text-muted-foreground" />
              </div>
            )}
          </div>

          {/* Call info */}
          <div className="absolute top-4 left-4 bg-black/50 rounded-lg px-4 py-2">
            <p className="text-white text-sm">{otherPartyName}</p>
          </div>

          {/* Close button */}
          <Button
            onClick={handleEndCall}
            variant="ghost"
            size="icon"
            className="absolute top-4 right-4 text-white hover:bg-white/20"
          >
            <X className="w-6 h-6" />
          </Button>
        </div>

        {/* Controls */}
        <div className="bg-black/80 p-6">
          <div className="flex justify-center gap-4">
            <Button
              onClick={() => toggleAudio()}
              variant={isAudioEnabled ? 'secondary' : 'destructive'}
              size="lg"
              className="rounded-full w-14 h-14"
            >
              {isAudioEnabled ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
            </Button>
            
            <Button
              onClick={() => toggleVideo()}
              variant={isVideoEnabled ? 'secondary' : 'destructive'}
              size="lg"
              className="rounded-full w-14 h-14"
            >
              {isVideoEnabled ? <Video className="w-6 h-6" /> : <VideoOff className="w-6 h-6" />}
            </Button>
            
            <Button
              onClick={handleEndCall}
              variant="destructive"
              size="lg"
              className="rounded-full w-14 h-14"
            >
              <PhoneOff className="w-6 h-6" />
            </Button>
          </div>
        </div>
      </div>
    )
  }

  // Ended state
  if (status === 'ended') {
    return (
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center">
        <div className="bg-card rounded-2xl p-8 text-center max-w-sm w-full mx-4">
          <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mx-auto mb-4">
            <PhoneOff className="w-10 h-10 text-muted-foreground" />
          </div>
          <h2 className="text-xl font-semibold text-foreground">
            Звонок завершен
          </h2>
        </div>
      </div>
    )
  }

  return null
}

// Export a hook to start calls from outside the component
export function useVideoCall() {
  const { status, setStatus } = useCallStore()
  
  const initiateCall = () => {
    setStatus('calling')
  }
  
  return {
    status,
    initiateCall,
  }
}
