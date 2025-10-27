'use client';

import Link from 'next/link';
import Lottie from 'lottie-react';
import { AnimatedSection } from './AnimatedSection';
import podcastStudioAnimation from '../../public/animations/podcast-studio.json';
import videoCameraAnimation from '../../public/animations/video-camera.json';
import studentEducationAnimation from '../../public/animations/student-education.json';
import teamCollaborationAnimation from '../../public/animations/team-collaboration.json';

export function UseCases() {
  const useCases = [
    {
      animation: podcastStudioAnimation,
      title: 'Podcasters',
      description: 'Record interviews, solo episodes, or panel discussions with studio-quality audio and video.',
      features: ['Multi-track recording', 'Auto-transcription', 'Episode templates', 'RSS feed export'],
      color: 'from-opus-purple-600 to-opus-purple-500',
      link: '/podcasters',
    },
    {
      animation: videoCameraAnimation,
      title: 'Gamers',
      description: 'Stream and record gameplay with facecam, commentary, and screen capture. Perfect for YouTube and Twitch.',
      features: ['Screen + webcam', 'Game audio mixing', 'Instant highlights', 'Stream overlays'],
      color: 'from-opus-gold-600 to-opus-gold-500',
      link: '/gamers',
    },
    {
      animation: studentEducationAnimation,
      title: 'Educators',
      description: 'Create engaging online courses, tutorials, and lectures. Record lessons that students love.',
      features: ['Whiteboard mode', 'Student Q&A', 'Quiz integration', 'Course chapters'],
      color: 'from-opus-purple-600 to-opus-purple-500',
      link: '/educators',
    },
    {
      animation: teamCollaborationAnimation,
      title: 'Business',
      description: 'Professional meetings, webinars, product demos, and team recordings. Enterprise-ready security.',
      features: ['Recording storage', 'Team workspaces', 'SSO & compliance', 'Analytics dashboard'],
      color: 'from-opus-gold-600 to-opus-gold-500',
      link: '/teams',
    },
  ];

  return (
    <section className="container mx-auto px-6 py-32 bg-gradient-to-b from-transparent via-opus-gold-900/5 to-transparent">
      <div className="max-w-7xl mx-auto">
        <AnimatedSection>
          <div className="text-center mb-20">
            <div className="inline-block glass-card px-6 py-3 rounded-full mb-8">
              <span className="text-sm font-semibold text-opus-purple-400">🎯 FOR EVERYONE</span>
            </div>
            <h2 className="text-6xl md:text-7xl font-bold mb-6">
              Built for <span className="gradient-text">Every Creator</span>
            </h2>
            <p className="text-2xl text-gray-300 max-w-3xl mx-auto">
              Whether you're a podcaster, gamer, educator, or business professional — Opus has you covered.
            </p>
          </div>
        </AnimatedSection>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">
          {useCases.map((useCase, index) => (
            <AnimatedSection key={index}>
              <div className="card group">
                <div className={`w-28 h-28 rounded-2xl bg-gradient-to-br ${useCase.color} flex items-center justify-center mb-6 group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-2xl p-4`}>
                  <Lottie animationData={useCase.animation} loop={true} />
                </div>
                <h3 className="text-2xl font-bold mb-3 text-white">{useCase.title}</h3>
                <p className="text-gray-400 leading-relaxed mb-6">{useCase.description}</p>
                <ul className="space-y-2 mb-6">
                  {useCase.features.map((feature, i) => (
                    <li key={i} className="flex items-center gap-2 text-sm text-gray-300">
                      <svg className="w-4 h-4 text-green-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                      {feature}
                    </li>
                  ))}
                </ul>
                <Link href={useCase.link}>
                  <button className="btn-secondary w-full text-sm">
                    Learn More
                  </button>
                </Link>
              </div>
            </AnimatedSection>
          ))}
        </div>

        {/* Additional Use Cases */}
        <AnimatedSection>
          <div className="mt-16 text-center">
            <div className="glass-card rounded-3xl p-10 inline-block">
              <p className="text-xl text-gray-300 mb-6">
                And so much more: <span className="text-white font-semibold">Interviews</span>, <span className="text-white font-semibold">Video Calls</span>, <span className="text-white font-semibold">Content Creation</span>, <span className="text-white font-semibold">Live Streaming</span>, <span className="text-white font-semibold">Webinars</span>...
              </p>
              <p className="text-gray-400">
                Whatever you create, Opus makes it better.
              </p>
            </div>
          </div>
        </AnimatedSection>
      </div>
    </section>
  );
}
