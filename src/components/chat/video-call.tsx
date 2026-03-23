'use client'

import { useEffect, useRef, useCallback } from 'react'
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCallStore } from '@/stores/call-store'
import { useSocket } from '@/components/socket-provider'
import { cn } from '@/lib/utils'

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
  const peerRef = useRef<import('peerjs').default | null>(null)
  const callInitiatedRef = useRef(false)
  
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

  // Generate unique peer ID based on sender type, ID, appointment and timestamp
  const generatePeerId = useCallback(() => {
    const timestamp = Date.now()
    return `${currentSenderType}-${currentSenderId}-${appointmentId}-${timestamp}`
  }, [currentSenderType, currentSenderId, appointmentId])

  // End call handler
  const handleEndCall = useCallback(() => {
    console.log('[VideoCall] Ending call')
    endCallSocket(appointmentId)
    endCallStore()
  }, [appointmentId, endCallSocket, endCallStore])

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
      toggleVideo() // Disable video in UI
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
      toggleAudio() // Disable audio in UI
      return stream
    } catch (err) {
      console.error('[VideoCall] Failed to get any media stream:', err)
    }
    
    return null
  }, [toggleVideo, toggleAudio])

  // Start outgoing call - get media and signal via socket
  const startCall = useCallback(async () => {
    // Wait for peer to be ready if it's not
    if (!peerRef.current || !peerId || !peerRef.current.open) {
      console.log('[PeerJS] Peer not ready yet, waiting...')
      // Wait up to 3 seconds for peer to connect
      let attempts = 0
      while ((!peerRef.current || !peerRef.current.open) && attempts < 30) {
        await new Promise(resolve => setTimeout(resolve, 100))
        attempts++
      }
      
      if (!peerRef.current || !peerRef.current.open) {
        console.error('[PeerJS] Peer still not ready after waiting')
        setStatus('idle')
        return
      }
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

      // Get current peerId from ref since it might have changed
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
  }, [currentSenderType, appointmentId, initiateCallSocket, setLocalStream, setStatus, getMediaStream])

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
      
      const myPeerId = generatePeerId()
      const peerHost = process.env.NEXT_PUBLIC_PEER_HOST || 'localhost'
      const peerPort = parseInt(process.env.NEXT_PUBLIC_PEER_PORT || '3002', 10)
      const peerPath = process.env.NEXT_PUBLIC_PEER_PATH || '/peerjs'
      const isProduction = process.env.NODE_ENV === 'production'
      
      console.log('[PeerJS] Initializing with ID:', myPeerId, 'host:', peerHost, 'port:', peerPort, 'path:', peerPath)
      
      const newPeer = new Peer(myPeerId, {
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

      // Handle incoming PeerJS calls (when someone calls us via PeerJS after socket signaling)
      newPeer.on('call', async (call) => {
        console.log('[PeerJS] Incoming PeerJS call from:', call.peer)
        
        // If we're already in a call or expecting this call, handle it
        const currentStatus = useCallStore.getState().status
        
        if (currentStatus === 'incoming') {
          // We already know about this call from socket, store the call object
          setCurrentCall(call)
        } else {
          // Unexpected call - this shouldn't happen normally
          console.log('[PeerJS] Unexpected call, current status:', currentStatus)
        }
      })

      newPeer.on('error', (err) => {
        console.error('[PeerJS] Error:', err)
        // If ID is taken, generate a new one and reinitialize after delay
        if (err.type === 'unavailable-id') {
          console.log('[PeerJS] ID taken, will reinitialize with new ID')
          newPeer.destroy()
          peerRef.current = null
          setPeerId('')
          // Retry with new timestamp after small delay
          setTimeout(() => {
            if (!destroyed) {
              initPeer()
            }
          }, 500)
        }
      })

      newPeer.on('disconnected', () => {
        console.log('[PeerJS] Disconnected')
        // Don't auto-reconnect with same ID, will create new peer if needed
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointmentId, currentSenderType, currentSenderId])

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
    console.log('[v0] VideoCall effect - status:', status, 'localStream:', !!localStream, 'callInitiated:', callInitiatedRef.current)
    if (status === 'calling' && !localStream && !callInitiatedRef.current) {
      callInitiatedRef.current = true
      console.log('[v0] VideoCall - Starting call now')
      startCall()
    }
    if (status === 'idle') {
      callInitiatedRef.current = false
    }
  }, [status, localStream, startCall])

  // When we get remotePeerId from socket and status is 'calling', make the PeerJS call
  useEffect(() => {
    if (status === 'calling' && remotePeerId && localStream && peerRef.current) {
      console.log('[PeerJS] Making call to:', remotePeerId)
      
      const call = peerRef.current.call(remotePeerId, localStream)
      setCurrentCall(call)

      call.on('stream', (remoteStream) => {
        console.log('[PeerJS] Received remote stream')
        setRemoteStream(remoteStream)
        setStatus('connected')
      })

      call.on('close', () => {
        console.log('[PeerJS] Call closed')
        handleEndCall()
      })

      call.on('error', (err) => {
        console.error('[PeerJS] Call error:', err)
        handleEndCall()
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remotePeerId, status, localStream])

  // Answer incoming call
  const handleAnswerCall = async () => {
    if (!peerRef.current || !peerId) {
      console.error('[PeerJS] Peer not ready')
      return
    }

    console.log('[VideoCall] Answering call...')
    setStatus('connecting')
    
    const stream = await getMediaStream()
    
    if (!stream) {
      console.error('[VideoCall] Could not get any media stream for answering')
      // Don't end call immediately - maybe we can still receive remote stream
      // Just signal we answered and continue
    }
    
    if (stream) {
      setLocalStream(stream)
    }
    
    // Signal via socket that we're answering
    answerCallSocket(appointmentId, peerId)
    
    // If we already have the PeerJS call object, answer it
    if (currentCall) {
      console.log('[VideoCall] Answering existing PeerJS call')
      // Answer with stream or without if stream is null
      if (stream) {
        currentCall.answer(stream)
      } else {
        // Answer without stream - we'll only receive
        currentCall.answer()
      }

      currentCall.on('stream', (remoteStream) => {
        console.log('[PeerJS] Received remote stream after answer')
        setRemoteStream(remoteStream)
        setStatus('connected')
      })

      currentCall.on('close', () => {
        console.log('[PeerJS] Call closed')
        handleEndCall()
      })

      currentCall.on('error', (err) => {
        console.error('[PeerJS] Call error:', err)
        handleEndCall()
      })
    } else {
      // Wait for the PeerJS call to come in
      console.log('[VideoCall] Waiting for PeerJS call...')
      
      // Set up listener for incoming PeerJS call
      const handleIncomingCall = (call: import('peerjs').MediaConnection) => {
        console.log('[PeerJS] Received call after answer signal')
        if (stream) {
          call.answer(stream)
        } else {
          call.answer()
        }
        setCurrentCall(call)

        call.on('stream', (remoteStream) => {
          console.log('[PeerJS] Received remote stream')
          setRemoteStream(remoteStream)
          setStatus('connected')
        })

        call.on('close', () => {
          handleEndCall()
        })

        call.on('error', (err) => {
          console.error('[PeerJS] Call error:', err)
          handleEndCall()
        })
      }
      
      peerRef.current.once('call', handleIncomingCall)
    }
  }

  // Decline incoming call
  const handleDeclineCall = () => {
    console.log('[VideoCall] Declining call')
    rejectCallSocket(appointmentId)
    if (currentCall) {
      currentCall.close()
    }
    endCallStore()
  }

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
              onClick={toggleAudio}
              variant={isAudioEnabled ? 'secondary' : 'destructive'}
              size="lg"
              className="rounded-full w-14 h-14"
            >
              {isAudioEnabled ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
            </Button>
            
            <Button
              onClick={toggleVideo}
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
