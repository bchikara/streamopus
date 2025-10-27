'use client';

import Link from 'next/link';
import { AnimatedSection } from './AnimatedSection';

export function Pricing() {
  const plans = [
    {
      name: 'Free',
      price: '$0',
      period: 'forever',
      description: 'Perfect for trying out Opus',
      features: [
        '2 hours recording/month',
        '720p quality',
        '2 participants',
        'Basic AI features',
        '5GB storage',
        'Community support',
      ],
      cta: 'Start Free',
      popular: false,
    },
    {
      name: 'Creator',
      price: '$12',
      period: '/month',
      description: 'For serious content creators',
      features: [
        '10 hours recording/month',
        '1080p quality',
        '4 participants',
        'All AI features included',
        '50GB storage',
        'Priority email support',
        'No watermark',
        'Background processing',
      ],
      cta: 'Start Creator',
      popular: true,
    },
    {
      name: 'Pro',
      price: '$24',
      period: '/month',
      description: 'For professionals & teams',
      features: [
        'Unlimited recording hours',
        '4K quality',
        '8 participants',
        'Advanced AI director',
        '200GB storage',
        '24/7 priority support',
        'White-label option',
        'Multi-camera support',
        'Custom integrations',
      ],
      cta: 'Start Pro',
      popular: false,
    },
  ];

  return (
    <section id="pricing" className="container mx-auto px-6 py-32">
      <div className="max-w-7xl mx-auto">
        <AnimatedSection>
          <div className="text-center mb-20">
            <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
              <span className="text-sm font-semibold text-opus-gold-400">💎 SIMPLE, TRANSPARENT PRICING</span>
            </div>
            <h2 className="text-6xl md:text-7xl font-bold mb-6">
              Choose Your <span className="gradient-text">Plan</span>
            </h2>
            <p className="text-2xl text-gray-300 max-w-3xl mx-auto">
              Start free, upgrade when you need more. Cancel anytime.
            </p>
          </div>
        </AnimatedSection>

        <div className="grid md:grid-cols-3 gap-8 max-w-6xl mx-auto">
          {plans.map((plan, index) => (
            <AnimatedSection key={plan.name}>
              <div className={`relative ${plan.popular ? 'md:-mt-4 md:mb-4' : ''}`}>
                {plan.popular && (
                  <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 z-10">
                    <div className="bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 px-4 py-1 rounded-full text-sm font-semibold">
                      MOST POPULAR
                    </div>
                  </div>
                )}
                <div className={`card h-full flex flex-col ${plan.popular ? 'border-2 border-opus-purple-500 scale-105' : ''}`}>
                  <div className="text-center mb-6">
                    <h3 className="text-2xl font-bold text-white mb-2">{plan.name}</h3>
                    <p className="text-gray-400 text-sm mb-4">{plan.description}</p>
                    <div className="flex items-end justify-center gap-1">
                      <span className="text-5xl font-bold gradient-text">{plan.price}</span>
                      <span className="text-gray-400 mb-2">{plan.period}</span>
                    </div>
                  </div>
                  <ul className="space-y-4 mb-8 flex-1">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-3">
                        <svg className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                        </svg>
                        <span className="text-gray-300">{feature}</span>
                      </li>
                    ))}
                  </ul>
                  <Link href="/signup">
                    <button className={plan.popular ? 'btn-primary w-full' : 'btn-secondary w-full'}>
                      {plan.cta}
                    </button>
                  </Link>
                </div>
              </div>
            </AnimatedSection>
          ))}
        </div>
      </div>
    </section>
  );
}
