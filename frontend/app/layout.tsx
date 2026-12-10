import type { Metadata, Viewport } from 'next'
import { Fraunces, Figtree, IBM_Plex_Mono, Inter } from 'next/font/google'
import './globals.css'
import { RootProvider } from '@/components'
import { SkipLink } from '@/components/SkipLink'
import { ViewAsBanner } from '@/components/tape/admin/ViewAsBanner'

// Cue type system (research-driven): Fraunces = warm editorial display serif
// (headlines only), Figtree = humanist sans body (General Sans stand-in, since
// General Sans is Fontshare-only — swap later via next/font/local if desired).
const fontDisplay = Fraunces({
  subsets: ['latin'],
  variable: '--font-display',
  axes: ['opsz', 'SOFT', 'WONK'],
  // variable weight required when axes are specified
  display: 'swap',
})

const fontBody = Figtree({
  subsets: ['latin'],
  variable: '--font-body',
  weight: ['400', '500', '600'],
  display: 'swap',
})

// Inter for the older screens. next/font serves it from Cue itself, so no
// page asks Google's servers for a font (that shares the visitor's address).
const fontLegacy = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
})

const fontCockpitMono = IBM_Plex_Mono({
  subsets: ['latin'],
  variable: '--font-cockpit-mono',
  weight: ['400', '500'],
  display: 'swap',
})

// viewportFit cover lets fixed bars sit above the iPhone home indicator (env(safe-area-inset-bottom)).
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' }

export const metadata: Metadata = {
  title: 'Cue — The all-in-one creator studio',
  description: 'Record in studio quality, go live and multistream, edit, and grow your community — without juggling five tools. One platform, from first take to live audience.',
  keywords: ['creator studio', 'recording', 'live streaming', 'multistream', 'auto-clips', 'transcription', 'podcast', 'Cue'],
  authors: [{ name: 'Cue' }],
  openGraph: {
    title: 'Cue — The all-in-one creator studio',
    description: 'Record studio-quality, go live and multistream, auto-clip, and grow — from one platform.',
    type: 'website',
    siteName: 'Cue',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Cue — The all-in-one creator studio',
    description: 'Record studio-quality, go live and multistream, auto-clip, and grow — from one platform.',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={`${fontDisplay.variable} ${fontBody.variable} ${fontCockpitMono.variable} ${fontLegacy.variable}`} suppressHydrationWarning>
      <head>
      </head>
      <body className="antialiased" suppressHydrationWarning>
        <SkipLink />
        <RootProvider>
          <ViewAsBanner />
          {children}
        </RootProvider>
      </body>
    </html>
  )
}
