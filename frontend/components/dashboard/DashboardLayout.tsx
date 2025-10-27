'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { SidebarProvider, useSidebar } from '@/contexts/SidebarContext';
import Sidebar from './Sidebar';
import TopBar from './TopBar';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

function DashboardLayoutContent({ children }: DashboardLayoutProps) {
  const { isCollapsed } = useSidebar();

  return (
    <div className="min-h-screen bg-gradient-to-br from-opus-dark-900 via-opus-dark-900 to-opus-purple-900/20">
      {/* Sidebar */}
      <Sidebar />

      {/* Main Content Area */}
      <div
        style={{ marginLeft: isCollapsed ? 80 : 240 }}
        className="min-h-screen transition-[margin-left] duration-300 ease-out"
      >
        {/* TopBar */}
        <TopBar />

        {/* Background Effects */}
        <div className="fixed inset-0 pointer-events-none -z-10">
          <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-opus-purple-600/10 rounded-full blur-[128px] animate-pulse-slow" />
          <div className="absolute bottom-1/4 right-1/4 w-[600px] h-[600px] bg-opus-gold-500/10 rounded-full blur-[128px] animate-pulse-slow" style={{ animationDelay: '1s' }} />
        </div>

        {/* Page Content */}
        <main className="pt-16 min-h-screen relative z-10">
          {children}
        </main>
      </div>
    </div>
  );
}

export default function DashboardLayout({ children }: DashboardLayoutProps) {
  return (
    <SidebarProvider>
      <DashboardLayoutContent>{children}</DashboardLayoutContent>
    </SidebarProvider>
  );
}
