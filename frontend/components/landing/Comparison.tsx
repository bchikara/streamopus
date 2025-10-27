'use client';

import { AnimatedSection } from './AnimatedSection';

export function Comparison() {
  const comparisonData = [
    { feature: 'Real-time Preview', opus: true, competitor: false },
    { feature: 'Export Time', opus: '5 minutes', competitor: '30+ minutes' },
    { feature: 'AI Director', opus: 'Included', competitor: 'Extra cost' },
    { feature: 'Processing Speed', opus: '10x faster', competitor: 'Standard' },
    { feature: 'Starting Price', opus: 'Free', competitor: '$15-25/mo' },
    { feature: 'Pro Price', opus: '$24/mo', competitor: '$50-100/mo' },
    { feature: 'Background Upload', opus: true, competitor: false },
    { feature: '4K Recording', opus: 'Pro plan', competitor: 'Premium only' },
    { feature: 'Multi-camera Support', opus: true, competitor: 'Limited' },
    { feature: 'Offline Mode', opus: true, competitor: false },
  ];

  return (
    <section className="container mx-auto px-6 py-32 bg-gradient-to-b from-transparent via-opus-purple-900/5 to-transparent">
      <div className="max-w-6xl mx-auto">
        <AnimatedSection>
          <div className="text-center mb-16">
            <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
              <span className="text-sm font-semibold text-opus-purple-400">⚡ THE DIFFERENCE IS CLEAR</span>
            </div>
            <h2 className="text-6xl md:text-7xl font-bold mb-6">
              Opus vs <span className="text-gray-500">Traditional Platforms</span>
            </h2>
            <p className="text-2xl text-gray-300">See why creators are making the switch</p>
          </div>
        </AnimatedSection>

        <AnimatedSection>
          <div className="glass-card rounded-3xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-white/10">
                    <th className="p-6 text-left text-gray-400 font-medium">Feature</th>
                    <th className="p-6 text-center">
                      <div className="inline-flex items-center gap-2 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 px-4 py-2 rounded-full">
                        <span className="font-bold">Opus</span>
                      </div>
                    </th>
                    <th className="p-6 text-center text-gray-500 font-medium">Other Platforms</th>
                  </tr>
                </thead>
                <tbody>
                  {comparisonData.map((row, index) => (
                    <tr key={index} className="border-b border-white/5 hover:bg-white/5 transition-colors">
                      <td className="p-6 text-white font-medium">{row.feature}</td>
                      <td className="p-6 text-center">
                        {typeof row.opus === 'boolean' ? (
                          row.opus ? (
                            <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-green-500/20">
                              <svg className="w-5 h-5 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                              </svg>
                            </div>
                          ) : (
                            <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-red-500/20">
                              <svg className="w-5 h-5 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </div>
                          )
                        ) : (
                          <span className="text-opus-purple-400 font-semibold">{row.opus}</span>
                        )}
                      </td>
                      <td className="p-6 text-center">
                        {typeof row.competitor === 'boolean' ? (
                          row.competitor ? (
                            <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-green-500/20">
                              <svg className="w-5 h-5 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                              </svg>
                            </div>
                          ) : (
                            <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-red-500/20">
                              <svg className="w-5 h-5 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </div>
                          )
                        ) : (
                          <span className="text-gray-400">{row.competitor}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </AnimatedSection>
      </div>
    </section>
  );
}
