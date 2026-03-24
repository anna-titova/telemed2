import 'dotenv/config'
import { PeerServer } from 'peer'

const PEER_PORT = parseInt(process.env.PEER_PORT || '3002', 10)
// PeerServer автоматически добавляет /peerjs, поэтому передаём только базовый путь
const PEER_PATH = (process.env.PEER_PATH || '/peerjs')
  .replace(/\/+$/, '') // Убираем trailing slash
  .replace(/\/peerjs\/?$/, '') // Убираем /peerjs с конца
const NEXT_URL = process.env.SERVER_URL || 'http://localhost:3000'
const ALLOWED_ORIGINS = process.env.SOCKET_ALLOWED_ORIGINS?.replace(/\/+$/, '') || 'http://localhost:3000'

// Create PeerJS server for WebRTC signaling
const peerServer = PeerServer({
  port: PEER_PORT,
  path: PEER_PATH,
  // Allow all origins for development
  corsOptions: {
    origin: '*', // Allow all origins in dev
    credentials: true,
  },
})

console.log(`[PeerJS] CORS allowed origins: ${ALLOWED_ORIGINS}`)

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
