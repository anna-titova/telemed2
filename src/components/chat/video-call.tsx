'use client'

import { useEffect, useRef, useCallback, useState } from 'react'
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, X, Wifi, WifiOff, Pause, Play, CheckCircle2, Clock, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCallStore } from '@/stores/call-store'
import { useSocket } from '@/components/socket-provider'
import { useGlobalCall } from '@/components/global-call-provider'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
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
import type Peer from 'peerjs'
import type { MediaConnection } from 'peerjs'
import { getBaseUrl } from '@/lib/api/fetch'

type ConnectionQuality = 'good' | 'medium' | 'poor' | 'unknown'

interface VideoCallProps {
  appointmentId: number
  currentSenderType: 'user' | 'doctor'
  currentSenderId: number
  otherPartyName: string
  /** Consultation duration in minutes (from doctor's slotDuration) */
  durationMinutes?: number
  /** Callback when doctor ends consultation with recording */
  onConsultationComplete?: (recordingBlob: Blob | null) => void
}

export function VideoCall({
  appointmentId,
  currentSenderType,
  currentSenderId,
  otherPartyName,
  durationMinutes = 30,
  onConsultationComplete,
}: VideoCallProps) {
  const localVideoRef = useRef<HTMLVideoElement>(null)
  const remoteVideoRef = useRef<HTMLVideoElement>(null)
  const peerRef = useRef<Peer | null>(null)
  const callInitiatedRef = useRef(false)
  // Ref, а не state, потому что изменение не требует ре-рендера,
  // а нужно только для логического флага внутри эффектов
  const callAnsweredRef = useRef(false)
  const reconnectAttemptsRef = useRef(0)
  const maxReconnectAttempts = 3
  const statsIntervalRef = useRef<NodeJS.Timeout | null>(null)
  
  // Connection quality state
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>('unknown')
  
  // Countdown timer state (in seconds)
  const [remainingSeconds, setRemainingSeconds] = useState(durationMinutes * 60)
  const [isTimerPaused, setIsTimerPaused] = useState(false)
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null)
  
  // Recording state
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordedChunksRef = useRef<Blob[]>([])
  const [isEndingConsultation, setIsEndingConsultation] = useState(false)
  const combinedStreamRef = useRef<MediaStream | null>(null)
  
  // Local video playing state - track if video is actually playing
  const [isLocalVideoPlaying, setIsLocalVideoPlaying] = useState(false)
  
  // End call confirmation dialog state
  const [showEndCallConfirm, setShowEndCallConfirm] = useState(false)
  
  // Generate peerId once on mount and store in state
  const [stablePeerId] = useState(() => {
    const timestamp = Date.now()
    return `${currentSenderType}-${currentSenderId}-${appointmentId}-${timestamp}`
  })
  
  // Use global call provider for stream management
  const { getMediaStream: getMediaStreamFromProvider } = useGlobalCall()
  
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
    setIsLocalVideoPlaying(false)
    endCallSocket(appointmentId)
    endCallStore()
  }, [appointmentId, endCallSocket, endCallStore])

  // Синхронизируем ref с актуальной функцией
  handleEndCallRef.current = handleEndCall

  // Show end call confirmation dialog
  const handleEndCallWithConfirm = useCallback(() => {
    setShowEndCallConfirm(true)
  }, [])

  // Confirm end call
  const confirmEndCall = useCallback(() => {
    setShowEndCallConfirm(false)
    handleEndCall()
  }, [handleEndCall])

  // Cancel end call
  const cancelEndCall = useCallback(() => {
    setShowEndCallConfirm(false)
  }, [])

  // Format seconds to MM:SS
  const formatTime = (seconds: number) => {
    const mins = Math.floor(Math.abs(seconds) / 60)
    const secs = Math.abs(seconds) % 60
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  // Start countdown timer when connected
  useEffect(() => {
    if (status === 'connected' && !isTimerPaused) {
      timerIntervalRef.current = setInterval(() => {
        setRemainingSeconds(prev => prev - 1)
      }, 1000)
    }
    
    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current)
        timerIntervalRef.current = null
      }
    }
  }, [status, isTimerPaused])

  // Start recording when connected (doctor only)
  useEffect(() => {
    if (status === 'connected' && currentSenderType === 'doctor' && localStream) {
      startRecording()
    }
    
    return () => {
      stopRecording()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, currentSenderType])

  // Start media recording
  const startRecording = useCallback(() => {
    try {
      // We'll record the local stream (doctor's view)
      // In a real app, you'd want to combine both streams
      const streamToRecord = localStream
      if (!streamToRecord) {
        console.log('[VideoCall] No stream to record')
        return
      }

      // Create a combined stream if we have both local and remote
      const tracks: MediaStreamTrack[] = [...streamToRecord.getTracks()]
      if (remoteStream) {
        tracks.push(...remoteStream.getTracks())
      }
      
      const combinedStream = new MediaStream(tracks)
      combinedStreamRef.current = combinedStream
      
      const options = { mimeType: 'video/webm;codecs=vp9,opus' }
      let recorder: MediaRecorder
      
      try {
        recorder = new MediaRecorder(combinedStream, options)
      } catch {
        // Fallback to default
        recorder = new MediaRecorder(combinedStream)
      }
      
      recordedChunksRef.current = []
      
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordedChunksRef.current.push(event.data)
        }
      }
      
      recorder.start(1000) // Collect data every second
      mediaRecorderRef.current = recorder
      console.log('[VideoCall] Recording started')
    } catch (error) {
      console.error('[VideoCall] Failed to start recording:', error)
    }
  }, [localStream, remoteStream])

  // Stop recording and return blob
  const stopRecording = useCallback((): Promise<Blob | null> => {
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current
      if (!recorder || recorder.state === 'inactive') {
        resolve(null)
        return
      }
      
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' })
        recordedChunksRef.current = []
        mediaRecorderRef.current = null
        console.log('[VideoCall] Recording stopped, blob size:', blob.size)
        resolve(blob)
      }
      
      recorder.stop()
    })
  }, [])

  // Handle consultation complete (doctor only)
  const handleCompleteConsultation = useCallback(async () => {
    if (currentSenderType !== 'doctor') return
    
    setIsEndingConsultation(true)
    
    try {
      // Stop recording and get the blob
      const recordingBlob = await stopRecording()
      
      // End the call
      handleEndCall()
      
      // Notify parent component
      if (onConsultationComplete) {
        onConsultationComplete(recordingBlob)
      }
    } catch (error) {
      console.error('[VideoCall] Failed to complete consultation:', error)
      toast.error('Ошибка при завершении консультации')
    } finally {
      setIsEndingConsultation(false)
    }
  }, [currentSenderType, stopRecording, handleEndCall, onConsultationComplete])

  // Toggle timer pause (doctor only)
  const toggleTimerPause = useCallback(() => {
    setIsTimerPaused(prev => !prev)
  }, [])

  // Test TURN server connectivity
  const testTurnServer = useCallback(async () => {
    console.log('[v0] [TURN] Testing TURN server connectivity...')
    
    const turnConfig: RTCConfiguration = {
      iceServers: [
        // Test OpenRelay first (most reliable)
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
      ],
      iceTransportPolicy: 'relay' // Force relay to test TURN only
    }
    
    return new Promise<boolean>((resolve) => {
      const pc = new RTCPeerConnection(turnConfig)
      let foundRelay = false
      
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          console.log('[v0] [TURN] Test candidate:', event.candidate.type, event.candidate.protocol)
          if (event.candidate.type === 'relay') {
            foundRelay = true
            console.log('[v0] [TURN] SUCCESS - Got relay candidate from TURN server')
          }
        }
      }
      
      pc.onicegatheringstatechange = () => {
        console.log('[v0] [TURN] Test gathering state:', pc.iceGatheringState)
        if (pc.iceGatheringState === 'complete') {
          pc.close()
          if (foundRelay) {
            console.log('[v0] [TURN] TURN server is working!')
            resolve(true)
          } else {
            console.error('[v0] [TURN] FAILED - No relay candidates, TURN server not responding or credentials invalid')
            resolve(false)
          }
        }
      }
      
      // Create a data channel to trigger ICE gathering
      pc.createDataChannel('test')
      pc.createOffer().then(offer => pc.setLocalDescription(offer)).catch(console.error)
      
      // Timeout after 10 seconds
      setTimeout(() => {
        if (pc.iceGatheringState !== 'complete') {
          console.error('[v0] [TURN] Test timed out')
          pc.close()
          resolve(false)
        }
      }, 10000)
    })
  }, [])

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
      toast.error('Ошибка подключения к серверу звонков. Попробуйте позже.')
      setStatus('idle')
      return
    }

    try {
      console.log('[VideoCall] Starting call...')
      
      // Test TURN server first
      const turnWorking = await testTurnServer()
      if (!turnWorking) {
        toast.warning('TURN сервер недоступен. Звонок может не работать за NAT.')
      }
      // Use provider's getMediaStream which handles caching
      const stream = await getMediaStreamFromProvider()
      
      if (!stream) {
        console.error('[VideoCall] Could not get any media stream')
        toast.error('Невозможно начать звонок без доступа к камере или микрофону')
        setStatus('idle')
        return
      }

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
      toast.error('Ошибка при инициации звонка. Попробуйте еще раз.')
      setStatus('idle')
    }
  }, [currentSenderType, appointmentId, initiateCallSocket, setStatus, getMediaStreamFromProvider, waitForPeerReady, testTurnServer])

  // Setup call event handlers - returns cleanup function
  // Используем handleEndCallRef.current вместо handleEndCall напрямую,
  // чтобы избежать пересоздания setupCallHandlers при изменении зависимостей handleEndCall
  const setupCallHandlers = useCallback((call: MediaConnection): (() => void) => {
    const onStream = (remoteStream: MediaStream) => {
      console.log('[v0] [PeerJS] Received remote stream:', {
        tracks: remoteStream.getTracks().map(t => ({ kind: t.kind, enabled: t.enabled, muted: t.muted, readyState: t.readyState })),
        id: remoteStream.id,
        active: remoteStream.active
      })
      setRemoteStream(remoteStream)
      setStatus('connected')
    }

    const onClose = () => {
      console.log('[v0] [PeerJS] Call closed')
      handleEndCallRef.current()
    }

    const onError = (err: Error) => {
      console.error('[v0] [PeerJS] Call error:', err.name, err.message)
      toast.error('Ошибка соединения. Звонок завершен.')
      handleEndCallRef.current()
    }
    
    // Log ICE connection state changes with detailed diagnostics
    const peerConnection = (call as unknown as { peerConnection?: RTCPeerConnection }).peerConnection
    if (peerConnection) {
      console.log('[v0] [PeerJS] Initial ICE state:', peerConnection.iceConnectionState)
      
      // Log ICE candidates for debugging
      peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
          const c = event.candidate
          console.log('[v0] [ICE] Candidate:', c.type, c.protocol, c.address || 'no-addr', c.port)
        } else {
          console.log('[v0] [ICE] All candidates gathered')
        }
      }
      
      // Log ICE gathering state
      peerConnection.onicegatheringstatechange = () => {
        console.log('[v0] [ICE] Gathering state:', peerConnection.iceGatheringState)
      }
      
      peerConnection.oniceconnectionstatechange = () => {
        console.log('[v0] [PeerJS] ICE connection state:', peerConnection.iceConnectionState)
        
        if (peerConnection.iceConnectionState === 'failed') {
          console.error('[v0] [PeerJS] ICE connection failed - TURN server may be unavailable or credentials expired')
          
          // Get detailed stats on failure
          peerConnection.getStats().then((stats) => {
            let hasRelayCandidate = false
            stats.forEach((report) => {
              if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
                console.log('[v0] [ICE] Candidate report:', report.candidateType, report.protocol, report.address)
                if (report.candidateType === 'relay') {
                  hasRelayCandidate = true
                }
              }
              if (report.type === 'candidate-pair') {
                console.log('[v0] [ICE] Pair:', report.state, report.localCandidateId, report.remoteCandidateId)
              }
            })
            if (!hasRelayCandidate) {
              console.error('[v0] [ICE] No relay candidates found - TURN server did not provide relay candidates!')
              toast.error('TURN сервер недоступен. Проверьте настройки.')
            } else {
              toast.error('Не удалось установить соединение. Попробуйте еще раз.')
            }
          }).catch(console.error)
        }
        
        if (peerConnection.iceConnectionState === 'disconnected') {
          console.warn('[v0] [PeerJS] ICE disconnected - connection may recover')
        }
      }
      
      peerConnection.onconnectionstatechange = () => {
        console.log('[v0] [PeerJS] Connection state:', peerConnection.connectionState)
      }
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
      // Убираем trailing slash из пути, т.к. PeerJS сам добавляет его
      const peerPath = (process.env.NEXT_PUBLIC_PEER_PATH || '/peerjs').replace(/\/+$/, '')
      const isLocalhost = peerHost === 'localhost' || 
                    peerHost === '127.0.0.1' || 
                    peerHost === '::1'

      const isSecure = !isLocalhost && (
        process.env.NODE_ENV === 'production' || 
        process.env.NEXT_PUBLIC_PEER_SECURE === 'true'
      )
      
      console.log('[v0] PeerJS config:', { peerHost, peerPort, peerPath, stablePeerId })
      
      // ICE servers config - STUN and TURN for NAT traversal
      // Custom TURN server takes priority if configured
      const iceServers: RTCIceServer[] = []
      
      // Add custom TURN server FIRST if configured (highest priority)
      if (process.env.NEXT_PUBLIC_TURN_URL) {
        console.log('[v0] Using custom TURN server:', process.env.NEXT_PUBLIC_TURN_URL)
        iceServers.push({
          urls: process.env.NEXT_PUBLIC_TURN_URL,
          username: process.env.NEXT_PUBLIC_TURN_USERNAME || '',
          credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL || '',
        })
      }
      
      // Google STUN servers (for NAT type discovery)
      iceServers.push(
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun3.l.google.com:19302' },
        { urls: 'stun:stun4.l.google.com:19302' }
      )
      
      // OpenRelay TURN servers (free, no auth required)
      // These are public TURN servers maintained by the community
      iceServers.push(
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
        }
      )
      
      // Metered.ca TURN servers (your account - as fallback)
      iceServers.push(
        // Metered STUN
        { urls: 'stun:secondniceee.metered.live:80' },
        // Metered TURN servers
        { 
          urls: 'turn:secondniceee.metered.live:80',
          username: 'ac5baa70fa3a741d981527dd',
          credential: 'GQ8uoHDchehPcagM'
        },
        { 
          urls: 'turn:secondniceee.metered.live:443',
          username: 'ac5baa70fa3a741d981527dd',
          credential: 'GQ8uoHDchehPcagM'
        },
        { 
          urls: 'turn:secondniceee.metered.live:443?transport=tcp',
          username: 'ac5baa70fa3a741d981527dd',
          credential: 'GQ8uoHDchehPcagM'
        }
      )
      
      console.log('[v0] ICE servers configured:', iceServers.length, 'servers')
      
      const newPeer = new Peer(stablePeerId, {
        host: peerHost,
        port: peerPort,
        path: peerPath,
        secure: isSecure,
        config: {
          iceServers,
        },
      })

      newPeer.on('open', (id) => {
        console.log('[PeerJS] Connected with ID:', id)
        setPeerId(id)
        peerRef.current = newPeer
        // Reset reconnect attempts on successful connection
        reconnectAttemptsRef.current = 0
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
        } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
          // Network or server errors - attempt reconnect
          console.log('[PeerJS] Network/server error, attempting reconnect...')
          toast.warning('Проблемы с сетью, переподключение...')
          
          if (reconnectAttemptsRef.current < maxReconnectAttempts && !destroyed) {
            reconnectAttemptsRef.current++
            setTimeout(() => {
              if (!destroyed && peerRef.current) {
                console.log(`[PeerJS] Reconnect attempt ${reconnectAttemptsRef.current}/${maxReconnectAttempts}`)
                peerRef.current.reconnect()
              }
            }, 1000 * reconnectAttemptsRef.current) // Exponential backoff
          } else {
            toast.error('Не удалось восстановить соединение. Попробуйте перезагрузить страницу.')
          }
        }
      })

      newPeer.on('disconnected', () => {
        console.log('[PeerJS] Disconnected')
        
        // Auto-reconnect on disconnect
        if (!destroyed && reconnectAttemptsRef.current < maxReconnectAttempts) {
          reconnectAttemptsRef.current++
          console.log(`[PeerJS] Auto-reconnect attempt ${reconnectAttemptsRef.current}/${maxReconnectAttempts}`)
          toast.info('Переподключение к серверу...')
          
          setTimeout(() => {
            if (!destroyed && peerRef.current && !peerRef.current.destroyed) {
              peerRef.current.reconnect()
            }
          }, 1000 * reconnectAttemptsRef.current)
        }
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
        
        const handleCanPlay = () => {
          if (!videoElement.paused) {
            setIsLocalVideoPlaying(true)
          }
        }
        videoElement.addEventListener('canplay', handleCanPlay, { once: true })
        
        // Fallback: check after a delay
        const fallbackTimeout = setTimeout(() => {
          if (!videoElement.paused || videoElement.readyState >= 2) {
            setIsLocalVideoPlaying(true)
          }
        }, 500)
        
        return () => {
          clearTimeout(fallbackTimeout)
        }
      } else if (videoTracks.length === 0) {
        setIsLocalVideoPlaying(true)
      }
    }
    
    if (!localStream) {
      setIsLocalVideoPlaying(false)
    }
  }, [localStream, isVideoEnabled, status])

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

  // Reconnect local stream when tab becomes visible again (e.g., after navigating away)
  useEffect(() => {
    if (status !== 'connected') return
    
    const handleVisibilityChange = async () => {
      if (document.visibilityState === 'visible' && status === 'connected') {
        console.log('[VideoCall] Tab became visible, checking local stream...')
        
        // Check if local stream is still active
        if (localStream) {
          const videoTracks = localStream.getVideoTracks()
          const allTracksActive = videoTracks.every(track => track.readyState === 'live' && track.enabled)
          
          if (!allTracksActive) {
            console.log('[VideoCall] Local stream tracks inactive, attempting to reconnect...')
            toast.info('Переподключение камеры...')
            
            try {
              // Get new stream using provider
              const newStream = await getMediaStreamFromProvider()
              if (newStream && currentCall) {
                // Replace tracks in peer connection if available
                const peerConnection = (currentCall as MediaConnection & { peerConnection?: RTCPeerConnection }).peerConnection
                if (peerConnection) {
                  const senders = peerConnection.getSenders()
                  for (const sender of senders) {
                    if (sender.track?.kind === 'video') {
                      const newVideoTrack = newStream.getVideoTracks()[0]
                      if (newVideoTrack) {
                        await sender.replaceTrack(newVideoTrack)
                        console.log('[VideoCall] Replaced video track')
                      }
                    } else if (sender.track?.kind === 'audio') {
                      const newAudioTrack = newStream.getAudioTracks()[0]
                      if (newAudioTrack) {
                        await sender.replaceTrack(newAudioTrack)
                        console.log('[VideoCall] Replaced audio track')
                      }
                    }
                  }
                }
                toast.success('Камера переподключена')
              }
            } catch (error) {
              console.error('[VideoCall] Failed to reconnect stream:', error)
              toast.error('Не удалось переподключить камеру')
            }
          }
        }
      }
    }
    
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [status, localStream, currentCall, getMediaStreamFromProvider])

  // Monitor connection quality via WebRTC stats
  useEffect(() => {
    if (status !== 'connected' || !currentCall) {
      setConnectionQuality('unknown')
      return
    }

    const checkConnectionQuality = async () => {
      try {
        // Access the underlying RTCPeerConnection
        const peerConnection = (currentCall as MediaConnection & { peerConnection?: RTCPeerConnection }).peerConnection
        
        if (!peerConnection) {
          return
        }

        const stats = await peerConnection.getStats()
        let packetsLost = 0
        let packetsReceived = 0
        let roundTripTime = 0

        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            packetsLost = report.packetsLost || 0
            packetsReceived = report.packetsReceived || 0
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            roundTripTime = report.currentRoundTripTime || 0
          }
        })

        // Calculate packet loss percentage
        const totalPackets = packetsReceived + packetsLost
        const lossPercentage = totalPackets > 0 ? (packetsLost / totalPackets) * 100 : 0
        
        // Determine quality based on RTT and packet loss
        let quality: ConnectionQuality = 'good'
        
        if (roundTripTime > 0.3 || lossPercentage > 5) {
          quality = 'poor'
          // Show toast only on transition to poor
          if (connectionQuality !== 'poor') {
            toast.warning('Слабое соединение. Качество связи может быть низким.')
          }
        } else if (roundTripTime > 0.15 || lossPercentage > 2) {
          quality = 'medium'
        }

        setConnectionQuality(quality)
      } catch (err) {
        console.warn('[VideoCall] Failed to get connection stats:', err)
      }
    }

    // Check quality every 3 seconds
    statsIntervalRef.current = setInterval(checkConnectionQuality, 3000)
    checkConnectionQuality() // Initial check

    return () => {
      if (statsIntervalRef.current) {
        clearInterval(statsIntervalRef.current)
        statsIntervalRef.current = null
      }
    }
  }, [status, currentCall, connectionQuality])

// Answer incoming call - only signals via socket, actual PeerJS answer is in useEffect
  const handleAnswerCall = useCallback(async () => {
    if (!peerRef.current || !peerId) {
      console.error('[PeerJS] Peer not ready')
      return
    }
    
    console.log('[VideoCall] Answering call...')
    setStatus('connecting')
    
    // Use provider's getMediaStream
    const stream = await getMediaStreamFromProvider()
    
    if (stream) {
      setLocalStream(stream)
    }
    
    // Only signal via socket! PeerJS answer will be handled in useEffect below
    answerCallSocket(appointmentId, peerId)
  }, [peerId, appointmentId, answerCallSocket, getMediaStreamFromProvider, setLocalStream, setStatus])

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
      <div className="fixed inset-0 z-50 bg-black overflow-hidden">
        {/* Remote video (full screen) */}
        <div className="absolute inset-0">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
          
          {/* Fallback when no remote video */}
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
        </div>
        
        {/* Local video (picture-in-picture) */}
        <div className="absolute bottom-24 md:bottom-28 right-4 w-28 h-36 sm:w-32 sm:h-40 md:w-40 md:h-52 rounded-lg overflow-hidden border-2 border-white/20 shadow-lg bg-black z-10">
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            onPlay={() => setIsLocalVideoPlaying(true)}
            onPause={() => setIsLocalVideoPlaying(false)}
            className={cn(
              'w-full h-full object-cover',
              // Mirror local video for natural self-view
              'scale-x-[-1]',
              // Hide video element when disabled (but keep it in DOM for srcObject)
              !isVideoEnabled && 'opacity-0'
            )}
          />
          {/* Show placeholder when video is disabled OR not yet playing */}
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
            
            {/* Countdown timer */}
            <div 
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-sm font-mono',
                remainingSeconds > 60 && 'bg-green-500/20 text-green-400',
                remainingSeconds <= 60 && remainingSeconds > 0 && 'bg-yellow-500/20 text-yellow-400',
                remainingSeconds <= 0 && 'bg-red-500/20 text-red-400'
              )}
            >
              <Clock className="w-3.5 h-3.5" />
              {remainingSeconds <= 0 ? (
                <span>Время вышло</span>
              ) : (
                <span>{formatTime(remainingSeconds)}</span>
              )}
              {isTimerPaused && <span className="text-xs">(пауза)</span>}
            </div>
            
            {/* Connection quality indicator */}
            <div 
              className={cn(
                'flex items-center gap-1 px-2 py-0.5 rounded-full text-xs',
                connectionQuality === 'good' && 'bg-green-500/20 text-green-400',
                connectionQuality === 'medium' && 'bg-yellow-500/20 text-yellow-400',
                connectionQuality === 'poor' && 'bg-red-500/20 text-red-400',
                connectionQuality === 'unknown' && 'bg-gray-500/20 text-gray-400'
              )}
              title={
                connectionQuality === 'good' ? 'Отличное соединение' :
                connectionQuality === 'medium' ? 'Среднее соединение' :
                connectionQuality === 'poor' ? 'Слабое соединение' :
                'Про��ерка соединения...'
              }
            >
              {connectionQuality === 'poor' ? (
                <WifiOff className="w-3 h-3" />
              ) : (
                <Wifi className="w-3 h-3" />
              )}
              <span className="hidden sm:inline">
                {connectionQuality === 'good' && 'Отлично'}
                {connectionQuality === 'medium' && 'Средне'}
                {connectionQuality === 'poor' && 'Слабо'}
                {connectionQuality === 'unknown' && '...'}
              </span>
            </div>
          </div>
        </div>

        {/* Close button - top right */}
        <Button
          onClick={handleEndCallWithConfirm}
          variant="ghost"
          size="icon"
          className="absolute top-4 right-4 text-white hover:bg-white/20 z-10"
        >
          <X className="w-6 h-6" />
        </Button>

        {/* Controls - fixed at bottom */}
        <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 via-black/70 to-transparent pt-12 pb-6 px-4 z-10">
          <div className="flex justify-center items-center gap-3 flex-wrap">
            <Button
              onClick={() => toggleAudio()}
              variant={isAudioEnabled ? 'secondary' : 'destructive'}
              size="lg"
              className="rounded-full w-14 h-14 shrink-0"
              title={isAudioEnabled ? 'Выключить микрофон' : 'Включить микрофон'}
            >
              {isAudioEnabled ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}
            </Button>
            
            <Button
              onClick={() => toggleVideo()}
              variant={isVideoEnabled ? 'secondary' : 'destructive'}
              size="lg"
              className="rounded-full w-14 h-14 shrink-0"
              title={isVideoEnabled ? 'Выключить камеру' : 'Включить камеру'}
            >
              {isVideoEnabled ? <Video className="w-6 h-6" /> : <VideoOff className="w-6 h-6" />}
            </Button>
            
            {/* Pause timer button - doctor only */}
            {currentSenderType === 'doctor' && (
              <Button
                onClick={toggleTimerPause}
                variant={isTimerPaused ? 'default' : 'secondary'}
                size="lg"
                className="rounded-full w-14 h-14 shrink-0"
                title={isTimerPaused ? 'Продолжить время' : 'Остановить время'}
              >
                {isTimerPaused ? <Play className="w-6 h-6" /> : <Pause className="w-6 h-6" />}
              </Button>
            )}
            
            {/* End call button - for user */}
            {currentSenderType === 'user' && (
              <Button
                onClick={handleEndCallWithConfirm}
                variant="destructive"
                size="lg"
                className="rounded-full w-14 h-14 shrink-0"
                title="Завершить звонок"
              >
                <PhoneOff className="w-6 h-6" />
              </Button>
            )}
            
            {/* Complete consultation button - doctor only */}
            {currentSenderType === 'doctor' && (
              <Button
                onClick={handleCompleteConsultation}
                disabled={isEndingConsultation}
                variant="default"
                size="lg"
                className="rounded-full px-6 h-14 shrink-0 gap-2 bg-green-600 hover:bg-green-700"
                title="Завершить консультацию"
              >
                {isEndingConsultation ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
                <span className="hidden sm:inline">Завершить консультацию</span>
              </Button>
            )}
          </div>
        </div>

        {/* End call confirmation dialog */}
        <AlertDialog open={showEndCallConfirm} onOpenChange={setShowEndCallConfirm}>
          <AlertDialogContent className="z-[60]">
            <AlertDialogHeader>
              <AlertDialogTitle>Завершить звонок?</AlertDialogTitle>
              <AlertDialogDescription>
                Вы уверены, что хотите завершить звонок?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={cancelEndCall}>Нет</AlertDialogCancel>
              <AlertDialogAction onClick={confirmEndCall} variant="destructive">
                Да, завершить
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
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
