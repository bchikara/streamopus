import { AnimatedBackground } from '@/components/landing/AnimatedBackground';
import { Navigation } from '@/components/landing/Navigation';
import { Hero } from '@/components/landing/Hero';
import { Stats } from '@/components/landing/Stats';
import { Features } from '@/components/landing/Features';
import { UseCases } from '@/components/landing/UseCases';
import { Comparison } from '@/components/landing/Comparison';
import { Pricing } from '@/components/landing/Pricing';
import { Testimonials } from '@/components/landing/Testimonials';
import { FAQ } from '@/components/landing/FAQ';
import { FinalCTA } from '@/components/landing/FinalCTA';
import { Footer } from '@/components/landing/Footer';

export default function Home() {
  return (
    <div className="min-h-screen relative overflow-hidden">
      {/* Animated Background - Client Component */}
      <AnimatedBackground />

      {/* Content */}
      <div className="relative z-10">
        {/* Navigation - Client Component */}
        <Navigation />

        {/* Hero Section - Server Component */}
        <Hero />

        {/* Stats Section - Server Component */}
        <Stats />

        {/* Features Section - Server Component */}
        <Features />

        {/* Use Cases Section - Server Component */}
        <UseCases />

        {/* Comparison Section - Server Component */}
        <Comparison />

        {/* Pricing Section - Server Component */}
        <Pricing />

        {/* Testimonials Section - Server Component */}
        <Testimonials />

        {/* FAQ Section - Server Component */}
        <FAQ />

        {/* Final CTA Section - Server Component */}
        <FinalCTA />

        {/* Footer - Server Component */}
        <Footer />
      </div>
    </div>
  );
}
