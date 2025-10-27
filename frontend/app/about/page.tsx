'use client';

import { motion } from 'framer-motion';
import Header from '../components/Header';
import Link from 'next/link';

export default function AboutPage() {
  const teamMembers = [
    {
      name: 'Vipul',
      role: 'Founder & CEO',
      bio: 'Passionate about democratizing content creation and empowering creators worldwide.',
      image: '/team/vipul.jpg', // You can replace with actual image
      linkedin: '#',
      twitter: '#',
      email: 'vipul@opus.com'
    },
    // Add more team members here
  ];

  const stats = [
    { value: '10,000+', label: 'Active Creators' },
    { value: '50M+', label: 'Hours Recorded' },
    { value: '99.9%', label: 'Uptime SLA' },
    { value: '4.9/5', label: 'User Rating' },
  ];

  const values = [
    {
      icon: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
      title: 'Creator First',
      description: 'Every decision we make starts with our creators. Your success is our success.'
    },
    {
      icon: 'M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z',
      title: 'Innovation',
      description: 'We constantly push boundaries to bring you the latest AI and recording technology.'
    },
    {
      icon: 'M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3',
      title: 'Transparency',
      description: 'No hidden fees, no complicated pricing, no surprises. What you see is what you get.'
    },
    {
      icon: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z',
      title: 'Security',
      description: 'Your content and data are protected with enterprise-grade security measures.'
    },
  ];

  const differentiators = [
    {
      title: 'Real-Time Processing',
      description: 'Unlike competitors who take hours to process videos, our advanced infrastructure delivers results in minutes. Edit while recording and export instantly.',
      icon: 'M13 10V3L4 14h7v7l9-11h-7z'
    },
    {
      title: 'AI-Powered Automation',
      description: 'Automatic scene detection, smart cropping, noise cancellation, and transcription. Our AI handles the tedious work so you can focus on creating.',
      icon: 'M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z'
    },
    {
      title: 'Unbeatable Pricing',
      description: 'Professional features at $12/month - 50% less than Riverside, Descript, or StreamYard. Free tier with no credit card required.',
      icon: 'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z'
    },
    {
      title: 'True Collaboration',
      description: 'Built-in multi-user editing, live comments, version control, and team workspaces. Work together seamlessly from anywhere.',
      icon: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z'
    },
    {
      title: '4K Recording & Streaming',
      description: 'Crystal-clear 4K quality for both recording and live streaming. HDR support, multiple bitrate options, and adaptive streaming.',
      icon: 'M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z'
    },
    {
      title: 'Enterprise-Grade Infrastructure',
      description: '99.9% uptime SLA, global CDN, automatic backups, and disaster recovery. Built to scale with you from day one.',
      icon: 'M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-2-4h.01M17 16h.01'
    },
  ];

  return (
    <div className="min-h-screen relative overflow-hidden">
      {/* Premium Animated Background */}
      <div className="fixed inset-0 z-0">
        <div className="absolute inset-0 bg-gradient-to-br from-opus-dark-900 via-opus-purple-900/10 to-opus-dark-900" />
        <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-opus-purple-600/20 rounded-full blur-[128px] animate-pulse-slow" />
        <div className="absolute bottom-1/4 right-1/4 w-[600px] h-[600px] bg-opus-gold-500/15 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '1s' }} />
        <div className="absolute inset-0 bg-[url('/grid.svg')] opacity-5" />
      </div>

      {/* Header */}
      <Header />

      <div className="relative z-10">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-6 py-20">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="text-center"
          >
            <h1 className="text-6xl md:text-7xl font-bold mb-6">
              Empowering <span className="gradient-text">Creators</span> Worldwide
            </h1>
            <p className="text-xl md:text-2xl text-gray-300 max-w-3xl mx-auto leading-relaxed">
              We're building the future of content creation—professional tools that are powerful, affordable, and incredibly easy to use.
            </p>
          </motion.div>
        </section>

        {/* Stats Section */}
        <section className="max-w-6xl mx-auto px-6 py-12">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="grid grid-cols-2 md:grid-cols-4 gap-6"
          >
            {stats.map((stat, index) => (
              <div key={index} className="glass-dark rounded-2xl p-6 text-center border border-white/10">
                <div className="text-4xl md:text-5xl font-bold gradient-text mb-2">{stat.value}</div>
                <div className="text-gray-400 text-sm">{stat.label}</div>
              </div>
            ))}
          </motion.div>
        </section>

        {/* Our Story Section */}
        <section className="max-w-6xl mx-auto px-6 py-20">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.3 }}
          >
            <h2 className="text-4xl md:text-5xl font-bold mb-8 text-center">
              Our <span className="gradient-text">Story</span>
            </h2>
            <div className="glass-dark rounded-3xl p-10 border-2 border-white/10">
              <div className="space-y-6 text-gray-300 text-lg leading-relaxed">
                <p>
                  <strong className="text-white">Opus was born from frustration.</strong> In 2024, our founder was working on a podcast project and spent weeks evaluating recording platforms. Every option had the same problems: either they were prohibitively expensive ($30-50/month), had clunky interfaces that required hours of tutorials, or lacked basic features like AI transcription and noise cancellation.
                </p>
                <p>
                  The industry seemed stuck in the past, charging premium prices for mediocre experiences. There had to be a better way.
                </p>
                <p>
                  <strong className="text-white">That's when Opus was conceived.</strong> We set out with a clear mission: build a recording platform that combines professional-grade capabilities with consumer-friendly pricing and design. No compromises.
                </p>
                <p>
                  We spent months talking to content creators—podcasters, streamers, educators, marketers—to understand their pain points. The feedback was consistent: they wanted 4K quality, AI-powered editing, real-time collaboration, and reliable performance, all without breaking the bank.
                </p>
                <p>
                  <strong className="text-white">Today, Opus serves over 10,000 creators worldwide.</strong> From solo podcasters to enterprise marketing teams, our platform powers millions of hours of content every month. We've helped creators save hundreds of hours in editing time and thousands of dollars in software costs.
                </p>
                <p className="text-opus-purple-400 italic">
                  But we're just getting started. Our vision is to make professional content creation accessible to everyone, everywhere.
                </p>
              </div>
            </div>
          </motion.div>
        </section>

        {/* What Makes Us Different */}
        <section className="max-w-6xl mx-auto px-6 py-20">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.4 }}
          >
            <h2 className="text-4xl md:text-5xl font-bold mb-4 text-center">
              What Makes Us <span className="gradient-text">Different</span>
            </h2>
            <p className="text-xl text-gray-400 text-center mb-12 max-w-3xl mx-auto">
              We didn't just build another recording tool. We reimagined what content creation software should be.
            </p>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {differentiators.map((item, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: 0.5 + index * 0.1 }}
                  className="glass-dark rounded-2xl p-6 border border-white/10 hover:border-opus-purple-500/50 transition-all group"
                >
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={item.icon} />
                    </svg>
                  </div>
                  <h3 className="text-xl font-bold text-white mb-3">{item.title}</h3>
                  <p className="text-gray-400 leading-relaxed">{item.description}</p>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </section>

        {/* Our Values */}
        <section className="max-w-6xl mx-auto px-6 py-20">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.6 }}
          >
            <h2 className="text-4xl md:text-5xl font-bold mb-4 text-center">
              Our <span className="gradient-text">Values</span>
            </h2>
            <p className="text-xl text-gray-400 text-center mb-12 max-w-3xl mx-auto">
              These principles guide everything we do, from product design to customer support.
            </p>
            <div className="grid md:grid-cols-2 gap-6">
              {values.map((value, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, x: index % 2 === 0 ? -20 : 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.5, delay: 0.7 + index * 0.1 }}
                  className="glass-dark rounded-2xl p-8 border-2 border-white/10 hover:border-opus-purple-500/50 transition-all"
                >
                  <div className="flex items-start gap-4">
                    <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center flex-shrink-0">
                      <svg className="w-7 h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={value.icon} />
                      </svg>
                    </div>
                    <div>
                      <h3 className="text-2xl font-bold text-white mb-2">{value.title}</h3>
                      <p className="text-gray-400 leading-relaxed">{value.description}</p>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </section>

        {/* Team Section */}
        <section className="max-w-6xl mx-auto px-6 py-20">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.8 }}
          >
            <h2 className="text-4xl md:text-5xl font-bold mb-4 text-center">
              Meet the <span className="gradient-text">Team</span>
            </h2>
            <p className="text-xl text-gray-400 text-center mb-12 max-w-3xl mx-auto">
              We're a small but passionate team dedicated to empowering creators worldwide.
            </p>
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
              {teamMembers.map((member, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.5, delay: 0.9 + index * 0.1 }}
                  className="relative group"
                >
                  {/* Glow effect */}
                  <div className="absolute -inset-2 bg-gradient-to-r from-opus-purple-600 to-opus-gold-500 rounded-3xl blur-xl opacity-0 group-hover:opacity-30 transition-opacity duration-500" />

                  <div className="relative glass-dark rounded-3xl p-8 border-2 border-white/10 group-hover:border-opus-purple-500/50 transition-all text-center">
                    {/* Avatar */}
                    <div className="w-32 h-32 mx-auto mb-6 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center text-5xl font-bold text-white shadow-2xl">
                      {member.name.charAt(0)}
                    </div>

                    <h3 className="text-2xl font-bold text-white mb-2">{member.name}</h3>
                    <p className="text-opus-purple-400 font-semibold mb-4">{member.role}</p>
                    <p className="text-gray-400 leading-relaxed mb-6">{member.bio}</p>

                    {/* Social Links */}
                    <div className="flex justify-center gap-3">
                      <a
                        href={`mailto:${member.email}`}
                        className="w-10 h-10 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center hover:bg-opus-purple-600 hover:border-opus-purple-500 transition-all"
                      >
                        <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                        </svg>
                      </a>
                      <a
                        href={member.linkedin}
                        className="w-10 h-10 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center hover:bg-opus-purple-600 hover:border-opus-purple-500 transition-all"
                      >
                        <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z" />
                        </svg>
                      </a>
                      <a
                        href={member.twitter}
                        className="w-10 h-10 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center hover:bg-opus-purple-600 hover:border-opus-purple-500 transition-all"
                      >
                        <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                        </svg>
                      </a>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </section>

        {/* Why Choose Opus Section */}
        <section className="max-w-6xl mx-auto px-6 py-20">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 1.0 }}
            className="glass-dark rounded-3xl p-12 border-2 border-opus-purple-500/30 text-center"
          >
            <h2 className="text-4xl md:text-5xl font-bold mb-6">
              Why Choose <span className="gradient-text">Opus</span>?
            </h2>
            <p className="text-xl text-gray-300 mb-8 max-w-3xl mx-auto leading-relaxed">
              Join thousands of creators who've already made the switch. Experience the perfect balance of power, simplicity, and affordability.
            </p>
            <div className="grid md:grid-cols-3 gap-6 mb-10">
              <div className="text-center">
                <div className="text-5xl mb-2">⚡</div>
                <div className="text-2xl font-bold text-white mb-2">5x Faster</div>
                <div className="text-gray-400">Export & processing speed vs competitors</div>
              </div>
              <div className="text-center">
                <div className="text-5xl mb-2">💰</div>
                <div className="text-2xl font-bold text-white mb-2">50% Cheaper</div>
                <div className="text-gray-400">Than Riverside, Descript & StreamYard</div>
              </div>
              <div className="text-center">
                <div className="text-5xl mb-2">🎯</div>
                <div className="text-2xl font-bold text-white mb-2">100% Focused</div>
                <div className="text-gray-400">On creator success and satisfaction</div>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Link
                href="/signup"
                className="gradient-bg text-white font-bold px-10 py-4 rounded-xl hover:scale-105 transition-all shadow-2xl shadow-opus-purple-500/30 text-lg"
              >
                Start Creating Free
              </Link>
              <Link
                href="/contact"
                className="glass-button hover:bg-white/10 text-white font-bold px-10 py-4 rounded-xl transition-all border border-white/10 text-lg"
              >
                Talk to Us
              </Link>
            </div>
          </motion.div>
        </section>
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
