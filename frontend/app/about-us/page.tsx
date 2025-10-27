'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import Lottie from 'lottie-react';
import GoogleOneTap from '../components/GoogleOneTap';
import speedRocketAnimation from '../../public/animations/speed-rocket.json';
import aiBrainAnimation from '../../public/animations/ai-brain.json';
import moneyStackAnimation from '../../public/animations/money-stack.json';
import cameraAnimation from '../../public/animations/camera.json';
import securityLockAnimation from '../../public/animations/security-lock.json';
import clockTimerAnimation from '../../public/animations/clock-timer.json';
import teamCollaborationAnimation from '../../public/animations/team-collaboration.json';
import globeWorldAnimation from '../../public/animations/globe-world.json';
import rocketLaunchAnimation from '../../public/animations/rocket-launch.json';

export default function AboutPage() {
  return (
    <div className="min-h-screen relative overflow-hidden">
      {/* Google One Tap Sign-In */}
      <GoogleOneTap />

      {/* Premium Animated Background */}
      <div className="fixed inset-0 z-0">
        <div className="absolute inset-0 bg-gradient-to-br from-opus-dark-900 via-opus-purple-900/10 to-opus-dark-900" />
        <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-opus-purple-600/20 rounded-full blur-[128px] animate-pulse-slow" />
        <div className="absolute bottom-1/4 right-1/4 w-[600px] h-[600px] bg-opus-gold-500/15 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '1s' }} />
      </div>

      {/* Content */}
      <div className="relative z-10">
        {/* Navigation Bar */}
        <motion.nav
          initial={{ y: -20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.6 }}
          className="sticky top-0 z-50"
        >
          <div className="container mx-auto px-6 py-6">
            <div className="glass-card rounded-full px-8 py-4 flex items-center justify-between">
              <Link href="/" className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center glow shadow-2xl">
                  <svg className="w-7 h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                  </svg>
                </div>
                <span className="text-2xl font-bold gradient-text">Opus</span>
              </Link>
              <Link href="/">
                <button className="btn-secondary text-sm">Back to Home</button>
              </Link>
            </div>
          </div>
        </motion.nav>

        {/* Hero Section */}
        <section className="container mx-auto px-6 pt-32 pb-20">
          <div className="max-w-5xl mx-auto text-center">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              className="mb-8"
            >
              {/* Hero Lottie Animations - Dual Display */}
              <div className="flex justify-center items-center gap-8 mb-8">
                <div className="w-56 h-56">
                  <Lottie animationData={teamCollaborationAnimation} loop={true} />
                </div>
                <div className="w-56 h-56">
                  <Lottie animationData={globeWorldAnimation} loop={true} />
                </div>
              </div>

              <div className="inline-flex items-center gap-2 glass-card px-6 py-3 rounded-full mb-8">
                <div className="w-2 h-2 rounded-full bg-opus-gold-400 animate-pulse" />
                <span className="text-sm font-semibold text-white">ABOUT OPUS</span>
              </div>
              <h1 className="text-6xl md:text-7xl font-bold mb-8 leading-tight">
                Building the Future of{' '}
                <span className="gradient-text">Content Creation</span>
              </h1>
              <p className="text-2xl text-gray-300 leading-relaxed max-w-3xl mx-auto">
                We're on a mission to empower creators worldwide with professional-grade tools that are fast, affordable, and incredibly easy to use.
              </p>
            </motion.div>
          </div>
        </section>

        {/* Story Section */}
        <section className="container mx-auto px-6 py-20">
          <div className="max-w-6xl mx-auto">
            <div className="grid md:grid-cols-2 gap-16 items-center">
              <motion.div
                initial={{ opacity: 0, x: -20 }}
                whileInView={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.6 }}
                viewport={{ once: true }}
              >
                <div className="glass-dark rounded-3xl p-12 border-2 border-white/10">
                  <h2 className="text-4xl font-bold mb-6">Our Story</h2>
                  <p className="text-gray-300 leading-relaxed mb-6">
                    Opus was born from frustration. As content creators ourselves, we experienced the pain of slow exports, expensive pricing, and clunky interfaces. We knew there had to be a better way.
                  </p>
                  <p className="text-gray-300 leading-relaxed mb-6">
                    So we built it. A platform that processes your recordings in real-time, exports in minutes instead of hours, and costs half the price of alternatives — without compromising on quality.
                  </p>
                  <p className="text-gray-300 leading-relaxed">
                    Today, we're proud to serve thousands of podcasters, gamers, educators, and creators worldwide who demand excellence without the premium price tag.
                  </p>
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, x: 20 }}
                whileInView={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.6 }}
                viewport={{ once: true }}
                className="grid grid-cols-2 gap-6"
              >
                {[
                  { number: '10,000+', label: 'Active Creators' },
                  { number: '1M+', label: 'Hours Recorded' },
                  { number: '50,000+', label: 'Projects Created' },
                  { number: '4.9/5', label: 'User Rating' },
                ].map((stat, index) => (
                  <div key={index} className="card text-center">
                    <div className="text-5xl font-bold gradient-text mb-3">{stat.number}</div>
                    <div className="text-gray-400">{stat.label}</div>
                  </div>
                ))}
              </motion.div>
            </div>
          </div>
        </section>

        {/* Values Section */}
        <section className="container mx-auto px-6 py-20">
          <div className="max-w-6xl mx-auto">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              viewport={{ once: true }}
              className="text-center mb-16"
            >
              <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
                <span className="text-sm font-semibold text-opus-purple-400">💎 OUR VALUES</span>
              </div>
              <h2 className="text-5xl md:text-6xl font-bold mb-6">
                What We <span className="gradient-text">Stand For</span>
              </h2>
            </motion.div>

            <div className="grid md:grid-cols-3 gap-8">
              {[
                {
                  animation: speedRocketAnimation,
                  title: 'Speed First',
                  description: 'We obsess over performance. Every millisecond matters. From real-time processing to instant exports, we are built for speed.',
                  color: 'from-opus-purple-600 to-opus-purple-500',
                },
                {
                  animation: moneyStackAnimation,
                  title: 'Fair Pricing',
                  description: 'Professional tools should not break the bank. We offer premium features at prices that make sense for indie creators.',
                  color: 'from-opus-gold-600 to-opus-gold-500',
                },
                {
                  animation: aiBrainAnimation,
                  title: 'Creator Focused',
                  description: 'We listen to our community. Every feature is built based on real creator feedback, not boardroom decisions.',
                  color: 'from-opus-purple-600 to-opus-purple-500',
                },
                {
                  animation: securityLockAnimation,
                  title: 'Privacy Matters',
                  description: 'Your content is yours. End-to-end encryption, GDPR compliance, and zero data selling. Period.',
                  color: 'from-opus-gold-600 to-opus-gold-500',
                },
                {
                  animation: clockTimerAnimation,
                  title: 'Innovation Always',
                  description: 'We are never satisfied. AI-powered features, real-time collaboration, and cutting-edge tech - we are always pushing forward.',
                  color: 'from-opus-purple-600 to-opus-purple-500',
                },
                {
                  animation: cameraAnimation,
                  title: 'Made with Care',
                  description: 'Every pixel, every interaction, every feature is crafted with love. We do not ship until it is perfect.',
                  color: 'from-opus-gold-600 to-opus-gold-500',
                },
              ].map((value, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: index * 0.1 }}
                  viewport={{ once: true }}
                  className="card group"
                >
                  <div className={`w-24 h-24 rounded-2xl bg-gradient-to-br ${value.color} flex items-center justify-center mb-6 group-hover:scale-110 transition-transform duration-300 shadow-2xl p-4`}>
                    <Lottie animationData={value.animation} loop={true} />
                  </div>
                  <h3 className="text-2xl font-bold mb-4 text-white">{value.title}</h3>
                  <p className="text-gray-400 leading-relaxed">{value.description}</p>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* Team Section */}
        <section className="container mx-auto px-6 py-20">
          <div className="max-w-6xl mx-auto">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              viewport={{ once: true }}
              className="text-center mb-16"
            >
              {/* Team Animation */}
              <div className="w-48 h-48 mx-auto mb-8">
                <Lottie animationData={teamCollaborationAnimation} loop={true} />
              </div>

              <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
                <span className="text-sm font-semibold text-opus-gold-400">MEET THE TEAM</span>
              </div>
              <h2 className="text-5xl md:text-6xl font-bold mb-6">
                The Minds Behind <span className="gradient-text">Opus</span>
              </h2>
              <p className="text-xl text-gray-300 max-w-3xl mx-auto">
                A passionate team of creators, engineers, and designers united by one goal: making content creation effortless.
              </p>
            </motion.div>

            <div className="grid md:grid-cols-4 gap-8">
              {[
                { name: 'Alex Chen', role: 'CEO & Co-Founder', avatar: 'AC' },
                { name: 'Sarah Martinez', role: 'CTO & Co-Founder', avatar: 'SM' },
                { name: 'Jordan Lee', role: 'Head of Product', avatar: 'JL' },
                { name: 'Taylor Kim', role: 'Lead Engineer', avatar: 'TK' },
                { name: 'Morgan Davis', role: 'Head of Design', avatar: 'MD' },
                { name: 'Casey Brown', role: 'Customer Success', avatar: 'CB' },
                { name: 'Riley Johnson', role: 'Growth Lead', avatar: 'RJ' },
                { name: 'Avery Wilson', role: 'Content Strategist', avatar: 'AW' },
              ].map((member, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: index * 0.1 }}
                  viewport={{ once: true }}
                  className="card text-center group"
                >
                  <div className="w-24 h-24 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center text-3xl font-bold group-hover:scale-110 transition-transform shadow-2xl">
                    {member.avatar}
                  </div>
                  <h3 className="text-lg font-bold text-white mb-2">{member.name}</h3>
                  <p className="text-gray-400 text-sm">{member.role}</p>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA Section */}
        <section className="container mx-auto px-6 py-32">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            viewport={{ once: true }}
            className="max-w-5xl mx-auto"
          >
            <div className="relative group">
              <div className="absolute -inset-8 bg-gradient-to-r from-opus-purple-600 via-opus-purple-500 to-opus-gold-500 rounded-[48px] blur-3xl opacity-30 group-hover:opacity-40 transition-opacity duration-500" />
              <div className="relative glass-dark rounded-[40px] p-16 border-2 border-white/10 text-center">
                {/* Rocket Animation */}
                <div className="w-40 h-40 mx-auto mb-8 group-hover:scale-110 transition-transform duration-500">
                  <Lottie animationData={rocketLaunchAnimation} loop={true} />
                </div>

                <h2 className="text-5xl md:text-6xl font-bold mb-8 leading-tight">
                  Join Us on This{' '}
                  <span className="gradient-text">Journey</span>
                </h2>
                <p className="text-2xl text-gray-300 mb-12 max-w-3xl mx-auto leading-relaxed">
                  We're hiring! Help us build the future of content creation. Check out our open positions.
                </p>
                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                  <Link href="/careers">
                    <button className="btn-primary text-xl px-12 py-5">
                      View Open Roles
                    </button>
                  </Link>
                  <Link href="/contact">
                    <button className="btn-secondary text-xl px-12 py-5">
                      Get in Touch
                    </button>
                  </Link>
                </div>
              </div>
            </div>
          </motion.div>
        </section>

        {/* Footer */}
        <footer className="container mx-auto px-6 py-16 border-t border-white/5">
          <div className="flex flex-col md:flex-row justify-between items-center gap-8">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 shadow-2xl" />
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
    </div>
  );
}
