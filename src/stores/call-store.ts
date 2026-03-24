import { create } from 'zustand'
import type Peer from 'peerjs'
import type { MediaConnection } from 'peerjs'

export type CallStatus = 'idle' | 'calling' | 'incoming' | 'connecting' | 'connected' | 'ended'

interface CallState {
  // PeerJS instance
  peer: Peer | null
  peerId: string | null
  
  // Call state
  status: CallStatus
  currentCall: MediaConnection | null
  
  // Streams
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  
  // Call info
  appointmentId: number | null
  remotePeerId: string | null
  callerName: string | null
  
  // Video/Audio toggles
  isVideoEnabled: boolean
  isAudioEnabled: boolean
  
  // Actions
  setPeer: (peer: Peer | null) => void
  setPeerId: (peerId: string | null) => void
  setStatus: (status: CallStatus) => void
  setCurrentCall: (call: MediaConnection | null) => void
  setLocalStream: (stream: MediaStream | null) => void
  setRemoteStream: (stream: MediaStream | null) => void
  setAppointmentId: (id: number | null) => void
  setRemotePeerId: (peerId: string | null) => void
  setCallerName: (name: string | null) => void
  toggleVideo: (enabled?: boolean) => void
  toggleAudio: (enabled?: boolean) => void
  
  // Complex actions
  startCall: (appointmentId: number, remotePeerId: string) => void
  receiveCall: (call: MediaConnection, callerName: string, appointmentId: number) => void
  endCall: () => void
  reset: () => void
}

const initialState = {
  peer: null as Peer | null,
  peerId: null as string | null,
  status: 'idle' as CallStatus,
  currentCall: null as MediaConnection | null,
  localStream: null as MediaStream | null,
  remoteStream: null as MediaStream | null,
  appointmentId: null as number | null,
  remotePeerId: null as string | null,
  callerName: null as string | null,
  isVideoEnabled: true,
  isAudioEnabled: true,
}

export const useCallStore = create<CallState>((set, get) => ({
  ...initialState,

  setPeer: (peer) => set({ peer }),
  setPeerId: (peerId) => set({ peerId }),
  setStatus: (status) => set({ status }),
  setCurrentCall: (call) => set({ currentCall: call }),
  setLocalStream: (stream) => set({ localStream: stream }),
  setRemoteStream: (stream) => set({ remoteStream: stream }),
  setAppointmentId: (id) => set({ appointmentId: id }),
  setRemotePeerId: (peerId) => set({ remotePeerId: peerId }),
  setCallerName: (name) => set({ callerName: name }),
  
  toggleVideo: (enabled?: boolean) => {
    const { localStream, isVideoEnabled } = get()
    const newValue = enabled !== undefined ? enabled : !isVideoEnabled
    if (localStream) {
      localStream.getVideoTracks().forEach((track) => {
        track.enabled = newValue
      })
    }
    set({ isVideoEnabled: newValue })
  },
  
  toggleAudio: (enabled?: boolean) => {
    const { localStream, isAudioEnabled } = get()
    const newValue = enabled !== undefined ? enabled : !isAudioEnabled
    if (localStream) {
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = newValue
      })
    }
    set({ isAudioEnabled: newValue })
  },

  startCall: (appointmentId, remotePeerId) => {
    set({ 
      appointmentId,
      remotePeerId,
      status: 'calling',
    })
  },

  receiveCall: (call, callerName, appointmentId) => {
    set({
      currentCall: call,
      callerName,
      appointmentId,
      status: 'incoming',
    })
  },

  endCall: () => {
    const { currentCall, localStream, remoteStream } = get()
    
    // Close the peer call
    if (currentCall) {
      currentCall.close()
    }
    
    // Stop all tracks
    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop())
    }
    if (remoteStream) {
      remoteStream.getTracks().forEach((track) => track.stop())
    }
    
    set({
      status: 'ended',
      currentCall: null,
      localStream: null,
      remoteStream: null,
      remotePeerId: null,
      callerName: null,
      appointmentId: null,
      isVideoEnabled: true,
      isAudioEnabled: true,
    })
    
    // Reset to idle after a short delay
    setTimeout(() => {
      set({ status: 'idle' })
    }, 1000)
  },

  reset: () => {
    const { currentCall, localStream, remoteStream, peer } = get()
    
    if (currentCall) currentCall.close()
    if (localStream) localStream.getTracks().forEach((track) => track.stop())
    if (remoteStream) remoteStream.getTracks().forEach((track) => track.stop())
    if (peer) peer.destroy()
    
    set(initialState)
  },
}))
