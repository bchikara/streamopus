'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import Header from '../components/Header';

export default function PricingPage() {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const plans = [
    {
      name: 'Free',
      description: 'Perfect for getting started',
      monthlyPrice: 0,
      annualPrice: 0,
      features: [
        'Up to 2 hours of recording per month',
        '720p video quality',
        'Basic editing tools',
        '2 GB cloud storage',
        'Watermarked exports',
        'Community support',
      ],
      limitations: [
        'No AI features',
        'Limited to 2 participants',
      ],
      cta: 'Get Started',
      popular: false,
    },
    {
      name: 'Creator',
      description: 'For serious content creators',
      monthlyPrice: 12,
      annualPrice: 120, // 2 months free
      features: [
        'Unlimited recording hours',
        '4K video quality',
        'Advanced editing suite',
        '100 GB cloud storage',
        'Watermark-free exports',
        'Up to 6 participants',
        'AI transcription',
        'Noise cancellation',
        'Priority support',
        '1080p live streaming',
      ],
      limitations: [],
      cta: 'Start Free Trial',
      popular: true,
    },
    {
      name: 'Team',
      description: 'For growing teams and businesses',
      monthlyPrice: 25,
      annualPrice: 250, // 2 months free
      features: [
        'Everything in Creator',
        'Unlimited participants',
        'Unlimited cloud storage',
        'Team collaboration tools',
        'Brand customization',
        'Advanced AI features',
        'API access',
        'Multi-language support',
        'Dedicated account manager',
        '4K live streaming',
        'White-label options',
        'SLA guarantee',
      ],
      limitations: [],
      cta: 'Start Free Trial',
      popular: false,
    },
  ];


  return (
    <div className="min-h-screen relative overflow-hidden">
      {/* Premium Animated Background */}
      <div className="fixed inset-0 z-0">
        <div className="absolute inset-0 bg-gradient-to-br from-opus-dark-900 via-opus-purple-900/10 to-opus-dark-900" />
        {/* Floating orbs */}
        <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-opus-purple-600/20 rounded-full blur-[128px] animate-pulse-slow" />
        <div className="absolute bottom-1/4 right-1/4 w-[600px] h-[600px] bg-opus-gold-500/15 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '1s' }} />
        <div className="absolute top-1/2 right-1/3 w-[400px] h-[400px] bg-opus-purple-500/10 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '2s' }} />
        {/* Grid overlay */}
        <div className="absolute inset-0 bg-[url('/grid.svg')] opacity-5" />
      </div>

      {/* Header */}
      <Header />

      <div className="relative z-10 max-w-7xl mx-auto px-6 py-16">
        {/* Header Section */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="text-center mb-12"
        >
          <h1 className="text-5xl md:text-6xl font-bold mb-4">
            Simple, <span className="gradient-text">Transparent</span> Pricing
          </h1>
          <p className="text-xl text-gray-300 mb-8">
            Start free, upgrade when you need more. No hidden fees.
          </p>

          {/* Billing Toggle */}
          <div className="inline-flex items-center gap-3 rounded-full p-1.5 bg-black/40 border border-white/5">
            {/* Monthly Button */}
            {billingCycle === 'monthly' ? (
              <div className="relative rounded-full p-[2px] bg-gradient-to-r from-opus-purple-600 to-opus-gold-500">
                <button
                  onClick={() => setBillingCycle('monthly')}
                  className="relative px-8 py-3 rounded-full transition-all font-semibold bg-opus-dark-900 text-white shadow-lg"
                >
                  Monthly
                </button>
              </div>
            ) : (
              <button
                onClick={() => setBillingCycle('monthly')}
                className="px-8 py-3 rounded-full transition-all font-semibold text-gray-400 hover:text-white"
              >
                Monthly
              </button>
            )}

            {/* Annual Button */}
            {billingCycle === 'annual' ? (
              <div className="relative rounded-full p-[2px] bg-gradient-to-r from-opus-purple-600 to-opus-gold-500">
                <button
                  onClick={() => setBillingCycle('annual')}
                  className="relative px-8 py-3 rounded-full transition-all font-semibold flex items-center gap-2 bg-opus-dark-900 text-white shadow-lg"
                >
                  Annual
                  <span className="text-xs px-2 py-1 rounded-full bg-green-500 text-white font-bold">
                    Save 17%
                  </span>
                </button>
              </div>
            ) : (
              <button
                onClick={() => setBillingCycle('annual')}
                className="px-8 py-3 rounded-full transition-all font-semibold flex items-center gap-2 text-gray-400 hover:text-white"
              >
                Annual
                <span className="text-xs px-2 py-1 rounded-full bg-green-500/20 text-green-400 font-bold">
                  Save 17%
                </span>
              </button>
            )}
          </div>
        </motion.div>

        {/* Pricing Cards */}
        <div className="grid md:grid-cols-3 gap-8 mb-16">
          {plans.map((plan, index) => (
            <motion.div
              key={plan.name}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: index * 0.1 }}
              className={`relative group ${
                plan.popular
                  ? 'md:-mt-4 md:mb-4'
                  : ''
              }`}
            >
              {plan.popular && (
                <div className="absolute -top-4 left-1/2 -translate-x-1/2 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 text-white text-sm font-semibold px-4 py-1 rounded-full glow z-10">
                  Most Popular
                </div>
              )}

              {/* Glow effect for popular plan */}
              {plan.popular && (
                <div className="absolute -inset-4 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 rounded-[32px] blur-3xl opacity-20 group-hover:opacity-30 transition-opacity duration-500" />
              )}

              <div className={`relative glass-dark rounded-[32px] p-8 h-full flex flex-col border-2 ${
                plan.popular ? 'border-opus-purple-500/50' : 'border-white/10'
              }`}>
                <div className="mb-6">
                  <h3 className="text-2xl font-bold text-white mb-2">{plan.name}</h3>
                  <p className="text-gray-400">{plan.description}</p>
                </div>

                <div className="mb-6">
                  <div className="flex items-baseline gap-2">
                    <span className="text-5xl font-bold gradient-text">
                      ${billingCycle === 'monthly' ? plan.monthlyPrice : Math.floor(plan.annualPrice / 12)}
                    </span>
                    <span className="text-gray-400">/month</span>
                  </div>
                  {billingCycle === 'annual' && plan.annualPrice > 0 && (
                    <p className="text-sm text-gray-400 mt-2">
                      Billed ${plan.annualPrice} annually
                    </p>
                  )}
                </div>

                <Link
                  href="/signup"
                  className="w-full py-3 rounded-xl font-semibold text-center transition-all mb-6 block glass-button hover:bg-white/10 text-white border border-white/10"
                >
                  {plan.cta}
                </Link>

                <div className="space-y-3 flex-1">
                  {plan.features.map((feature) => (
                    <div key={feature} className="flex items-start gap-3">
                      <svg
                        className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M5 13l4 4L19 7"
                        />
                      </svg>
                      <span className="text-gray-300">{feature}</span>
                    </div>
                  ))}
                  {plan.limitations.map((limitation) => (
                    <div key={limitation} className="flex items-start gap-3">
                      <svg
                        className="w-5 h-5 text-gray-600 flex-shrink-0 mt-0.5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M6 18L18 6M6 6l12 12"
                        />
                      </svg>
                      <span className="text-gray-500">{limitation}</span>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          ))}
        </div>

        {/* FAQ Section - Accordion */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.5 }}
          className="glass-dark rounded-[32px] p-8 mb-16 border-2 border-white/10"
        >
          <h2 className="text-3xl font-bold text-center mb-8 text-white">Frequently Asked Questions</h2>
          <div className="space-y-4">
            {[
              {
                question: 'Can I change plans anytime?',
                answer: 'Yes! You can upgrade or downgrade your plan at any time. Changes take effect immediately, and we\'ll prorate any charges or credits.'
              },
              {
                question: 'Is there a free trial?',
                answer: 'Yes! All paid plans include a 14-day free trial. No credit card required to start. You can explore all features risk-free.'
              },
              {
                question: 'What payment methods do you accept?',
                answer: 'We accept all major credit cards (Visa, Mastercard, American Express), PayPal, and bank transfers for annual plans.'
              },
              {
                question: 'What happens if I exceed my limits?',
                answer: 'We\'ll notify you before you reach your limits. You can upgrade anytime to get more capacity. Your service won\'t be interrupted.'
              },
              {
                question: 'Can I cancel my subscription anytime?',
                answer: 'Absolutely! You can cancel your subscription at any time from your account settings. No hidden fees or cancellation charges.'
              },
              {
                question: 'Do you offer refunds?',
                answer: 'Yes, we offer a 30-day money-back guarantee. If you\'re not satisfied, contact our support team for a full refund.'
              },
              {
                question: 'Is my data secure?',
                answer: 'Your data is encrypted end-to-end using industry-standard AES-256 encryption. We\'re SOC 2 certified and GDPR compliant.'
              },
              {
                question: 'Do you offer educational or non-profit discounts?',
                answer: 'Yes! We offer special pricing for educational institutions and non-profit organizations. Contact our sales team for details.'
              }
            ].map((faq, index) => (
              <div key={index} className="border-b border-white/5 last:border-0">
                <button
                  onClick={() => setOpenFaq(openFaq === index ? null : index)}
                  className="w-full py-4 flex items-center justify-between text-left group hover:text-opus-purple-400 transition-colors"
                >
                  <h3 className="text-lg font-semibold text-white group-hover:text-opus-purple-400 transition-colors">
                    {faq.question}
                  </h3>
                  <svg
                    className={`w-5 h-5 text-gray-400 group-hover:text-opus-purple-400 transition-all ${
                      openFaq === index ? 'rotate-180' : ''
                    }`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                <motion.div
                  initial={false}
                  animate={{
                    height: openFaq === index ? 'auto' : 0,
                    opacity: openFaq === index ? 1 : 0
                  }}
                  transition={{ duration: 0.3 }}
                  className="overflow-hidden"
                >
                  <p className="text-gray-300 pb-4 leading-relaxed">
                    {faq.answer}
                  </p>
                </motion.div>
              </div>
            ))}
          </div>
        </motion.div>

      </div>

      {/* Footer */}
      <footer className="relative z-10 container mx-auto px-6 py-16 border-t border-white/5">
        <div className="flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center glow shadow-2xl">
              <svg className="w-7 h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
              </svg>
            </div>
            <div>
              <div className="text-xl font-bold gradient-text">Opus</div>
              <div className="text-sm text-gray-500">Your creative masterpiece begins here</div>
            </div>
          </div>
          <div className="text-gray-400 text-sm">
            © 2025 Opus. All rights reserved. Made with passion for creators worldwide.
          </div>
        </div>
      </footer>
    </div>
  );
}
