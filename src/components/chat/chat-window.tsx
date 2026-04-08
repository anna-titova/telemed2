'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { Send, ArrowLeft, Paperclip, X, FileIcon, Loader2, Video, Clock, CheckCircle2, Upload, AlertCircle, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MessageBubble } from './message-bubble'
import { useSocket } from '@/components/socket-provider'
import { useChatStore } from '@/stores/chat-store'
import type { ApiAppointment } from '@/lib/api/types'
import type { ApiMessageAttachment } from '@/lib/api/messages'
import { getSenderType, getSenderId } from '@/lib/api/messages'
import { cn } from '@/lib/utils'
import { getBaseUrl } from '@/lib/api/fetch'
import { VideoCall } from './video-call'
import { useCallStore } from '@/stores/call-store'
import { getCountdownParts, formatCountdown } from '@/lib/utils/date'
import { AppointmentsApi } from '@/lib/api/appointments'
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface ChatWindowProps {
  appointment: ApiAppointment
  currentSenderType: 'user' | 'doctor'
  currentSenderId: number
  onBack?: () => void
  onAppointmentCompleted?: (appointmentId: number) => void
}

export function ChatWindow({
  appointment,
  currentSenderType,
  currentSenderId,
  onBack,
  onAppointmentCompleted,
}: ChatWindowProps) {
  const [inputValue, setInputValue] = useState('')
  const [isTyping, setIsTyping] = useState(false)
  const [isTabVisible, setIsTabVisible] = useState(true)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploadedAttachment, setUploadedAttachment] = useState<ApiMessageAttachment | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [countdownParts, setCountdownParts] = useState(() => 
    getCountdownParts(appointment.date, appointment.time)
  )
  const [showCompleteDialog, setShowCompleteDialog] = useState(false)
  const [isCompleting, setIsCompleting] = useState(false)
  const [localStatus, setLocalStatus] = useState(appointment.status)
  const [showConsultationTypeDialog, setShowConsultationTypeDialog] = useState(false)
  const [consultationType, setConsultationType] = useState<'video' | 'chat' | null>(null)
  // Video saving state
  const [isSavingVideo, setIsSavingVideo] = useState(false)
  const [videoSaveProgress, setVideoSaveProgress] = useState(0)
  const [videoSaveStatus, setVideoSaveStatus] = useState<'uploading' | 'processing' | 'saving' | 'done' | 'error' | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null)

  const { sendMessage, joinRoom, leaveRoom, markAsRead, startTyping, stopTyping, isConnected } = useSocket()
  const { messages, loadMessages, loadingMessages, typingUsers, setActiveChat } = useChatStore()
  const { status: callStatus, setStatus: setCallStatus } = useCallStore()

  const appointmentMessages = messages[appointment.id] || []
  const isLoading = loadingMessages[appointment.id]
  const typingUser = typingUsers[appointment.id]

  // Get the other party name
  const otherPartyName = currentSenderType === 'user' 
    ? appointment.doctorName || 'Врач'
    : appointment.userName || 'Пациент'

  // Update countdown every second
  useEffect(() => {
    setCountdownParts(getCountdownParts(appointment.date, appointment.time))
    const timer = setInterval(() => {
      setCountdownParts(getCountdownParts(appointment.date, appointment.time))
    }, 1000)
    return () => clearInterval(timer)
  }, [appointment.date, appointment.time])

  // Sync local status when appointment changes
  useEffect(() => {
    setLocalStatus(appointment.status)
  }, [appointment.status])

  const isCompleted = localStatus === 'completed'
  const canSendMessages = currentSenderType === 'doctor' || !isCompleted

  // Handle complete appointment
  const handleCompleteAppointment = async () => {
    setIsCompleting(true)
    try {
      await AppointmentsApi.complete(appointment.id)
      setLocalStatus('completed')
      setShowCompleteDialog(false)
      onAppointmentCompleted?.(appointment.id)
    } catch (error) {
      console.error('Failed to complete appointment:', error)
      alert('Не удалось завершить консультацию')
    } finally {
      setIsCompleting(false)
    }
  }

  // Track tab visibility
  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsTabVisible(document.visibilityState === 'visible')
    }
    
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [])

  // Join room and load messages on mount - only when appointment changes
  useEffect(() => {
    setActiveChat(appointment.id)
    joinRoom(appointment.id)
    loadMessages(appointment.id)

    return () => {
      leaveRoom(appointment.id)
      setActiveChat(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointment.id])
  
  // Mark as read when chat opens and tab is visible
  useEffect(() => {
    if (isTabVisible) {
      markAsRead(appointment.id)
    }
  }, [appointment.id, isTabVisible, markAsRead])

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [appointmentMessages])

  // Mark as read when new messages arrive - ONLY if tab is visible
  useEffect(() => {
    if (appointmentMessages.length > 0 && isTabVisible) {
      markAsRead(appointment.id)
    }
  }, [appointmentMessages.length, appointment.id, markAsRead, isTabVisible])

  // Mark as read when tab becomes visible
  useEffect(() => {
    if (isTabVisible && appointmentMessages.length > 0) {
      markAsRead(appointment.id)
    }
  }, [isTabVisible, appointmentMessages.length, appointment.id, markAsRead])

  // Clear attachment when appointment changes
  useEffect(() => {
    setSelectedFile(null)
    setUploadedAttachment(null)
    setIsUploading(false)
  }, [appointment.id])

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    await uploadFile(file)
    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleRemoveAttachment = () => {
    setSelectedFile(null)
    setUploadedAttachment(null)
  }

  const handleTyping = useCallback(() => {
    if (!isTyping) {
      setIsTyping(true)
      startTyping(appointment.id)
    }

    // Clear existing timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
    }

    // Set new timeout to stop typing
    typingTimeoutRef.current = setTimeout(() => {
      setIsTyping(false)
      stopTyping(appointment.id)
    }, 2000)
  }, [isTyping, appointment.id, startTyping, stopTyping])

  const handleSend = () => {
    const text = inputValue.trim()
    const hasAttachment = uploadedAttachment !== null
    
    console.log('[v0] handleSend called:', { text, hasAttachment, uploadedAttachment, isUploading, selectedFile: selectedFile?.name })
    
    // Need either text or attachment
    if (!text && !hasAttachment) {
      console.log('[v0] Blocked: no text and no attachment')
      return
    }
    
    // Don't send while uploading
    if (isUploading) {
      console.log('[v0] Blocked: still uploading')
      return
    }

    console.log('[v0] Sending message...')
    sendMessage(appointment.id, text, uploadedAttachment?.id)
    setInputValue('')
    setSelectedFile(null)
    setUploadedAttachment(null)
    setIsTyping(false)
    stopTyping(appointment.id)

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
    // Shift+Enter allows new line (default behavior)
  }

  // Handle paste from clipboard (Ctrl+V for images)
  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items
    if (!items) return

    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        const file = item.getAsFile()
        if (file) {
          await uploadFile(file)
        }
        return
      }
    }
  }

  // Handle drag and drop
  const [isDragging, setIsDragging] = useState(false)

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)

    const files = e.dataTransfer?.files
    if (files && files.length > 0) {
      await uploadFile(files[0])
    }
  }

  // Shared upload function
  const uploadFile = async (file: File) => {
    // Max 10MB
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Файл слишком большой. Максимальный размер: 10MB')
      return
    }

    setSelectedFile(file)
    setIsUploading(true)

    try {
      const formData = new FormData()
      formData.append('file', file)

      const baseUrl = getBaseUrl()
      const response = await fetch(`${baseUrl}/api/media`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      })

      if (!response.ok) {
        throw new Error('Ошибка загрузки файла')
      }

      const data = await response.json()
      setUploadedAttachment({
        id: data.doc.id,
        url: data.doc.url,
        filename: data.doc.filename,
        mimeType: data.doc.mimeType,
        filesize: data.doc.filesize,
        width: data.doc.width,
        height: data.doc.height,
      })
    } catch (err) {
      console.error('Upload error:', err)
      toast.error('Не удалось загрузить файл')
      setSelectedFile(null)
    } finally {
      setIsUploading(false)
    }
  }

  const handleStartConsultationClick = () => {
    setShowConsultationTypeDialog(true)
  }

  // Check camera/microphone permissions before starting video call
  const checkMediaPermissions = async (): Promise<boolean> => {
    try {
      // Try to get media stream to check permissions
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: true, 
        audio: true 
      })
      // Stop tracks immediately - we just needed to check permissions
      stream.getTracks().forEach(track => track.stop())
      return true
    } catch (error) {
      const err = error as DOMException
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        toast.error('Выдайте доступ к микрофону и камере для видеозвонка')
      } else if (err.name === 'NotFoundError') {
        toast.error('Камера или микрофон не найдены на устройстве')
      } else {
        toast.error('Не удалось получить доступ к камере и микрофону')
      }
      return false
    }
  }

  const handleStartVideoConsultation = async () => {
    // First check media permissions
    const hasPermissions = await checkMediaPermissions()
    if (!hasPermissions) {
      return // Don't proceed if no permissions
    }
    
    setShowConsultationTypeDialog(false)
    setConsultationType('video')
    setLocalStatus('in_progress')
    // Update status on backend
    try {
      await fetch(`${getBaseUrl()}/api/appointments/${appointment.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'in_progress' }),
      })
    } catch (error) {
      console.error('Failed to update appointment status:', error)
    }
    setCallStatus('calling')
  }

  const handleStartChatConsultation = async () => {
    setShowConsultationTypeDialog(false)
    setConsultationType('chat')
    setLocalStatus('in_progress')
    // Update status on backend
    try {
      await fetch(`${getBaseUrl()}/api/appointments/${appointment.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'in_progress' }),
      })
      toast.success('Консультация начата в чате')
    } catch (error) {
      console.error('Failed to update appointment status:', error)
      toast.error('Не удалось начать консультацию')
    }
  }

  // Handle consultation complete from VideoCall (with recording)
  const handleConsultationComplete = useCallback(async (recordingBlob: Blob | null) => {
    // First, upload the recording if we have one
    if (recordingBlob && recordingBlob.size > 0) {
      setIsSavingVideo(true)
      setVideoSaveProgress(0)
      setVideoSaveStatus('uploading')
      
      try {
        // Upload video to media with progress tracking
        const formData = new FormData()
        formData.append('file', recordingBlob, `consultation-${appointment.id}-${Date.now()}.webm`)
        formData.append('alt', `Запись консультации #${appointment.id}`)
        
        // Use XMLHttpRequest for progress tracking
        const uploadPromise = new Promise<{ ok: boolean; data?: { doc?: { id: number } } }>((resolve) => {
          const xhr = new XMLHttpRequest()
          
          xhr.upload.addEventListener('progress', (e) => {
            if (e.lengthComputable) {
              const percent = Math.round((e.loaded / e.total) * 100)
              setVideoSaveProgress(percent)
            }
          })
          
          xhr.addEventListener('load', () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              try {
                const data = JSON.parse(xhr.responseText)
                resolve({ ok: true, data })
              } catch {
                resolve({ ok: false })
              }
            } else {
              resolve({ ok: false })
            }
          })
          
          xhr.addEventListener('error', () => {
            resolve({ ok: false })
          })
          
          xhr.open('POST', `${getBaseUrl()}/api/media`)
          xhr.withCredentials = true
          xhr.send(formData)
        })
        
        const uploadResult = await uploadPromise
        
        if (uploadResult.ok) {
          setVideoSaveStatus('processing')
          const mediaId = uploadResult.data?.doc?.id
          
          // Update appointment with recording
          if (mediaId) {
            setVideoSaveStatus('saving')
            await fetch(`${getBaseUrl()}/api/appointments/${appointment.id}`, {
              method: 'PATCH',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ recording: mediaId }),
            })
          }
          
          setVideoSaveStatus('done')
          toast.success('Запись консультации сохранена')
        } else {
          setVideoSaveStatus('error')
          toast.error('Не удалось сохранить запись')
        }
      } catch (error) {
        console.error('[ChatWindow] Failed to upload recording:', error)
        setVideoSaveStatus('error')
        toast.error('Ошибка при сохранении записи')
      } finally {
        // Keep sidebar visible for a moment after completion
        setTimeout(() => {
          setIsSavingVideo(false)
          setVideoSaveStatus(null)
        }, 2000)
      }
    }
    
    // Complete the appointment
    try {
      await AppointmentsApi.complete(appointment.id)
      setLocalStatus('completed')
      onAppointmentCompleted?.(appointment.id)
      toast.success('Консультация завершена')
    } catch (error) {
      console.error('[ChatWindow] Failed to complete appointment:', error)
      toast.error('Не удалось завершить консультацию')
    }
  }, [appointment.id, onAppointmentCompleted])

  // Get slot duration from doctor data
  const getDurationMinutes = (): number => {
    const doctor = typeof appointment.doctor === 'object' ? appointment.doctor : null
    const slotDuration = doctor?.slotDuration
    return slotDuration ? parseInt(slotDuration, 10) : 30
  }

  return (
    <div 
      className={cn(
        "flex flex-col h-full bg-background relative",
        isDragging && "ring-2 ring-primary ring-inset"
      )}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Global drag overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-50 bg-primary/10 backdrop-blur-sm flex items-center justify-center pointer-events-none">
          <div className="bg-card border-2 border-dashed border-primary rounded-xl p-8 flex flex-col items-center gap-3">
            <Upload className="w-12 h-12 text-primary" />
            <p className="text-lg font-medium text-foreground">Отпустите файл для загрузки</p>
            <p className="text-sm text-muted-foreground">Поддерживаются изображения и документы до 10MB</p>
          </div>
        </div>
      )}
      
      {/* Video Call Overlay */}
      <VideoCall
        appointmentId={appointment.id}
        currentSenderType={currentSenderType}
        currentSenderId={currentSenderId}
        otherPartyName={otherPartyName}
        durationMinutes={getDurationMinutes()}
        onConsultationComplete={handleConsultationComplete}
      />
      
      {/* Video Saving Sidebar */}
      {isSavingVideo && (
        <div className="fixed right-4 top-1/2 -translate-y-1/2 z-50 w-72 bg-card border border-border rounded-xl shadow-2xl overflow-hidden">
          <div className="p-4 border-b border-border bg-muted/50">
            <div className="flex items-center gap-3">
              <div className={cn(
                'w-10 h-10 rounded-full flex items-center justify-center',
                videoSaveStatus === 'done' ? 'bg-green-100' : 
                videoSaveStatus === 'error' ? 'bg-red-100' : 'bg-primary/10'
              )}>
                {videoSaveStatus === 'done' ? (
                  <CheckCircle2 className="w-5 h-5 text-green-600" />
                ) : videoSaveStatus === 'error' ? (
                  <AlertCircle className="w-5 h-5 text-red-600" />
                ) : (
                  <Upload className="w-5 h-5 text-primary" />
                )}
              </div>
              <div>
                <h3 className="font-semibold text-sm text-foreground">
                  {videoSaveStatus === 'done' ? 'Готово!' : 
                   videoSaveStatus === 'error' ? 'Ошибка' : 
                   'Сохранение записи'}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {videoSaveStatus === 'uploading' && 'Загрузка видео...'}
                  {videoSaveStatus === 'processing' && 'Обработка...'}
                  {videoSaveStatus === 'saving' && 'Сохранение в базу...'}
                  {videoSaveStatus === 'done' && 'Запись сохранена'}
                  {videoSaveStatus === 'error' && 'Не удалось сохранить'}
                </p>
              </div>
            </div>
          </div>
          
          <div className="p-4">
            {/* Progress bar */}
            {videoSaveStatus === 'uploading' && (
              <div className="space-y-2">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Прогресс загрузки</span>
                  <span className="font-mono">{videoSaveProgress}%</span>
                </div>
                <div className="h-2 bg-muted rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-primary rounded-full transition-all duration-300 ease-out"
                    style={{ width: `${videoSaveProgress}%` }}
                  />
                </div>
              </div>
            )}
            
            {/* Processing/Saving indicator */}
            {(videoSaveStatus === 'processing' || videoSaveStatus === 'saving') && (
              <div className="flex items-center justify-center py-2">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
              </div>
            )}
            
            {/* Done state */}
            {videoSaveStatus === 'done' && (
              <p className="text-sm text-center text-green-600">
                Видео консультации успешно сохранено
              </p>
            )}
            
            {/* Error state */}
            {videoSaveStatus === 'error' && (
              <p className="text-sm text-center text-red-600">
                Попробуйте сохранить запись позже
              </p>
            )}
          </div>
        </div>
      )}
      
      {/* Header */}
      <div className="flex flex-col border-b border-border bg-card">
        {/* Countdown banner - prominent */}
        {countdownParts && !isCompleted && (
          <div className="px-5 py-4 bg-green-50 border-b border-green-200">
            <div className="flex items-center gap-2 mb-1">
              {appointment.specialty && (
                <span className="text-sm font-medium text-green-800">{appointment.specialty}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-green-500" />
              </span>
              <span className="text-base font-semibold text-green-800">
                Консультация начнется через{' '}
                <span className="font-bold font-mono tabular-nums">{formatCountdown(countdownParts)}</span>
              </span>
            </div>
          </div>
        )}
        
        {/* In progress banner */}
        {localStatus === 'in_progress' && !isCompleted && (
          <div className="px-5 py-4 bg-blue-50 border-b border-blue-200">
            {appointment.specialty && (
              <span className="text-sm font-medium text-blue-800 block mb-1">{appointment.specialty}</span>
            )}
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-500" />
              </span>
              <span className="text-base font-semibold text-blue-800">
                Консультация в процессе
                {consultationType === 'chat' && ' (чат)'}
                {consultationType === 'video' && ' (видео)'}
              </span>
            </div>
          </div>
        )}
        
        {/* Completed banner */}
        {isCompleted && (
          <div className="px-5 py-4 bg-muted border-b border-border">
            {appointment.specialty && (
              <span className="text-sm font-medium text-muted-foreground block mb-1">{appointment.specialty}</span>
            )}
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-muted-foreground" />
              <span className="text-base font-semibold text-muted-foreground">Консультация завершена</span>
            </div>
          </div>
        )}
        
        {/* Main header row */}
        <div className="flex items-center gap-3 px-4 py-3">
          {onBack && (
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 md:hidden"
              onClick={onBack}
            >
              <ArrowLeft className="w-5 h-5" />
            </Button>
          )}
          <div className="flex-1 min-w-0">
            <h2 className="font-semibold text-foreground truncate">{otherPartyName}</h2>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{appointment.date}, {appointment.time}</span>
            </div>
          </div>
          
          {/* Complete button for doctor - show when consultation is in progress */}
          {currentSenderType === 'doctor' && !isCompleted && localStatus === 'in_progress' && (
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 text-xs gap-1.5"
              onClick={() => setShowCompleteDialog(true)}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Завершить консультацию</span>
            </Button>
          )}
          
          {/* Start consultation button - only for doctor when not started */}
          {currentSenderType === 'doctor' && !isCompleted && localStatus !== 'in_progress' && (
            <Button
              variant="default"
              size="sm"
              className="shrink-0 gap-1.5"
              onClick={handleStartConsultationClick}
              disabled={!isConnected}
            >
              <Video className="w-4 h-4" />
              <span className="hidden sm:inline">Начать консультацию</span>
            </Button>
          )}
          
          {/* Video call button - for doctor when consultation is in progress */}
          {currentSenderType === 'doctor' && !isCompleted && localStatus === 'in_progress' && callStatus === 'idle' && (
            <Button
              variant="default"
              size="sm"
              className="shrink-0 gap-1.5"
              onClick={() => setCallStatus('calling')}
              disabled={!isConnected}
            >
              <Video className="w-4 h-4" />
              <span className="hidden sm:inline">Видеозвонок</span>
            </Button>
          )}
          <div className={cn(
            'w-2 h-2 rounded-full shrink-0',
            isConnected ? 'bg-green-500' : 'bg-muted-foreground'
          )} />
        </div>
      </div>
      
      {/* Complete confirmation dialog */}
      <AlertDialog open={showCompleteDialog} onOpenChange={setShowCompleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Завершить консультацию?</AlertDialogTitle>
            <AlertDialogDescription>
              После завершения консультации пациент больше не сможет отправлять сообщения в этот чат. 
              Вы по-прежнему сможете просматривать историю переписки и приложенные материалы.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isCompleting}>Отмена</AlertDialogCancel>
            <AlertDialogAction 
              onClick={handleCompleteAppointment}
              disabled={isCompleting}
              className="bg-primary"
            >
              {isCompleting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Завершение...
                </>
              ) : (
                'Завершить'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Consultation type selection dialog */}
      <Dialog open={showConsultationTypeDialog} onOpenChange={setShowConsultationTypeDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Начать консультацию</DialogTitle>
            <DialogDescription>
              Выберите способ проведения консультации
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-4 py-4">
            <Button
              variant="outline"
              className="h-auto py-6 flex flex-col items-center gap-3 hover:bg-primary/5 hover:border-primary"
              onClick={handleStartVideoConsultation}
            >
              <Video className="w-8 h-8 text-primary" />
              <div className="text-center">
                <div className="font-semibold">Видеозвонок</div>
                <div className="text-xs text-muted-foreground">Провести видеоконсультацию</div>
              </div>
            </Button>
            <Button
              variant="outline"
              className="h-auto py-6 flex flex-col items-center gap-3 hover:bg-primary/5 hover:border-primary"
              onClick={handleStartChatConsultation}
            >
              <MessageSquare className="w-8 h-8 text-primary" />
              <div className="text-center">
                <div className="font-semibold">В чате</div>
                <div className="text-xs text-muted-foreground">Общение в текстовом чате</div>
              </div>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {isLoading ? (
          <div className="flex items-center justify-center h-full">
            <div className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
          </div>
        ) : appointmentMessages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <p className="text-muted-foreground text-sm">
              Нет сообщений
            </p>
            <p className="text-muted-foreground text-xs mt-1">
              Начните диалог, отправив первое сообщение
            </p>
          </div>
        ) : (
          appointmentMessages.map((message) => {
            const senderType = getSenderType(message)
            const senderId = getSenderId(message)
            const isOwn = senderType === currentSenderType && senderId === currentSenderId
            return (
              <MessageBubble
                key={message.id}
                message={message}
                isOwn={isOwn}
              />
            )
          })
        )}
        
        {/* Typing indicator */}
        {typingUser && typingUser.senderType !== currentSenderType && (
          <div className="flex items-center gap-2 text-muted-foreground text-sm">
            <div className="flex gap-1">
              <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
            </div>
            <span>{otherPartyName} печатает...</span>
          </div>
        )}
        
        {/* Recording display */}
        {appointment.recording && typeof appointment.recording === 'object' && appointment.recording.url && (
          <div className="my-4 p-4 rounded-xl border border-border bg-card">
            <div className="flex items-center gap-2 mb-3 text-sm font-medium text-foreground">
              <Video className="w-4 h-4 text-primary" />
              <span>Запись консультации</span>
            </div>
            <video
              src={appointment.recording.url}
              controls
              className="w-full max-h-80 rounded-lg bg-black"
            >
              Ваш браузе�� не поддерживает воспроизведение видео
            </video>
          </div>
        )}
        
        <div ref={messagesEndRef} />
      </div>

      {/* Input area */}
      <div className="p-4 border-t border-border bg-card">
        {/* Completed notice for client */}
        {isCompleted && currentSenderType === 'user' && (
          <div className="flex items-center gap-2 p-3 mb-3 rounded-lg bg-muted text-muted-foreground text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Консультация завершена. Вы можете просматривать историю переписки и приложенные материалы.</span>
          </div>
        )}
        
        {/* Attachment preview */}
        {selectedFile && canSendMessages && (
          <div className="mb-3 p-2 bg-muted rounded-lg flex items-center gap-2">
            {uploadedAttachment && uploadedAttachment.mimeType?.startsWith('image/') ? (
              <img 
                src={uploadedAttachment.url} 
                alt={selectedFile.name}
                className="w-12 h-12 object-cover rounded"
              />
            ) : (
              <div className="w-12 h-12 bg-background rounded flex items-center justify-center">
                <FileIcon className="w-6 h-6 text-muted-foreground" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm truncate">{selectedFile.name}</p>
              <p className="text-xs text-muted-foreground">
                {isUploading ? 'Загрузка...' : `${(selectedFile.size / 1024).toFixed(1)} KB`}
              </p>
            </div>
            {isUploading ? (
              <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
            ) : (
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0"
                onClick={handleRemoveAttachment}
              >
                <X className="w-4 h-4" />
              </Button>
            )}
          </div>
        )}
        
        {canSendMessages ? (
          <div className="flex items-end gap-2">
            {/* Hidden file input */}
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileSelect}
              accept="image/*,.pdf,.doc,.docx,.txt"
            />
            
            {/* Attach button */}
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0 mb-0.5"
              onClick={() => fileInputRef.current?.click()}
              disabled={!isConnected || isUploading}
            >
              <Paperclip className="w-4 h-4" />
            </Button>
            
            <textarea
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value)
                handleTyping()
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder="Введите сообщение... (Shift+Enter для новой строки)"
              className="flex-1 min-h-[40px] max-h-[120px] px-3 py-2 rounded-md border border-input bg-background text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!isConnected}
              rows={1}
              style={{ height: 'auto' }}
              onInput={(e) => {
                const target = e.target as HTMLTextAreaElement
                target.style.height = 'auto'
                target.style.height = Math.min(target.scrollHeight, 120) + 'px'
              }}
            />
            <Button
              onClick={handleSend}
              disabled={(!inputValue.trim() && !uploadedAttachment) || !isConnected || isUploading}
              size="icon"
              className="shrink-0 mb-0.5"
            >
              <Send className="w-4 h-4" />
            </Button>
          </div>
        ) : null}
        {!isConnected && canSendMessages && (
          <p className="text-xs text-destructive mt-2">
            Нет подключения к серверу. Переподключение...
          </p>
        )}
      </div>
    </div>
  )
}
