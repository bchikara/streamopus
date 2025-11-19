import type { Metadata } from 'next'
import './globals.css'
import { RootProvider } from '@/components'

export const metadata: Metadata = {
  title: 'Opus - Your Creative Masterpiece Begins Here',
  description: 'Professional podcast & video recording platform. Record like a pro, edit at the speed of thought.',
  keywords: ['podcast', 'recording', 'video', 'streaming', 'opus', 'content creation'],
  authors: [{ name: 'Opus' }],
  openGraph: {
    title: 'Opus - Your Creative Masterpiece Begins Here',
    description: 'Professional podcast & video recording platform',
    type: 'website',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body className="antialiased" suppressHydrationWarning>
        <RootProvider>
          {children}
        </RootProvider>
      </body>
    </html>
  )
}
