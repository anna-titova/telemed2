import React from "react"
import type { Metadata } from 'next'
import { AppInit } from '@/components/app-init'
import { Toaster } from '@/components/ui/sonner'
import { GlobalCallProvider } from '@/components/global-call-provider'
import { GlobalVideoCallOverlay } from '@/components/global-video-call-overlay'

import './globals.css'


export const metadata: Metadata = {
  title: 'smartcardio Телемедицина',
  description: 'Онлайн консультации с лучшими врачами. Запишитесь на прием не выходя из дома.',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="ru" >
      <body className={`font-sans antialiased`} >
        <AppInit />
        <GlobalCallProvider>
          <Toaster position="top-center" richColors />
          <GlobalVideoCallOverlay />
          {children}
        </GlobalCallProvider>
      </body>
    </html>
  )
}
