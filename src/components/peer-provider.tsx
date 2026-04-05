'use client'

import { createContext, useContext, useEffect, useRef, useCallback, type ReactNode } from 'react'
import { useCallStore } from '@/stores/call-store'
import { toast } from 'sonner'
import type Peer from 'peerjs'

interface PeerContextValue {
  initializePeer: (peerId: string) => Promise<Peer | null>
  getMediaStream: () => Promise<MediaStream | null>
  reconnectLocalStream: () => Promise<void>
  isInitialized: boolean
}

const PeerContext = createContext<PeerContextValue | null>(null)

interface PeerProviderProps {
  children: ReactNode
  currentSenderType: 'user' | 'doctor'
  currentSenderId: number
}

export function PeerProvider({ children, currentSenderType, currentSenderId }: PeerProviderProps) {
  const peerRef = useRef<Peer | null>(null)
  const isInitializedRef = useRef(false)
  
  const {
    setPeer,
    setPeerId,
    localStream,
    setLocalStream,
    toggleVideo,
  } = useCallStore()

  // Get media stream with fallback
  const getMediaStream = useCallback(async (): Promise<MediaStream | null> => {
    // If we already have a valid stream, return it
    if (localStream) {
      const tracks = localStream.getTracks()
      const allActive = tracks.every(t => t.readyState === 'live')
      if (allActive && tracks.length > 0) {
        console.log('[PeerProvider] Reusing existing stream')
        return localStream
      }
    }

    // Try to get new stream with video + audio
    try {
      console.log('[PeerProvider] Getting new video + audio stream...')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      })
      setLocalStream(stream)
      return stream
    } catch (err) {
      console.warn('[PeerProvider] Failed to get video + audio:', err)
    }
    
    // Fallback: try audio only
    try {
      console.log('[PeerProvider] Trying audio only...')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: true,
      })
      toggleVideo(false)
      toast.info('Камера недоступна, звонок будет только аудио')
      setLocalStream(stream)
      return stream
    } catch (err) {
      console.warn('[PeerProvider] Failed to get audio only:', err)
    }
    
    toast.error('Не удалось получить доступ к камере или микрофону')
    return null
  }, [localStream, setLocalStream, toggleVideo])

  // Reconnect local stream if tracks are inactive
  const reconnectLocalStream = useCallback(async () => {
    if (!localStream) return
    
    const tracks = localStream.getTracks()
    const allActive = tracks.every(t => t.readyState === 'live' && t.enabled)
    
    if (!allActive) {
      console.log('[PeerProvider] Stream tracks inactive, reconnecting...')
      toast.info('Переподключение камеры...')
      
      // Stop old tracks
      localStream.getTracks().forEach(t => t.stop())
      
      // Get new stream
      const newStream = await getMediaStream()
      if (newStream) {
        toast.success('Камера переподключена')
      }
    }
  }, [localStream, getMediaStream])

  // Initialize PeerJS
  const initializePeer = useCallback(async (peerId: string): Promise<Peer | null> => {
    // If peer already exists and is open, return it
    if (peerRef.current?.open && !peerRef.current.destroyed) {
      console.log('[PeerProvider] Reusing existing peer:', peerRef.current.id)
      return peerRef.current
    }
    
    // Clean up old peer if exists
    if (peerRef.current) {
      peerRef.current.destroy()
      peerRef.current = null
    }

    try {
      const { default: PeerJS } = await import('peerjs')
      
      const peerOptions = {
        debug: 2,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' },
          ],
        },
      }

      const newPeer = new PeerJS(peerId, peerOptions)
      
      return new Promise((resolve) => {
        newPeer.on('open', (id) => {
          console.log('[PeerProvider] Peer opened with ID:', id)
          peerRef.current = newPeer
          setPeer(newPeer)
          setPeerId(id)
          isInitializedRef.current = true
          resolve(newPeer)
        })

        newPeer.on('error', (err) => {
          console.error('[PeerProvider] Peer error:', err)
          if (err.type === 'unavailable-id') {
            // ID already taken, try with random suffix
            const newId = `${peerId}-${Math.random().toString(36).substr(2, 4)}`
            console.log('[PeerProvider] Retrying with new ID:', newId)
            initializePeer(newId).then(resolve)
          } else {
            resolve(null)
          }
        })

        newPeer.on('disconnected', () => {
          console.log('[PeerProvider] Peer disconnected, attempting reconnect...')
          if (!newPeer.destroyed) {
            newPeer.reconnect()
          }
        })

        // Timeout
        setTimeout(() => {
          if (!peerRef.current?.open) {
            console.warn('[PeerProvider] Peer initialization timeout')
            resolve(null)
          }
        }, 10000)
      })
    } catch (error) {
      console.error('[PeerProvider] Failed to initialize peer:', error)
      return null
    }
  }, [setPeer, setPeerId])

  // Handle visibility change - reconnect stream when tab becomes visible
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        reconnectLocalStream()
      }
    }
    
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [reconnectLocalStream])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      // Don't destroy peer on unmount - keep it alive for navigation
      // It will be destroyed when the user leaves /lk entirely
    }
  }, [])

  const value: PeerContextValue = {
    initializePeer,
    getMediaStream,
    reconnectLocalStream,
    isInitialized: isInitializedRef.current,
  }

  return (
    <PeerContext.Provider value={value}>
      {children}
    </PeerContext.Provider>
  )
}

export function usePeer() {
  const context = useContext(PeerContext)
  if (!context) {
    throw new Error('usePeer must be used within a PeerProvider')
  }
  return context
}
