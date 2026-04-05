import type { Server as SocketIOServer } from 'socket.io'
import type { 
  AuthenticatedSocket, 
  CallSignalPayload, 
  CallAnswerPayload, 
  CallRejectPayload, 
  CallEndPayload,
  CallParticipantLeavingPayload,
  CallParticipantRejoiningPayload,
} from '../types'

/**
 * Handle initiating a call - notify the other party in the room
 */
export function createCallHandler(io: SocketIOServer) {
  return (socket: AuthenticatedSocket, data: CallSignalPayload) => {
    const { appointmentId, callerPeerId, callerName } = data
    const roomName = `appointment:${appointmentId}`
    
    // Check how many clients are in this room
    const room = io.sockets.adapter.rooms.get(roomName)
    const roomSize = room ? room.size : 0
    
    console.log(`[Socket] Call initiated in room ${roomName} by ${socket.data.senderType}:${socket.data.senderId}, peerId: ${callerPeerId}`)
    console.log(`[Socket] Room ${roomName} has ${roomSize} clients`)
    console.log(`[Socket] Clients in room:`, room ? Array.from(room) : [])
    
    // Broadcast to the room (excluding sender)
    socket.to(roomName).emit('incoming-call', {
      appointmentId,
      callerPeerId,
      callerName,
      callerType: socket.data.senderType,
      callerId: socket.data.senderId,
    })
    
    console.log(`[Socket] Emitted incoming-call to room ${roomName}`)
  }
}

/**
 * Handle call answer - notify the caller that the call was answered
 */
export function createCallAnswerHandler(io: SocketIOServer) {
  return (socket: AuthenticatedSocket, data: CallAnswerPayload) => {
    const { appointmentId, answerPeerId } = data
    const roomName = `appointment:${appointmentId}`
    
    console.log(`[Socket] Call answered in room ${roomName} by ${socket.data.senderType}:${socket.data.senderId}, peerId: ${answerPeerId}`)
    
    // Broadcast to the room (excluding sender) that call was answered
    socket.to(roomName).emit('call-answered', {
      appointmentId,
      answerPeerId,
      answererType: socket.data.senderType,
      answererId: socket.data.senderId,
    })
  }
}

/**
 * Handle call rejection
 */
export function createCallRejectHandler(io: SocketIOServer) {
  return (socket: AuthenticatedSocket, data: CallRejectPayload) => {
    const { appointmentId } = data
    const roomName = `appointment:${appointmentId}`
    
    console.log(`[Socket] Call rejected in room ${roomName} by ${socket.data.senderType}:${socket.data.senderId}`)
    
    socket.to(roomName).emit('call-rejected', {
      appointmentId,
      rejectedBy: socket.data.senderType,
    })
  }
}

/**
 * Handle call end
 */
export function createCallEndHandler(io: SocketIOServer) {
  return (socket: AuthenticatedSocket, data: CallEndPayload) => {
    const { appointmentId } = data
    const roomName = `appointment:${appointmentId}`
    
    console.log(`[Socket] Call ended in room ${roomName} by ${socket.data.senderType}:${socket.data.senderId}`)
    
    socket.to(roomName).emit('call-ended', {
      appointmentId,
      endedBy: socket.data.senderType,
    })
  }
}

/**
 * Handle participant leaving (page close/navigate away during call)
 */
export function createCallParticipantLeavingHandler(io: SocketIOServer) {
  return (socket: AuthenticatedSocket, data: CallParticipantLeavingPayload) => {
    const { appointmentId, participantType } = data
    const roomName = `appointment:${appointmentId}`
    
    console.log(`[Socket] Participant ${participantType} leaving call in room ${roomName}`)
    
    socket.to(roomName).emit('call-participant-left', {
      appointmentId,
      participantType,
    })
  }
}

/**
 * Handle participant rejoining (returning to page during active call)
 */
export function createCallParticipantRejoiningHandler(io: SocketIOServer) {
  return (socket: AuthenticatedSocket, data: CallParticipantRejoiningPayload) => {
    const { appointmentId, participantType, peerId } = data
    const roomName = `appointment:${appointmentId}`
    
    console.log(`[Socket] Participant ${participantType} rejoining call in room ${roomName} with peerId ${peerId}`)
    
    socket.to(roomName).emit('call-participant-rejoined', {
      appointmentId,
      participantType,
      peerId,
    })
  }
}
