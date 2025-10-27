'use client';

import Lottie from 'lottie-react';
import { AnimatedSection } from './AnimatedSection';
import rocketLaunchAnimation from '../../public/animations/rocket-launch.json';
import barChartAnimation from '../../public/animations/bar-chart.json';

export function Stats() {
  return (
    <section className="container mx-auto px-6 py-32 relative overflow-hidden">
      <div className="max-w-7xl mx-auto">
        {/* Section Header with Animation */}
        <AnimatedSection>
          <div className="text-center mb-20">
            <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
              <span className="text-sm font-semibold text-opus-gold-400">📊 BY THE NUMBERS</span>
            </div>
            <h2 className="text-6xl md:text-7xl font-bold mb-6">
              <span className="gradient-text">Explosive</span> Growth
            </h2>
            <p className="text-2xl text-gray-300 max-w-3xl mx-auto">
              Join thousands of creators who've switched to Opus for faster, better content creation
            </p>
          </div>
        </AnimatedSection>

        {/* Main Stats Grid */}
        <div className="grid md:grid-cols-2 gap-12 mb-20">
          {/* Left Side - Rocket Animation */}
          <AnimatedSection>
            <div className="card group relative overflow-hidden">
              <div className="absolute -right-8 -top-8 w-64 h-64 opacity-10 group-hover:opacity-20 transition-opacity">
                <Lottie animationData={rocketLaunchAnimation} loop={true} />
              </div>
              <div className="relative z-10">
                <div className="w-32 h-32 mx-auto mb-6 group-hover:scale-110 transition-transform duration-500">
                  <Lottie animationData={rocketLaunchAnimation} loop={true} />
                </div>
                <div className="text-7xl font-bold gradient-text mb-4 text-center">10x</div>
                <div className="text-2xl font-bold text-white mb-2 text-center">Faster Processing</div>
                <p className="text-gray-400 text-center text-lg">
                  Export in 5 minutes, not 30+. Progressive processing means your video is 90% done before you finish recording.
                </p>
              </div>
            </div>
          </AnimatedSection>

          {/* Right Side - Bar Chart Animation */}
          <AnimatedSection>
            <div className="card group relative overflow-hidden">
              <div className="absolute -left-8 -bottom-8 w-64 h-64 opacity-10 group-hover:opacity-20 transition-opacity">
                <Lottie animationData={barChartAnimation} loop={true} />
              </div>
              <div className="relative z-10">
                <div className="w-32 h-32 mx-auto mb-6 group-hover:scale-110 transition-transform duration-500">
                  <Lottie animationData={barChartAnimation} loop={true} />
                </div>
                <div className="text-7xl font-bold gradient-text mb-4 text-center">50%</div>
                <div className="text-2xl font-bold text-white mb-2 text-center">Lower Cost</div>
                <p className="text-gray-400 text-center text-lg">
                  Premium features at indie prices. Start free, upgrade to $12/mo. Riverside charges $19-75/mo for similar features.
                </p>
              </div>
            </div>
          </AnimatedSection>
        </div>

        {/* Secondary Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
          <AnimatedSection>
            <div className="card text-center group">
              <div className="text-5xl md:text-6xl font-bold gradient-text mb-3 group-hover:scale-110 transition-transform">&lt;5min</div>
              <div className="text-white font-semibold mb-1">Export Time</div>
              <div className="text-gray-400 text-sm">not 30+ min</div>
            </div>
          </AnimatedSection>

          <AnimatedSection>
            <div className="card text-center group">
              <div className="text-5xl md:text-6xl font-bold gradient-text mb-3 group-hover:scale-110 transition-transform">4K</div>
              <div className="text-white font-semibold mb-1">Max Quality</div>
              <div className="text-gray-400 text-sm">crystal clear</div>
            </div>
          </AnimatedSection>

          <AnimatedSection>
            <div className="card text-center group">
              <div className="text-5xl md:text-6xl font-bold gradient-text mb-3 group-hover:scale-110 transition-transform">99.9%</div>
              <div className="text-white font-semibold mb-1">Uptime</div>
              <div className="text-gray-400 text-sm">always available</div>
            </div>
          </AnimatedSection>

          <AnimatedSection>
            <div className="card text-center group">
              <div className="text-5xl md:text-6xl font-bold gradient-text mb-3 group-hover:scale-110 transition-transform">24/7</div>
              <div className="text-white font-semibold mb-1">Support</div>
              <div className="text-gray-400 text-sm">we're here</div>
            </div>
          </AnimatedSection>
        </div>
      </div>
    </section>
  );
}
