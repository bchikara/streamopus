'use client';

import { useState } from 'react';
import { X, Link as LinkIcon, Clock, Palette } from 'lucide-react';

interface AnnouncementConfig {
  text: string;
  duration: number; // in seconds
  backgroundColor: string;
  textColor: string;
  opacity: number; // 0-1
  useGradient: boolean;
  gradientFrom: string;
  gradientTo: string;
  link?: string;
  linkText?: string;
}

interface AnnouncementModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSend: (config: AnnouncementConfig) => void;
}

export default function AnnouncementModal({ isOpen, onClose, onSend }: AnnouncementModalProps) {
  const [config, setConfig] = useState<AnnouncementConfig>({
    text: '',
    duration: 5,
    backgroundColor: '#C7F000',
    textColor: '#0A0A0A',
    opacity: 0.9,
    useGradient: true,
    gradientFrom: '#C7F000',
    gradientTo: '#8FB300',
    link: '',
    linkText: '',
  });

  if (!isOpen) return null;

  const handleSend = () => {
    if (config.text.trim()) {
      onSend(config);
      // Reset
      setConfig({
        text: '',
        duration: 5,
        backgroundColor: '#C7F000',
        textColor: '#0A0A0A',
        opacity: 0.9,
        useGradient: true,
        gradientFrom: '#C7F000',
        gradientTo: '#8FB300',
        link: '',
        linkText: '',
      });
      onClose();
    }
  };

  const previewStyle = config.useGradient
    ? {
        background: `linear-gradient(135deg, ${config.gradientFrom} 0%, ${config.gradientTo} 100%)`,
        opacity: config.opacity,
      }
    : {
        backgroundColor: config.backgroundColor,
        opacity: config.opacity,
      };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="bg-cue-overlay rounded-cue-xl shadow-cue-panel border border-white/[0.08] w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="p-6 border-b border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 className="text-cue-text text-xl font-bold">Create Announcement</h2>
            <p className="text-cue-muted text-sm mt-1">Customize your broadcast message</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-white/10 rounded-cue transition-colors"
          >
            <X className="w-5 h-5 text-cue-muted" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* Message Text */}
          <div>
            <label className="text-cue-text text-sm font-semibold mb-2 block">
              Message
            </label>
            <textarea
              value={config.text}
              onChange={(e) => setConfig({ ...config, text: e.target.value })}
              placeholder="Enter your announcement..."
              className="w-full bg-white/5 border border-white/[0.08] rounded-cue px-4 py-3 text-cue-text placeholder-cue-faint focus:outline-none focus:ring-2 focus:ring-cue-lime resize-none"
              rows={3}
            />
          </div>

          {/* Duration */}
          <div>
            <label className="text-cue-text text-sm font-semibold mb-2 flex items-center gap-2">
              <Clock className="w-4 h-4" />
              Duration: {config.duration}s
            </label>
            <input
              type="range"
              min="3"
              max="30"
              step="1"
              value={config.duration}
              onChange={(e) => setConfig({ ...config, duration: parseInt(e.target.value) })}
              className="w-full h-2 bg-cue-raised rounded-cue appearance-none cursor-pointer accent-cue-lime"
            />
            <div className="flex justify-between text-xs text-cue-faint mt-1">
              <span>3s</span>
              <span>30s</span>
            </div>
          </div>

          {/* Style Options */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <label className="text-cue-text text-sm font-semibold flex items-center gap-2">
                <Palette className="w-4 h-4" />
                Style
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <span className="text-cue-muted text-sm">Use Gradient</span>
                <div
                  onClick={() => setConfig({ ...config, useGradient: !config.useGradient })}
                  className={`relative w-11 h-6 rounded-full transition-colors ${
                    config.useGradient ? 'bg-cue-lime' : 'bg-cue-raised'
                  }`}
                >
                  <div
                    className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform ${
                      config.useGradient ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  ></div>
                </div>
              </label>
            </div>

            {config.useGradient ? (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-cue-muted text-xs mb-1 block">Gradient From</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={config.gradientFrom}
                      onChange={(e) => setConfig({ ...config, gradientFrom: e.target.value })}
                      className="w-12 h-10 rounded-cue cursor-pointer"
                    />
                    <input
                      type="text"
                      value={config.gradientFrom}
                      onChange={(e) => setConfig({ ...config, gradientFrom: e.target.value })}
                      className="flex-1 bg-white/5 border border-white/[0.08] rounded-cue px-2 py-1 text-cue-text text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-cue-muted text-xs mb-1 block">Gradient To</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={config.gradientTo}
                      onChange={(e) => setConfig({ ...config, gradientTo: e.target.value })}
                      className="w-12 h-10 rounded-cue cursor-pointer"
                    />
                    <input
                      type="text"
                      value={config.gradientTo}
                      onChange={(e) => setConfig({ ...config, gradientTo: e.target.value })}
                      className="flex-1 bg-white/5 border border-white/[0.08] rounded-cue px-2 py-1 text-cue-text text-sm"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <label className="text-cue-muted text-xs mb-1 block">Background Color</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={config.backgroundColor}
                    onChange={(e) => setConfig({ ...config, backgroundColor: e.target.value })}
                    className="w-12 h-10 rounded-cue cursor-pointer"
                  />
                  <input
                    type="text"
                    value={config.backgroundColor}
                    onChange={(e) => setConfig({ ...config, backgroundColor: e.target.value })}
                    className="flex-1 bg-white/5 border border-white/[0.08] rounded-cue px-2 py-1 text-cue-text text-sm"
                  />
                </div>
              </div>
            )}

            {/* Text Color */}
            <div>
              <label className="text-cue-muted text-xs mb-1 block">Text Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={config.textColor}
                  onChange={(e) => setConfig({ ...config, textColor: e.target.value })}
                  className="w-12 h-10 rounded-cue cursor-pointer"
                />
                <input
                  type="text"
                  value={config.textColor}
                  onChange={(e) => setConfig({ ...config, textColor: e.target.value })}
                  className="flex-1 bg-white/5 border border-white/[0.08] rounded-cue px-2 py-1 text-cue-text text-sm"
                />
              </div>
            </div>

            {/* Opacity */}
            <div>
              <label className="text-cue-muted text-xs mb-1 block">Opacity: {Math.round(config.opacity * 100)}%</label>
              <input
                type="range"
                min="0.3"
                max="1"
                step="0.05"
                value={config.opacity}
                onChange={(e) => setConfig({ ...config, opacity: parseFloat(e.target.value) })}
                className="w-full h-2 bg-cue-raised rounded-cue appearance-none cursor-pointer accent-cue-lime"
              />
            </div>
          </div>

          {/* Link (Optional) */}
          <div className="space-y-3">
            <label className="text-cue-text text-sm font-semibold flex items-center gap-2">
              <LinkIcon className="w-4 h-4" />
              Link (Optional)
            </label>
            <input
              type="url"
              value={config.link}
              onChange={(e) => setConfig({ ...config, link: e.target.value })}
              placeholder="https://example.com"
              className="w-full bg-white/5 border border-white/[0.08] rounded-cue px-4 py-2 text-cue-text text-sm placeholder-cue-faint focus:outline-none focus:ring-2 focus:ring-cue-lime"
            />
            {config.link && (
              <input
                type="text"
                value={config.linkText}
                onChange={(e) => setConfig({ ...config, linkText: e.target.value })}
                placeholder="Link text (e.g., 'Learn More')"
                className="w-full bg-white/5 border border-white/[0.08] rounded-cue px-4 py-2 text-cue-text text-sm placeholder-cue-faint focus:outline-none focus:ring-2 focus:ring-cue-lime"
              />
            )}
          </div>

          {/* Preview */}
          <div>
            <label className="text-cue-text text-sm font-semibold mb-2 block">Preview</label>
            <div className="relative rounded-cue-lg overflow-hidden">
              <div
                className="px-8 py-4 backdrop-blur-xl shadow-cue-panel border border-white/[0.08]"
                style={previewStyle}
              >
                <div className="flex items-center justify-center gap-4">
                  <div
                    className="flex-1 text-center font-semibold text-lg"
                    style={{ color: config.textColor }}
                  >
                    {config.text || 'Your announcement will appear here...'}
                  </div>
                  {config.link && (
                    <a
                      href={config.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 bg-white/20 hover:bg-white/30 rounded-cue transition-colors text-sm font-semibold"
                      style={{ color: config.textColor }}
                      onClick={(e) => e.preventDefault()} // Prevent navigation in preview
                    >
                      {config.linkText || 'Link'}
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-white/[0.08] flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-6 py-2.5 bg-white/5 hover:bg-white/10 text-cue-text rounded-cue transition-colors font-semibold"
          >
            Cancel
          </button>
          <button
            onClick={handleSend}
            disabled={!config.text.trim()}
            className="px-6 py-2.5 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg rounded-cue transition-colors font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Send Announcement
          </button>
        </div>
      </div>
    </div>
  );
}
