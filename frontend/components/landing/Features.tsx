'use client';

import Lottie from 'lottie-react';
import { AnimatedSection } from './AnimatedSection';
import speedRocketAnimation from '../../public/animations/speed-rocket.json';
import aiBrainAnimation from '../../public/animations/ai-brain.json';
import clockTimerAnimation from '../../public/animations/clock-timer.json';
import moneyStackAnimation from '../../public/animations/money-stack.json';
import cameraAnimation from '../../public/animations/camera.json';
import securityLockAnimation from '../../public/animations/security-lock.json';

export function Features() {
  const features = [
    {
      animation: speedRocketAnimation,
      title: 'Real-Time Preview',
      description: 'See your final output while recording. No waiting for uploads or processing. What you see is what you get.',
      color: 'from-opus-purple-600 to-opus-purple-500',
    },
    {
      animation: aiBrainAnimation,
      title: 'AI Director',
      description: 'AI automatically switches cameras, removes silence, enhances audio, and frames your shots perfectly. Like having a pro crew.',
      color: 'from-opus-gold-600 to-opus-gold-500',
    },
    {
      animation: clockTimerAnimation,
      title: 'Export in 5 Minutes',
      description: 'Progressive processing means 90% done before you finish recording. Export immediately, not in 30+ minutes.',
      color: 'from-opus-purple-600 to-opus-purple-500',
    },
    {
      animation: moneyStackAnimation,
      title: 'Better Pricing',
      description: 'Start free, upgrade to $12/mo. Riverside charges $19-75/mo. Get premium features at indie prices.',
      color: 'from-opus-gold-600 to-opus-gold-500',
    },
    {
      animation: cameraAnimation,
      title: 'Multi-Camera Support',
      description: 'Use DSLRs, webcams, phones, and screen share simultaneously. Professional multi-angle production made easy.',
      color: 'from-opus-purple-600 to-opus-purple-500',
    },
    {
      animation: securityLockAnimation,
      title: 'Secure & Private',
      description: 'End-to-end encryption, GDPR compliant, SOC 2 certified. Your data stays yours, always.',
      color: 'from-opus-gold-600 to-opus-gold-500',
    },
  ];

  return (
    <section id="features" className="container mx-auto px-6 py-32">
      <div className="max-w-7xl mx-auto">
        {/* Section Header */}
        <AnimatedSection>
          <div className="text-center mb-24">
            <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
              <span className="text-sm font-semibold text-opus-gold-400">✨ PREMIUM FEATURES</span>
            </div>
            <h2 className="text-6xl md:text-7xl font-bold mb-6">
              Why Choose <span className="gradient-text">Opus</span>?
            </h2>
            <p className="text-2xl text-gray-300 max-w-3xl mx-auto">
              Features that make us the #1 choice for professional creators
            </p>
          </div>
        </AnimatedSection>

        {/* Feature Grid */}
        <div className="grid md:grid-cols-3 gap-8">
          {features.map((feature, index) => (
            <AnimatedSection key={feature.title}>
              <div className="card group">
                <div className={`w-24 h-24 rounded-2xl bg-gradient-to-br ${feature.color} flex items-center justify-center mb-6 group-hover:scale-110 transition-all duration-300 shadow-2xl p-4`}>
                  <Lottie animationData={feature.animation} loop={true} />
                </div>
                <h3 className="text-2xl font-bold mb-4 text-white">{feature.title}</h3>
                <p className="text-gray-400 leading-relaxed text-lg">{feature.description}</p>
              </div>
            </AnimatedSection>
          ))}
        </div>
      </div>
    </section>
  );
}
