'use client';

import { AnimatedSection } from './AnimatedSection';

export function Testimonials() {
  const testimonials = [
    {
      quote: "Opus cut my post-production time from 3 hours to 30 minutes. The AI director is insane!",
      author: "Sarah Chen",
      role: "Tech Podcast Host",
      avatar: "SC",
      rating: 5,
    },
    {
      quote: "Opus is incredibly fast and affordable. The real-time preview is a total game-changer for my workflow.",
      author: "Marcus Johnson",
      role: "YouTube Creator",
      avatar: "MJ",
      rating: 5,
    },
    {
      quote: "As a solo creator, the AI features feel like having a whole production crew. Worth every penny!",
      author: "Emily Rodriguez",
      role: "Education Content Creator",
      avatar: "ER",
      rating: 5,
    },
  ];

  return (
    <section className="container mx-auto px-6 py-32 bg-gradient-to-b from-transparent via-opus-gold-900/5 to-transparent">
      <div className="max-w-7xl mx-auto">
        <AnimatedSection>
          <div className="text-center mb-20">
            <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
              <span className="text-sm font-semibold text-opus-purple-400">❤️ LOVED BY CREATORS</span>
            </div>
            <h2 className="text-6xl md:text-7xl font-bold mb-6">
              What Creators <span className="gradient-text">Say</span>
            </h2>
            <p className="text-2xl text-gray-300">Real feedback from real users</p>
          </div>
        </AnimatedSection>

        <div className="grid md:grid-cols-3 gap-8">
          {testimonials.map((testimonial, index) => (
            <AnimatedSection key={index}>
              <div className="card">
                <div className="flex gap-1 mb-4">
                  {[...Array(testimonial.rating)].map((_, i) => (
                    <svg key={i} className="w-5 h-5 text-opus-gold-400" fill="currentColor" viewBox="0 0 20 20">
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                    </svg>
                  ))}
                </div>
                <p className="text-gray-300 text-lg mb-6 leading-relaxed">"{testimonial.quote}"</p>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-full bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center font-bold">
                    {testimonial.avatar}
                  </div>
                  <div>
                    <div className="text-white font-semibold">{testimonial.author}</div>
                    <div className="text-gray-400 text-sm">{testimonial.role}</div>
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
