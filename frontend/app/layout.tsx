import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import './globals.css'
import { RootProvider } from '@/components'
import { SkipLink } from '@/components/SkipLink'
import { ViewAsBanner } from '@/components/tape/admin/ViewAsBanner'
import { siteUrl } from '@/lib/seo/site'

// Cue type system (research-driven): Fraunces = warm editorial display serif
// (headlines only), Figtree = humanist sans body (General Sans stand-in, since
// General Sans is Fontshare-only).
// Every font is a file in app/fonts (licences in app/fonts/LICENSES.md), so a
// build never calls Google and no page asks Google's servers for a font.
// The files are Google Fonts' own, with the same axes and characters it served.
const fontDisplay = localFont({
  src: './fonts/fraunces-variable.woff2',
  variable: '--font-display',
  // Variable: weight 100-900 with the opsz, SOFT and WONK axes.
  weight: '100 900',
  preload: false,
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
})

const fontBody = localFont({
  src: [
    { path: './fonts/figtree-variable.woff2', weight: '400', style: 'normal' },
    { path: './fonts/figtree-variable.woff2', weight: '500', style: 'normal' },
    { path: './fonts/figtree-variable.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-body',
  display: 'swap',
})

// Inter for the older screens.
const fontLegacy = localFont({
  src: './fonts/inter-variable.woff2',
  variable: '--font-inter',
  weight: '100 900',
  preload: false,
  display: 'swap',
})

const fontCockpitMono = localFont({
  src: [
    { path: './fonts/ibm-plex-mono-400.woff2', weight: '400', style: 'normal' },
    { path: './fonts/ibm-plex-mono-500.woff2', weight: '500', style: 'normal' },
  ],
  variable: '--font-cockpit-mono',
  preload: false,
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
