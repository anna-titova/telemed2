import 'dotenv/config'
import { PeerServer } from 'peer'

const PEER_PORT = parseInt(process.env.PEER_PORT || '3002', 10)
const PEER_PATH = process.env.PEER_PATH || '/peerjs'
const NEXT_URL = process.env.SERVER_URL || 'http://localhost:3000'

// Create PeerJS server for WebRTC signaling
const peerServer = PeerServer({
  port: PEER_PORT,
  path: PEER_PATH,
  // Allow all origins for development
  corsOptions: {
    origin: [NEXT_URL, 'http://localhost:3000'],
    credentials: true,
  },
})

peerServer.on('connection', (client) => {
  console.log(`[PeerJS] Client connected: ${client.getId()}`)
})

peerServer.on('disconnect', (client) => {
  console.log(`[PeerJS] Client disconnected: ${client.getId()}`)
})

peerServer.on('error', (error) => {
  console.error('[PeerJS] Server error:', error)
})

console.log(`[PeerJS] Server started on port ${PEER_PORT}`)
console.log(`[PeerJS] Path: ${PEER_PATH}`)
console.log(`[PeerJS] Accepting connections from: ${NEXT_URL}`)
