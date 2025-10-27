'use client';

import Link from 'next/link';
import { AnimatedSection } from './AnimatedSection';

export function FinalCTA() {
  return (
    <section className="container mx-auto px-6 py-32">
      <AnimatedSection>
        <div className="max-w-5xl mx-auto">
          <div className="relative group">
            {/* Mega glow */}
            <div className="absolute -inset-8 bg-gradient-to-r from-opus-purple-600 via-opus-purple-500 to-opus-gold-500 rounded-[48px] blur-3xl opacity-30 group-hover:opacity-40 transition-opacity duration-500" />

            {/* CTA Card */}
            <div className="relative glass-dark rounded-[40px] p-16 border-2 border-white/10 text-center">
              <h2 className="text-6xl md:text-7xl font-bold mb-8 leading-tight">
                Ready to Create Your{' '}
                <span className="gradient-text">Masterpiece</span>?
              </h2>
              <p className="text-2xl text-gray-300 mb-12 max-w-3xl mx-auto leading-relaxed">
                Join thousands of creators who've switched to Opus for faster, better, and more affordable recording.
              </p>
              <Link href="/signup">
                <button className="btn-primary text-xl px-16 py-6 shadow-2xl">
                  <span className="flex items-center gap-3">
                    Start Free Today
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                    </svg>
                  </span>
                </button>
              </Link>
              <p className="mt-8 text-gray-400">No credit card required • 2 hours free • Cancel anytime</p>
            </div>
          </div>
        </div>
      </AnimatedSection>
    </section>
  );
}
