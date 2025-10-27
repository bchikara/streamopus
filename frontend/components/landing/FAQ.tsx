'use client';

import { AnimatedSection } from './AnimatedSection';

export function FAQ() {
  const faqs = [
    {
      q: "How is Opus so fast?",
      a: "Opus uses progressive processing - we process your recording in chunks as you record, so 90% of the work is done before you even finish. Traditional platforms wait until you're done, then upload everything, then process. That's why we're 10x faster.",
    },
    {
      q: "Can I really export in 5 minutes?",
      a: "Yes! Because we process in the background while you record, your final export only takes 2-5 minutes of stitching. No 30-minute upload waits like other platforms.",
    },
    {
      q: "What's included in the free plan?",
      a: "2 hours of recording per month, 720p quality, 2 participants, basic AI features, and 5GB storage. Perfect for trying Opus risk-free!",
    },
    {
      q: "Can I cancel anytime?",
      a: "Absolutely! No contracts, no commitments. Cancel with one click from your dashboard. You'll keep access until your billing period ends.",
    },
    {
      q: "Do you offer refunds?",
      a: "Yes! If you're not satisfied within the first 30 days, contact support for a full refund. No questions asked.",
    },
    {
      q: "How does the AI Director work?",
      a: "Our AI automatically detects who's speaking, switches camera angles, removes silence and filler words, enhances audio quality, and even suggests the best moments for clips. It's like having a professional crew watching your back.",
    },
  ];

  return (
    <section className="container mx-auto px-6 py-32">
      <div className="max-w-4xl mx-auto">
        <AnimatedSection>
          <div className="text-center mb-20">
            <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
              <span className="text-sm font-semibold text-opus-gold-400">💬 GOT QUESTIONS?</span>
            </div>
            <h2 className="text-6xl md:text-7xl font-bold mb-6">
              Frequently Asked <span className="gradient-text">Questions</span>
            </h2>
          </div>
        </AnimatedSection>

        <div className="space-y-4">
          {faqs.map((faq, index) => (
            <AnimatedSection key={index}>
              <div className="card group cursor-pointer">
                <div className="flex items-start gap-4">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform">
                    <span className="text-white font-bold text-sm">Q</span>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-white mb-3">{faq.q}</h3>
                    <p className="text-gray-400 leading-relaxed">{faq.a}</p>
                  </div>
                </div>
              </div>
            </AnimatedSection>
          ))}
        </div>
      </div>
    </section>
  );
}
