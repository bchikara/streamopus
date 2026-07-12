'use client';

import { useState, useEffect } from 'react';
import { X, ExternalLink } from 'lucide-react';

interface AutoDismissTextProps {
  text: string;
  duration?: number; // in milliseconds
  onDismiss?: () => void;
  show: boolean;
  // Customization options
  backgroundColor?: string;
  textColor?: string;
  opacity?: number;
  useGradient?: boolean;
  gradientFrom?: string;
  gradientTo?: string;
  link?: string;
  linkText?: string;
}

export default function AutoDismissText({
  text,
  duration = 5000,
  onDismiss,
  show,
  backgroundColor = '#C7F000',
  textColor = '#0B0A0A',
  opacity = 0.9,
  useGradient = false,
  gradientFrom = '#C7F000',
  gradientTo = '#C7F000',
  link,
  linkText,
}: AutoDismissTextProps) {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (show) {
      setIsVisible(true);

      // Auto-dismiss after duration
      const timer = setTimeout(() => {
        setIsVisible(false);
        onDismiss?.();
      }, duration);

      return () => clearTimeout(timer);
    } else {
      setIsVisible(false);
    }
  }, [show, duration, onDismiss]);

  if (!isVisible) return null;

  const bgStyle = useGradient
    ? {
        background: `linear-gradient(135deg, ${gradientFrom} 0%, ${gradientTo} 100%)`,
        opacity,
      }
    : {
        backgroundColor,
        opacity,
      };

  return (
    <div className="fixed bottom-20 left-1/2 transform -translate-x-1/2 z-[100] animate-slide-up-fade">
      <div
        className="backdrop-blur-xl rounded-cue-xl px-8 py-4 shadow-cue-panel border border-white/[0.08] flex items-center gap-4 min-w-[400px]"
        style={bgStyle}
      >
        <div
          className="flex-1 text-center font-semibold text-lg"
          style={{ color: textColor }}
        >
          {text}
        </div>
        {link && (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2 bg-white/20 hover:bg-white/30 rounded-cue transition-colors flex items-center gap-2 text-sm font-semibold"
            style={{ color: textColor }}
          >
            {linkText || 'Link'}
            <ExternalLink className="w-4 h-4" />
          </a>
        )}
        <button
          onClick={() => {
            setIsVisible(false);
            onDismiss?.();
          }}
          className="p-1 hover:bg-white/20 rounded-full transition-colors"
        >
          <X className="w-5 h-5" style={{ color: textColor }} />
        </button>
      </div>
    </div>
  );
}
