'use client';

import { motion } from 'framer-motion';
import Link from 'next/link';
import { useState } from 'react';
import Lottie from 'lottie-react';
import GoogleOneTap from '../components/GoogleOneTap';
import contactHeroAnimation from '../../public/animations/contact-hero.json';
import emailAnimation from '../../public/animations/email.json';
import phoneCallAnimation from '../../public/animations/phone-call.json';
import chatAnimation from '../../public/animations/chat.json';
import loadingPaperplaneAnimation from '../../public/animations/loading-paperplane.json';
import globeWorldAnimation from '../../public/animations/globe-world.json';

export default function ContactPage() {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    subject: '',
    message: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    // TODO: Implement actual form submission
    setTimeout(() => {
      setIsSubmitting(false);
      alert('Thank you for contacting us! We will get back to you soon.');
      setFormData({ name: '', email: '', subject: '', message: '' });
    }, 1500);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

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
            >
              {/* Hero Lottie Animation */}
              <div className="w-64 h-64 mx-auto mb-8">
                <Lottie animationData={contactHeroAnimation} loop={true} />
              </div>

              <div className="inline-flex items-center gap-2 glass-card px-6 py-3 rounded-full mb-8">
                <div className="w-2 h-2 rounded-full bg-opus-gold-400 animate-pulse" />
                <span className="text-sm font-semibold text-white">GET IN TOUCH</span>
              </div>
              <h1 className="text-6xl md:text-7xl font-bold mb-8 leading-tight">
                Let's Start a{' '}
                <span className="gradient-text">Conversation</span>
              </h1>
              <p className="text-2xl text-gray-300 leading-relaxed max-w-3xl mx-auto">
                Have questions? Need help? Want to partner? We are here and ready to chat.
              </p>
            </motion.div>
          </div>
        </section>

        {/* Contact Methods */}
        <section className="container mx-auto px-6 pb-20">
          <div className="max-w-6xl mx-auto">
            <div className="grid md:grid-cols-3 gap-8 mb-20">
              {[
                {
                  animation: emailAnimation,
                  title: 'Email Us',
                  description: 'Drop us a line anytime',
                  contact: 'hello@opus.com',
                  color: 'from-opus-purple-600 to-opus-purple-500',
                },
                {
                  animation: phoneCallAnimation,
                  title: 'Call Us',
                  description: 'Mon-Fri from 9am to 6pm',
                  contact: '+1 (555) 123-4567',
                  color: 'from-opus-gold-600 to-opus-gold-500',
                },
                {
                  animation: chatAnimation,
                  title: 'Live Chat',
                  description: 'Chat with our team',
                  contact: 'Available 24/7',
                  color: 'from-opus-purple-600 to-opus-purple-500',
                },
              ].map((method, index) => (
                <motion.div
                  key={index}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: index * 0.1 }}
                  viewport={{ once: true }}
                  className="card text-center group"
                >
                  <div className={`w-32 h-32 mx-auto mb-6 rounded-2xl bg-gradient-to-br ${method.color} flex items-center justify-center group-hover:scale-110 transition-transform duration-300 shadow-2xl p-6`}>
                    <Lottie animationData={method.animation} loop={true} />
                  </div>
                  <h3 className="text-2xl font-bold mb-2 text-white">{method.title}</h3>
                  <p className="text-gray-400 mb-3">{method.description}</p>
                  <p className="text-opus-purple-400 font-semibold">{method.contact}</p>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* Contact Form & Map Section */}
        <section className="container mx-auto px-6 pb-32">
          <div className="max-w-7xl mx-auto">
            <div className="grid lg:grid-cols-2 gap-12">
              {/* Contact Form */}
              <motion.div
                initial={{ opacity: 0, x: -20 }}
                whileInView={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.6 }}
                viewport={{ once: true }}
              >
                <div className="glass-dark rounded-3xl p-10 border-2 border-white/10">
                  <h2 className="text-4xl font-bold mb-8">Send us a Message</h2>
                  <form onSubmit={handleSubmit} className="space-y-6">
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Your Name
                      </label>
                      <input
                        type="text"
                        name="name"
                        value={formData.name}
                        onChange={handleChange}
                        required
                        className="w-full glass-card px-4 py-3 rounded-xl border border-white/10 focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white placeholder-gray-500"
                        placeholder="John Doe"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Email Address
                      </label>
                      <input
                        type="email"
                        name="email"
                        value={formData.email}
                        onChange={handleChange}
                        required
                        className="w-full glass-card px-4 py-3 rounded-xl border border-white/10 focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white placeholder-gray-500"
                        placeholder="you@example.com"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Subject
                      </label>
                      <select
                        name="subject"
                        value={formData.subject}
                        onChange={handleChange}
                        required
                        className="w-full glass-card px-4 py-3 rounded-xl border border-white/10 focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white"
                      >
                        <option value="">Select a subject</option>
                        <option value="general">General Inquiry</option>
                        <option value="support">Technical Support</option>
                        <option value="sales">Sales Question</option>
                        <option value="partnership">Partnership</option>
                        <option value="press">Press & Media</option>
                        <option value="other">Other</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Message
                      </label>
                      <textarea
                        name="message"
                        value={formData.message}
                        onChange={handleChange}
                        required
                        rows={6}
                        className="w-full glass-card px-4 py-3 rounded-xl border border-white/10 focus:border-opus-purple-500 focus:ring-2 focus:ring-opus-purple-500/50 outline-none transition-all text-white placeholder-gray-500 resize-none"
                        placeholder="Tell us more about how we can help..."
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="btn-primary w-full py-4 text-lg disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isSubmitting ? (
                        <span className="flex items-center justify-center gap-3">
                          <div className="w-8 h-8">
                            <Lottie animationData={loadingPaperplaneAnimation} loop={true} />
                          </div>
                          Sending...
                        </span>
                      ) : (
                        <span className="flex items-center justify-center gap-2">
                          Send Message
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                          </svg>
                        </span>
                      )}
                    </button>
                  </form>
                </div>
              </motion.div>

              {/* Map & Address */}
              <motion.div
                initial={{ opacity: 0, x: 20 }}
                whileInView={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.6 }}
                viewport={{ once: true }}
                className="space-y-8"
              >
                {/* Map */}
                <div className="glass-dark rounded-3xl p-4 border-2 border-white/10 overflow-hidden">
                  <div className="aspect-square rounded-2xl overflow-hidden relative">
                    {/* Placeholder Map - Replace with actual Google Maps embed */}
                    <div className="absolute inset-0 bg-gradient-to-br from-opus-dark-800 via-opus-dark-900 to-black flex items-center justify-center">
                      <div className="text-center">
                        <div className="w-64 h-64 mx-auto mb-4">
                          <Lottie animationData={globeWorldAnimation} loop={true} />
                        </div>
                        <p className="text-gray-300 text-lg font-semibold">We're Global</p>
                        <p className="text-gray-400 text-sm mt-2">
                          Serving creators worldwide from our San Francisco HQ
                        </p>
                      </div>
                    </div>
                    {/* Uncomment and add your Google Maps API key to use real map */}
                    {/* <iframe
                      src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3153.0977654321!2d-122.41941708468195!3d37.77492977975903!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x8085809c6c8f4459%3A0xb10ed6d9b5050fa5!2sSan%20Francisco%2C%20CA!5e0!3m2!1sen!2sus!4v1234567890123!5m2!1sen!2sus"
                      width="100%"
                      height="100%"
                      style={{ border: 0 }}
                      allowFullScreen
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                    /> */}
                  </div>
                </div>

                {/* Address Info */}
                <div className="glass-dark rounded-3xl p-10 border-2 border-white/10">
                  <h3 className="text-2xl font-bold mb-6 text-white">Visit Our Office</h3>
                  <div className="space-y-6">
                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center flex-shrink-0">
                        <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-white font-semibold mb-1">Address</p>
                        <p className="text-gray-400">
                          123 Creator Street, Suite 456<br />
                          San Francisco, CA 94102<br />
                          United States
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-opus-purple-600 to-opus-gold-500 flex items-center justify-center flex-shrink-0">
                        <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-white font-semibold mb-1">Office Hours</p>
                        <p className="text-gray-400">
                          Monday - Friday: 9am - 6pm PST<br />
                          Saturday: 10am - 4pm PST<br />
                          Sunday: Closed
                        </p>
                      </div>
                    </div>

                    <div className="pt-6 border-t border-white/10">
                      <p className="text-gray-400 text-sm leading-relaxed">
                        We love meeting our community in person! Feel free to stop by for a coffee and chat about content creation.
                      </p>
                    </div>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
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
