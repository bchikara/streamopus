import type { Metadata, Viewport } from 'next'
import { Fraunces, Figtree, IBM_Plex_Mono, Inter } from 'next/font/google'
import './globals.css'
import { RootProvider } from '@/components'
import { SkipLink } from '@/components/SkipLink'
import { ViewAsBanner } from '@/components/tape/admin/ViewAsBanner'
import { siteUrl } from '@/lib/seo/site'

// Cue type system (research-driven): Fraunces = warm editorial display serif
// (headlines only), Figtree = humanist sans body (General Sans stand-in, since
// General Sans is Fontshare-only — swap later via next/font/local if desired).
const fontDisplay = Fraunces({
  subsets: ['latin'],
  variable: '--font-display',
  axes: ['opsz', 'SOFT', 'WONK'],
  preload: false,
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
  preload: false,
  display: 'swap',
})

const fontCockpitMono = IBM_Plex_Mono({
  subsets: ['latin'],
  variable: '--font-cockpit-mono',
  preload: false,
  weight: ['400', '500'],
  display: 'swap',
})

// viewportFit cover lets fixed bars sit above the iPhone home indicator (env(safe-area-inset-bottom)).
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' }

// Defaults for every page; the public pages (landing, pricing) set their own
// title and description. metadataBase makes share-card and canonical links absolute.
export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: 'Cue: record, clip and publish from one place',
  description: 'Record guests in full quality, go live, and get clips, captions and posts back from every recording. Free to start.',
  applicationName: 'Cue',
  openGraph: { type: 'website', siteName: 'Cue', locale: 'en_US' },
  twitter: { card: 'summary_large_image' },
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
