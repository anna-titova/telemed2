'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { useCallStore } from '@/stores/call-store'
import { useGlobalCall } from './global-call-provider'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { cn } from '@/lib/utils'
import { getBaseUrl } from '@/lib/api/fetch'
import { toast } from 'sonner'
import {
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Mic,
  MicOff,
  X,
  Minimize2,
  Maximize2,
  Loader2,
  Clock,
  Wifi,
  WifiOff,
  CheckCircle2,
  Pause,
  Play,
  AlertCircle,
} from 'lucide-react'
import type { MediaConnection } from 'peerjs'

// Format seconds to mm:ss
function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
}

export function GlobalVideoCallOverlay() {
  const {
    socket,
    isConnected: socketConnected,
    currentSenderType,
    currentSenderId,
    initializePeer,
    getMediaStream,
    reconnectLocalStream,
    activeCallAppointment,
    setActiveCallAppointment,
    checkActiveCall,
    rejoinCall,
    endCallSignal,
    answerCall: answerCallSocket,
  } = useGlobalCall()

  const {
    peer,
    peerId,
    status,
    currentCall,
    localStream,
    remoteStream,
    callerName,
    remotePeerId,
    appointmentId,
    isVideoEnabled,
    isAudioEnabled,
    setPeer,
    setPeerId,
    setStatus,
    setCurrentCall,
    setLocalStream,
    setRemoteStream,
    setRemotePeerId,
    setCallerName,
    setAppointmentId,
    toggleVideo,
    toggleAudio,
    endCall: endCallStore,
  } = useCallStore()

  // UI state
  const [isMinimized, setIsMinimized] = useState(false)
  const [showEndCallConfirm, setShowEndCallConfirm] = useState(false)
  const [showRejoinDialog, setShowRejoinDialog] = useState(false)
  const [pendingActiveCall, setPendingActiveCall] = useState<typeof activeCallAppointment>(null)
  const [isLocalVideoPlaying, setIsLocalVideoPlaying] = useState(false)
  const [isEndingConsultation, setIsEndingConsultation] = useState(false)
  const [connectionQuality, setConnectionQuality] = useState<'good' | 'medium' | 'poor' | 'unknown'>('unknown')
  const [remainingSeconds, setRemainingSeconds] = useState(30 * 60) // 30 min default
  const [isTimerPaused, setIsTimerPaused] = useState(false)
  const [participantDisconnected, setParticipantDisconnected] = useState(false)

  // Refs
  const localVideoRef = useRef<HTMLVideoElement>(null)
  const remoteVideoRef = useRef<HTMLVideoElement>(null)
  const peerRef = useRef(peer)
  const handleEndCallRef = useRef<(() => void) | undefined>(undefined)

  // Sync peerRef
  useEffect(() => {
    peerRef.current = peer
  }, [peer])

  // Check for active calls on mount
  useEffect(() => {
    if (!currentSenderType || !currentSenderId) return
    
    checkActiveCall().then((appointment) => {
      if (appointment && appointment.activeCall?.isActive) {
        setPendingActiveCall(appointment)
        setShowRejoinDialog(true)
      }
    })
  }, [currentSenderType, currentSenderId, checkActiveCall])

  // Set remote video
  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream
    }
  }, [remoteStream])

  // Set local video
  useEffect(() => {
    const videoElement = localVideoRef.current
    if (videoElement && localStream) {
      videoElement.srcObject = localStream
      
      const videoTracks = localStream.getVideoTracks()
      if (videoTracks.length > 0 && videoTracks[0].enabled) {
        const handleLoadedMetadata = () => {
          videoElement.play().then(() => {
            setIsLocalVideoPlaying(true)
          }).catch(() => {
            if (!videoElement.paused) {
              setIsLocalVideoPlaying(true)
            }
          })
        }
        
        if (videoElement.readyState >= 1) {
          handleLoadedMetadata()
        } else {
          videoElement.addEventListener('loadedmetadata', handleLoadedMetadata, { once: true })
        }
        
        const fallbackTimeout = setTimeout(() => {
          if (!videoElement.paused || videoElement.readyState >= 2) {
            setIsLocalVideoPlaying(true)
          }
        }, 500)
        
        return () => clearTimeout(fallbackTimeout)
      } else if (videoTracks.length === 0) {
        setIsLocalVideoPlaying(true)
      }
    }
    
    if (!localStream) {
      setIsLocalVideoPlaying(false)
    }
  }, [localStream, isVideoEnabled])

  // Initialize peer on mount if logged in
  useEffect(() => {
    if (!currentSenderType || !currentSenderId) return
    if (peerRef.current?.open) return
    
    const peerId = `${currentSenderType}-${currentSenderId}-${Date.now()}`
    initializePeer(peerId)
  }, [currentSenderType, currentSenderId, initializePeer])

  // Listen for participant disconnect/rejoin events via socket
  useEffect(() => {
    if (!socket) return

    const handleParticipantLeft = ({ participantType }: { appointmentId: number; participantType: string }) => {
      if (participantType !== currentSenderType && status === 'connected') {
        setParticipantDisconnected(true)
      }
    }

    const handleParticipantRejoined = ({ participantType, peerId: newPeerId }: { appointmentId: number; participantType: string; peerId: string }) => {
      if (participantType !== currentSenderType && status === 'connected') {
        setParticipantDisconnected(false)
        setRemotePeerId(newPeerId)
        // Re-establish call with new peer ID
        if (peerRef.current && localStream) {
          const call = peerRef.current.call(newPeerId, localStream)
          setupCallHandlers(call)
        }
      }
    }

    socket.on('call-participant-left', handleParticipantLeft)
    socket.on('call-participant-rejoined', handleParticipantRejoined)

    return () => {
      socket.off('call-participant-left', handleParticipantLeft)
      socket.off('call-participant-rejoined', handleParticipantRejoined)
    }
  }, [socket, currentSenderType, status, localStream, setRemotePeerId])

  // Setup call handlers
  const setupCallHandlers = useCallback((call: MediaConnection) => {
    call.on('stream', (stream: MediaStream) => {
      console.log('[GlobalOverlay] Received remote stream')
      setRemoteStream(stream)
      setStatus('connected')
      setParticipantDisconnected(false)
    })

    call.on('close', () => {
      console.log('[GlobalOverlay] Call closed')
      if (useCallStore.getState().status !== 'ended') {
        endCallStore()
      }
    })

    call.on('error', (err: Error) => {
      console.error('[GlobalOverlay] Call error:', err)
      toast.error('Ошибка соединения')
    })

    setCurrentCall(call)
  }, [setRemoteStream, setStatus, setCurrentCall, endCallStore])

  // Handle incoming call from peer
  useEffect(() => {
    if (!peerRef.current) return

    const handleIncomingCall = (call: MediaConnection) => {
      console.log('[GlobalOverlay] Incoming PeerJS call')
      
      // Ignore if we already have an active call
      const currentStatus = useCallStore.getState().status
      const existingCall = useCallStore.getState().currentCall
      if (existingCall || currentStatus === 'connected' || currentStatus === 'connecting') {
        console.log('[GlobalOverlay] Ignoring incoming call - already in call, status:', currentStatus)
        return
      }
      
      if (localStream) {
        call.answer(localStream)
        setupCallHandlers(call)
      } else {
        getMediaStream().then((stream) => {
          if (stream) {
            call.answer(stream)
            setupCallHandlers(call)
          }
        })
      }
    }

    peerRef.current.on('call', handleIncomingCall)

    return () => {
      peerRef.current?.off('call', handleIncomingCall)
    }
  }, [localStream, getMediaStream, setupCallHandlers])

  // Make outgoing call when remotePeerId is set and we're calling
  useEffect(() => {
    // Only make ONE call - check if we already have a currentCall
    if (status === 'calling' && remotePeerId && localStream && peerRef.current?.open && !currentCall) {
      console.log('[GlobalOverlay] Making outgoing call to:', remotePeerId)
      setStatus('connecting')
      
      const call = peerRef.current.call(remotePeerId, localStream)
      setupCallHandlers(call)
    }
  }, [status, remotePeerId, localStream, currentCall, setStatus, setupCallHandlers])

  // End call handler
  const handleEndCall = useCallback(() => {
    if (appointmentId) {
      endCallSignal(appointmentId)
      
      // Update DB to clear active call
      fetch(`${getBaseUrl()}/api/appointments/${appointmentId}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          activeCall: {
            isActive: false,
            doctorConnected: false,
            userConnected: false,
          },
        }),
      }).catch(console.error)
    }
    
    endCallStore()
    setActiveCallAppointment(null)
    setIsMinimized(false)
  }, [appointmentId, endCallSignal, endCallStore, setActiveCallAppointment])

  handleEndCallRef.current = handleEndCall

  // Answer incoming call
  const handleAnswerCall = useCallback(async () => {
    console.log('[GlobalOverlay] Answering call...')
    setStatus('connecting')
    
    const stream = await getMediaStream()
    if (!stream) {
      toast.error('Выдайте доступ к микрофону и камере для видеозвонка')
      setStatus('idle')
      return
    }
    
    if (appointmentId && peerId) {
      answerCallSocket(appointmentId, peerId)
      
      // Update DB - we're connected
      fetch(`${getBaseUrl()}/api/appointments/${appointmentId}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          activeCall: {
            isActive: true,
            [currentSenderType === 'doctor' ? 'doctorConnected' : 'userConnected']: true,
            [currentSenderType === 'doctor' ? 'doctorPeerId' : 'userPeerId']: peerId,
          },
        }),
      }).catch(console.error)
    }
  }, [getMediaStream, appointmentId, peerId, answerCallSocket, setStatus, currentSenderType])

  // Reject incoming call
  const handleRejectCall = useCallback(() => {
    if (appointmentId && socket?.connected) {
      socket.emit('call-reject', { appointmentId })
    }
    endCallStore()
  }, [appointmentId, socket, endCallStore])

  // Rejoin active call
  const handleRejoinCall = useCallback(() => {
    if (pendingActiveCall) {
      setShowRejoinDialog(false)
      rejoinCall(pendingActiveCall)
      setPendingActiveCall(null)
    }
  }, [pendingActiveCall, rejoinCall])

  // Decline rejoin
  const handleDeclineRejoin = useCallback(() => {
    setShowRejoinDialog(false)
    setPendingActiveCall(null)
  }, [])

  // Complete consultation (doctor only)
  const handleCompleteConsultation = useCallback(async () => {
    if (!appointmentId) return
    
    setIsEndingConsultation(true)
    try {
      await fetch(`${getBaseUrl()}/api/appointments/${appointmentId}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          status: 'completed',
          activeCall: {
            isActive: false,
            doctorConnected: false,
            userConnected: false,
          },
        }),
      })
      
      toast.success('Консультация завершена')
      handleEndCall()
    } catch (error) {
      toast.error('Не удалось завершить консультацию')
    } finally {
      setIsEndingConsultation(false)
    }
  }, [appointmentId, handleEndCall])

  // Timer countdown
  useEffect(() => {
    if (status !== 'connected' || isTimerPaused) return
    
    const interval = setInterval(() => {
      setRemainingSeconds(prev => Math.max(0, prev - 1))
    }, 1000)
    
    return () => clearInterval(interval)
  }, [status, isTimerPaused])

  // Don't render if no active call state
  if (status === 'idle' || status === 'ended') {
    // Show rejoin dialog if there's a pending active call
    if (showRejoinDialog && pendingActiveCall) {
      return (
        <AlertDialog open={showRejoinDialog} onOpenChange={setShowRejoinDialog}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Активный звонок</AlertDialogTitle>
              <AlertDialogDescription>
                У вас есть активный видеозвонок. Хотите вернуться к нему?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={handleDeclineRejoin}>Нет</AlertDialogCancel>
              <AlertDialogAction onClick={handleRejoinCall}>Вернуться к звонку</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )
    }
    return null
  }

  const otherPartyName = callerName || (currentSenderType === 'doctor' ? 'Пациент' : 'Врач')

  // Incoming call UI
  if (status === 'incoming') {
    return (
      <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center">
        <div className="bg-card rounded-2xl p-8 max-w-sm w-full mx-4 text-center shadow-2xl">
          <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4 animate-pulse">
            <Phone className="w-10 h-10 text-primary" />
          </div>
          <h2 className="text-xl font-semibold mb-2">Входящий звонок</h2>
          <p className="text-muted-foreground mb-6">{otherPartyName}</p>
          
          <div className="flex gap-4 justify-center">
            <Button
              onClick={handleRejectCall}
              variant="destructive"
              size="lg"
              className="rounded-full w-16 h-16"
            >
              <PhoneOff className="w-7 h-7" />
            </Button>
            <Button
              onClick={handleAnswerCall}
              variant="default"
              size="lg"
              className="rounded-full w-16 h-16 bg-green-600 hover:bg-green-700"
            >
              <Phone className="w-7 h-7" />
            </Button>
          </div>
        </div>
      </div>
    )
  }

  // Calling/Connecting UI
  if (status === 'calling' || status === 'connecting') {
    return (
      <div className="fixed inset-0 z-50 bg-black flex items-center justify-center">
        <div className="text-center">
          <div className="mb-6">
            <Loader2 className="w-12 h-12 animate-spin text-primary mx-auto" />
          </div>
          <h2 className="text-xl font-semibold text-white mb-2">
            {status === 'calling' ? 'Вызов...' : 'Подключение...'}
          </h2>
          <p className="text-white/60">{otherPartyName}</p>
          
          <Button
            onClick={handleEndCall}
            variant="destructive"
            size="lg"
            className="mt-8 rounded-full"
          >
            <PhoneOff className="w-5 h-5 mr-2" />
            Отменить
          </Button>
        </div>
      </div>
    )
  }

  // Connected - minimized view
  if (status === 'connected' && isMinimized) {
    return (
      <div 
        className="fixed bottom-4 right-4 z-50 w-48 h-36 rounded-xl overflow-hidden shadow-2xl border-2 border-white/20 cursor-pointer hover:scale-105 transition-transform"
        onClick={() => setIsMinimized(false)}
      >
        {/* Remote video */}
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="w-full h-full object-cover"
        />
        
        {/* Overlay with controls */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent flex flex-col justify-between p-2">
          <div className="flex justify-end">
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6 text-white hover:bg-white/20"
              onClick={(e) => {
                e.stopPropagation()
                setIsMinimized(false)
              }}
            >
              <Maximize2 className="w-4 h-4" />
            </Button>
          </div>
          
          <div className="flex items-center justify-between">
            <span className="text-white text-xs truncate">{otherPartyName}</span>
            <span className="text-white/80 text-xs font-mono">{formatTime(remainingSeconds)}</span>
          </div>
        </div>

        {/* Participant disconnected indicator */}
        {participantDisconnected && (
          <div className="absolute inset-0 bg-black/80 flex items-center justify-center">
            <div className="text-center">
              <AlertCircle className="w-6 h-6 text-yellow-500 mx-auto mb-1" />
              <p className="text-white text-xs">Отключился</p>
            </div>
          </div>
        )}
      </div>
    )
  }

  // Connected - full screen view
  if (status === 'connected') {
    return (
      <div className="fixed inset-0 z-50 bg-black overflow-hidden">
        {/* Remote video */}
        <div className="absolute inset-0">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
          
          {!remoteStream && (
            <div className="absolute inset-0 flex items-center justify-center bg-black">
              <div className="text-center">
                <div className="w-24 h-24 rounded-full bg-white/10 flex items-center justify-center mx-auto mb-4">
                  <Phone className="w-12 h-12 text-white/60" />
                </div>
                <p className="text-white/80">{otherPartyName}</p>
                <p className="text-white/50 text-sm mt-1">Ожидание видео...</p>
              </div>
            </div>
          )}

          {/* Participant disconnected overlay */}
          {participantDisconnected && (
            <div className="absolute inset-0 bg-black/80 flex items-center justify-center z-20">
              <div className="text-center">
                <AlertCircle className="w-16 h-16 text-yellow-500 mx-auto mb-4 animate-pulse" />
                <p className="text-white text-xl mb-2">
                  {currentSenderType === 'doctor' ? 'Пациент отключился' : 'Врач отключился'}
                </p>
                <p className="text-white/60">Ожидание переподключения...</p>
              </div>
            </div>
          )}
        </div>
        
        {/* Local video (PiP) */}
        <div className="absolute bottom-24 md:bottom-28 right-4 w-28 h-36 sm:w-32 sm:h-40 md:w-40 md:h-52 rounded-lg overflow-hidden border-2 border-white/20 shadow-lg bg-black z-10">
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            onPlay={() => setIsLocalVideoPlaying(true)}
            onPause={() => setIsLocalVideoPlaying(false)}
            className={cn(
              'w-full h-full object-cover scale-x-[-1]',
              !isVideoEnabled && 'opacity-0'
            )}
          />
          {(!isVideoEnabled || !isLocalVideoPlaying) && (
            <div className="absolute inset-0 bg-muted flex items-center justify-center">
              {!isVideoEnabled ? (
                <VideoOff className="w-8 h-8 text-muted-foreground" />
              ) : (
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              )}
            </div>
          )}
        </div>

        {/* Call info - top left */}
        <div className="absolute top-4 left-4 bg-black/50 backdrop-blur-sm rounded-lg px-4 py-3 z-10">
          <div className="flex items-center gap-3">
            <p className="text-white text-sm font-medium">{otherPartyName}</p>
            
            <div 
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-sm font-mono',
                remainingSeconds > 60 && 'bg-green-500/20 text-green-400',
                remainingSeconds <= 60 && remainingSeconds > 0 && 'bg-yellow-500/20 text-yellow-400',
                remainingSeconds <= 0 && 'bg-red-500/20 text-red-400'
              )}
            >
              <Clock className="w-3.5 h-3.5" />
              {remainingSeconds <= 0 ? 'Время вышло' : formatTime(remainingSeconds)}
              {isTimerPaused && <span className="text-xs">(пауза)</span>}
            </div>
          </div>
        </div>

        {/* Controls - top right */}
        <div className="absolute top-4 right-4 flex gap-2 z-10">
          <Button
            onClick={() => setIsMinimized(true)}
            variant="ghost"
            size="icon"
            className="text-white hover:bg-white/20"
          >
            <Minimize2 className="w-5 h-5" />
          </Button>
          <Button
            onClick={() => setShowEndCallConfirm(true)}
            variant="ghost"
            size="icon"
            className="text-white hover:bg-white/20"
          >
            <X className="w-6 h-6" />
          </Button>
        </div>

        {/* Controls - bottom */}
        <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 via-black/70 to-transparent pt-12 pb-6 px-4 z-10">
          <div className="flex justify-center items-center gap-3 flex-wrap">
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
            
            {currentSenderType === 'doctor' && (
              <Button
                onClick={() => setIsTimerPaused(!isTimerPaused)}
                variant={isTimerPaused ? 'default' : 'secondary'}
                size="lg"
                className="rounded-full w-14 h-14"
              >
                {isTimerPaused ? <Play className="w-6 h-6" /> : <Pause className="w-6 h-6" />}
              </Button>
            )}
            
            {currentSenderType === 'user' && (
              <Button
                onClick={() => setShowEndCallConfirm(true)}
                variant="destructive"
                size="lg"
                className="rounded-full w-14 h-14"
              >
                <PhoneOff className="w-6 h-6" />
              </Button>
            )}
            
            {currentSenderType === 'doctor' && (
              <Button
                onClick={handleCompleteConsultation}
                disabled={isEndingConsultation}
                variant="default"
                size="lg"
                className="rounded-full px-6 h-14 gap-2 bg-green-600 hover:bg-green-700"
              >
                {isEndingConsultation ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
                <span className="hidden sm:inline">Завершить</span>
              </Button>
            )}
          </div>
        </div>

        {/* End call confirmation */}
        <AlertDialog open={showEndCallConfirm} onOpenChange={setShowEndCallConfirm}>
          <AlertDialogContent className="z-[60]">
            <AlertDialogHeader>
              <AlertDialogTitle>Завершить звонок?</AlertDialogTitle>
              <AlertDialogDescription>
                Вы уверены, что хотите завершить звонок?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Нет</AlertDialogCancel>
              <AlertDialogAction onClick={handleEndCall} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                Да, завершить
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    )
  }

  return null
}
