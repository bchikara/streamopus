'use client';

import Link from 'next/link';
import Lottie from 'lottie-react';
import { AnimatedSection } from './AnimatedSection';
import GoogleOneTap from '../../app/components/GoogleOneTap';
import podcastStudioAnimation from '../../public/animations/podcast-studio.json';
import soundWavesAnimation from '../../public/animations/sound-waves.json';
import recordingIndicatorAnimation from '../../public/animations/recording-indicator.json';
import speedRocketAnimation from '../../public/animations/speed-rocket.json';
import aiBrainAnimation from '../../public/animations/ai-brain.json';

export function Hero() {
  return (
    <section className="relative min-h-screen flex items-center overflow-hidden">
      {/* Background decorative elements */}
      <div className="absolute inset-0 z-0">
        <div className="absolute top-20 left-10 w-96 h-96 bg-opus-purple-600/20 rounded-full blur-[128px] animate-pulse-slow" />
        <div className="absolute bottom-20 right-10 w-[500px] h-[500px] bg-opus-gold-500/20 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '1s' }} />
        <div className="absolute top-1/2 left-1/3 w-64 h-64 bg-opus-purple-400/10 rounded-full blur-[100px] animate-pulse-slow" style={{ animationDelay: '2s' }} />
      </div>

      <div className="container mx-auto px-6 py-20 relative z-10">
        <div className="max-w-7xl mx-auto">
          {/* Split Screen Layout */}
          <div className="grid lg:grid-cols-2 gap-16 items-center">

            {/* Left Side - Content */}
            <div className="space-y-10">
              {/* Badge */}
              <AnimatedSection>
                <div className="inline-flex items-center gap-3 glass-card px-6 py-3 rounded-full group hover:scale-105 transition-transform">
                  <div className="w-3 h-3 rounded-full bg-opus-gold-400 animate-pulse" />
                  <span className="text-sm font-bold text-white">10x Faster • 50% Cheaper</span>
                  <div className="w-6 h-6">
                    <Lottie animationData={recordingIndicatorAnimation} loop={true} />
                  </div>
                </div>
              </AnimatedSection>

              {/* Headline */}
              <AnimatedSection>
                <h1 className="text-6xl md:text-7xl lg:text-8xl font-bold leading-[1.05] tracking-tight">
                  Create Your
                  <br />
                  <span className="gradient-text inline-block mt-2">Masterpiece</span>
                  <br />
                  <span className="text-white">In Minutes</span>
                </h1>
              </AnimatedSection>

              {/* Description */}
              <AnimatedSection>
                <p className="text-xl md:text-2xl text-gray-300 font-light leading-relaxed max-w-xl">
                  Professional recording studio powered by AI.
                  <span className="text-opus-purple-400 font-medium"> Record</span>,
                  <span className="text-opus-gold-400 font-medium"> edit</span>, and
                  <span className="text-white font-medium"> export</span> in real-time.
                </p>
              </AnimatedSection>

              {/* Feature Pills */}
              <AnimatedSection>
                <div className="flex flex-wrap gap-3">
                  <div className="glass-card px-5 py-2.5 rounded-full flex items-center gap-2 group hover:scale-105 transition-transform">
                    <div className="w-5 h-5">
                      <Lottie animationData={speedRocketAnimation} loop={true} />
                    </div>
                    <span className="text-sm font-semibold text-gray-200">Real-time Preview</span>
                  </div>
                  <div className="glass-card px-5 py-2.5 rounded-full flex items-center gap-2 group hover:scale-105 transition-transform">
                    <div className="w-5 h-5">
                      <Lottie animationData={aiBrainAnimation} loop={true} />
                    </div>
                    <span className="text-sm font-semibold text-gray-200">AI Director</span>
                  </div>
                  <div className="glass-card px-5 py-2.5 rounded-full flex items-center gap-2">
                    <svg className="w-4 h-4 text-opus-gold-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span className="text-sm font-semibold text-gray-200">Export in 5min</span>
                  </div>
                </div>
              </AnimatedSection>

              {/* CTA Buttons */}
              <AnimatedSection>
                <div className="flex flex-col sm:flex-row gap-4 pt-4">
                  <Link href="/signup">
                    <button className="btn-primary text-lg px-10 py-5 group text-white shadow-2xl hover:shadow-opus-purple-500/50 w-full sm:w-auto">
                      <span className="flex items-center justify-center gap-3">
                        <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24">
                          <circle cx="12" cy="12" r="10" className="opacity-20" />
                          <path d="M10 8l6 4-6 4V8z" />
                        </svg>
                        Start Recording Free
                        <svg className="w-5 h-5 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                        </svg>
                      </span>
                    </button>
                  </Link>
                  <Link href="#demo">
                    <button className="btn-secondary px-10 py-5 text-lg text-white hover:scale-105 transition-transform w-full sm:w-auto">
                      <span className="flex items-center justify-center gap-3">
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        Watch Demo
                      </span>
                    </button>
                  </Link>
                </div>
              </AnimatedSection>

              {/* Trust Indicators */}
              <AnimatedSection>
                <div className="flex flex-wrap gap-6 pt-2">
                  <div className="flex items-center gap-2 text-gray-400 text-sm">
                    <svg className="w-5 h-5 text-green-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>No credit card</span>
                  </div>
                  <div className="flex items-center gap-2 text-gray-400 text-sm">
                    <svg className="w-5 h-5 text-green-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>2 hours free</span>
                  </div>
                  <div className="flex items-center gap-2 text-gray-400 text-sm">
                    <svg className="w-5 h-5 text-green-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>Cancel anytime</span>
                  </div>
                </div>
              </AnimatedSection>
            </div>

            {/* Right Side - Animated Visual */}
            <AnimatedSection>
              <div className="relative lg:h-[700px] flex items-center justify-center">
                {/* Main Animation Card */}
                <div className="relative group w-full max-w-2xl">
                  {/* Glow Effect */}
                  <div className="absolute -inset-8 bg-gradient-to-r from-opus-purple-600 via-opus-purple-500 to-opus-gold-500 rounded-[60px] blur-3xl opacity-40 group-hover:opacity-50 transition-opacity duration-500" />

                  {/* Glass Card */}
                  <div className="relative glass-dark rounded-[40px] p-6 border-2 border-white/10 backdrop-blur-xl">
                    <div className="aspect-square bg-gradient-to-br from-opus-dark-800 via-opus-dark-900 to-black rounded-[32px] flex items-center justify-center relative overflow-hidden">

                      {/* Background Pattern */}
                      <div className="absolute inset-0 bg-[url('/grid.svg')] opacity-5" />

                      {/* Sound Waves Background */}
                      <div className="absolute inset-0 opacity-10">
                        <Lottie animationData={soundWavesAnimation} loop={true} />
                      </div>

                      {/* Main Animation */}
                      <div className="relative z-10 w-full h-full flex items-center justify-center p-8">
                        <div className="w-full h-full group-hover:scale-105 transition-transform duration-700">
                          <Lottie animationData={podcastStudioAnimation} loop={true} />
                        </div>
                      </div>

                      {/* Floating Info Cards */}
                      <div className="absolute top-6 left-6 glass-card px-4 py-2 rounded-xl animate-float">
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                          <span className="text-xs font-semibold text-white">Recording</span>
                        </div>
                      </div>

                      <div className="absolute top-6 right-6 glass-card px-4 py-2 rounded-xl animate-float" style={{ animationDelay: '0.5s' }}>
                        <div className="flex items-center gap-2">
                          <svg className="w-4 h-4 text-opus-gold-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                          </svg>
                          <span className="text-xs font-semibold text-white">AI Active</span>
                        </div>
                      </div>

                      <div className="absolute bottom-6 left-1/2 -translate-x-1/2 glass-card px-5 py-2 rounded-xl animate-float" style={{ animationDelay: '1s' }}>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-opus-purple-400">4K</span>
                          <div className="w-1 h-1 rounded-full bg-gray-600" />
                          <span className="text-xs font-semibold text-white">60fps</span>
                          <div className="w-1 h-1 rounded-full bg-gray-600" />
                          <span className="text-xs font-semibold text-opus-gold-400">Studio Quality</span>
                        </div>
                      </div>

                      {/* Decorative Blobs */}
                      <div className="absolute top-12 left-12 w-32 h-32 bg-opus-purple-600/30 rounded-full blur-3xl animate-pulse" />
                      <div className="absolute bottom-12 right-12 w-40 h-40 bg-opus-gold-500/30 rounded-full blur-3xl animate-pulse" style={{ animationDelay: '1s' }} />
                    </div>
                  </div>
                </div>
              </div>
            </AnimatedSection>

          </div>
        </div>
      </div>

      {/* Scroll Indicator */}
      <AnimatedSection>
        <div className="absolute bottom-12 left-1/2 -translate-x-1/2 z-20">
          <div className="flex flex-col items-center gap-2 animate-bounce">
            <span className="text-xs text-gray-500 font-semibold tracking-wider">SCROLL</span>
            <svg className="w-6 h-6 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
            </svg>
          </div>
        </div>
      </AnimatedSection>
    </section>
  );
}
