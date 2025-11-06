'use client';

import { useState } from 'react';
import { Package, Upload, Smile, Droplet, Image as ImageIcon, Star, Award, X } from 'lucide-react';

interface BrandSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onAddElement?: (type: 'logo' | 'sticker' | 'watermark', data: any) => void;
}

export default function BrandSidebar({ isOpen, onClose, onAddElement }: BrandSidebarProps) {
  const [activeTab, setActiveTab] = useState<'logo' | 'sticker' | 'watermark'>('logo');
  const [uploadedLogos, setUploadedLogos] = useState<string[]>([]);
  const [selectedEmoji, setSelectedEmoji] = useState('😀');

  // Popular emojis for stickers
  const popularEmojis = [
    '😀', '😃', '😄', '😁', '😅', '😂', '🤣', '😊',
    '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘',
    '😗', '😙', '😚', '😋', '😛', '😝', '😜', '🤪',
    '👍', '👎', '👏', '🙌', '🤝', '✨', '🔥', '💯',
    '❤️', '💙', '💚', '💛', '🧡', '💜', '🖤', '🤍',
    '⭐', '🌟', '💫', '✅', '❌', '⚡', '🎉', '🎊',
  ];

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const dataUrl = e.target?.result as string;
        setUploadedLogos([...uploadedLogos, dataUrl]);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleAddElement = () => {
    if (activeTab === 'logo' && uploadedLogos.length > 0) {
      onAddElement?.('logo', { imageUrl: uploadedLogos[uploadedLogos.length - 1] });
    } else if (activeTab === 'sticker') {
      onAddElement?.('sticker', { emoji: selectedEmoji });
    } else if (activeTab === 'watermark' && uploadedLogos.length > 0) {
      onAddElement?.('watermark', { imageUrl: uploadedLogos[uploadedLogos.length - 1], opacity: 0.3 });
    }
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-sm z-40 animate-fade-in"
        onClick={onClose}
      />

      {/* Sidebar Panel */}
      <div className="fixed right-0 top-0 h-screen w-[380px] bg-[#1a1d2e]/95 backdrop-blur-xl border-l border-white/10 overflow-y-auto z-50 shadow-2xl animate-slide-in-right">
        {/* Header */}
        <div className="p-4 border-b border-white/10 sticky top-0 bg-[#1a1d2e]/95 backdrop-blur-xl z-10">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-white font-semibold flex items-center gap-2">
              <Package className="w-5 h-5 text-opus-purple-400" />
              Brand Elements
            </h3>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-white transition-colors p-1 hover:bg-white/10 rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Tab Navigation */}
          <div className="flex gap-2">
            <button
              onClick={() => setActiveTab('logo')}
              className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'logo'
                  ? 'bg-opus-purple-600 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Award className="w-4 h-4" />
              Logo
            </button>
            <button
              onClick={() => setActiveTab('sticker')}
              className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'sticker'
                  ? 'bg-opus-purple-600 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Smile className="w-4 h-4" />
              Sticker
            </button>
            <button
              onClick={() => setActiveTab('watermark')}
              className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'watermark'
                  ? 'bg-opus-purple-600 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Droplet className="w-4 h-4" />
              Watermark
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4">
          {/* Logo Tab */}
          {activeTab === 'logo' && (
            <>
              <div className="text-center">
                <p className="text-gray-400 text-sm mb-4">
                  Upload your brand logo to display on your stream
                </p>

                {/* Upload Button */}
                <label className="cursor-pointer">
                  <div className="w-full p-8 border-2 border-dashed border-white/20 rounded-xl hover:border-opus-purple-500 transition-colors bg-white/5 hover:bg-white/10">
                    <Upload className="w-12 h-12 mx-auto mb-3 text-gray-400" />
                    <p className="text-white font-medium mb-1">Click to upload logo</p>
                    <p className="text-gray-500 text-xs">PNG, JPG, SVG up to 5MB</p>
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {/* Uploaded Logos */}
              {uploadedLogos.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-white text-sm font-semibold">Your Logos</h4>
                  <div className="grid grid-cols-2 gap-3">
                    {uploadedLogos.map((logo, idx) => (
                      <div
                        key={idx}
                        className="aspect-square bg-white/5 rounded-xl border border-white/10 p-3 hover:border-opus-purple-500 cursor-pointer transition-all group"
                        onClick={() => onAddElement?.('logo', { imageUrl: logo })}
                      >
                        <div className="w-full h-full flex items-center justify-center">
                          <img src={logo} alt="Logo" className="max-w-full max-h-full object-contain" />
                        </div>
                        <div className="opacity-0 group-hover:opacity-100 transition-opacity text-center mt-2">
                          <p className="text-xs text-opus-purple-400 font-medium">Click to add</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Preset Logos */}
              <div className="space-y-3">
                <h4 className="text-white text-sm font-semibold">Preset Logos</h4>
                <div className="grid grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className="aspect-square bg-gradient-to-br from-opus-purple-600/20 to-opus-gold-500/20 rounded-xl border border-white/10 p-4 hover:border-opus-purple-500 cursor-pointer transition-all flex items-center justify-center"
                    >
                      <Star className="w-12 h-12 text-opus-purple-400" />
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Sticker Tab */}
          {activeTab === 'sticker' && (
            <>
              <div className="text-center">
                <p className="text-gray-400 text-sm mb-4">
                  Add emoji stickers to your stream
                </p>
              </div>

              {/* Emoji Grid */}
              <div className="grid grid-cols-8 gap-2">
                {popularEmojis.map((emoji, idx) => (
                  <button
                    key={idx}
                    onClick={() => setSelectedEmoji(emoji)}
                    className={`aspect-square rounded-lg text-2xl hover:bg-white/10 transition-all flex items-center justify-center ${
                      selectedEmoji === emoji
                        ? 'bg-opus-purple-600 ring-2 ring-opus-purple-400'
                        : 'bg-white/5'
                    }`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              {/* Selected Preview */}
              <div className="bg-white/5 rounded-xl p-6 border border-white/10">
                <p className="text-gray-400 text-xs mb-3 text-center">Selected Sticker</p>
                <div className="text-center text-6xl mb-3">{selectedEmoji}</div>
                <button
                  onClick={() => onAddElement?.('sticker', { emoji: selectedEmoji })}
                  className="w-full px-4 py-2 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg transition-colors font-semibold text-sm"
                >
                  Add Sticker
                </button>
              </div>
            </>
          )}

          {/* Watermark Tab */}
          {activeTab === 'watermark' && (
            <>
              <div className="text-center">
                <p className="text-gray-400 text-sm mb-4">
                  Add a subtle watermark to protect your content
                </p>

                {/* Upload Button */}
                <label className="cursor-pointer">
                  <div className="w-full p-8 border-2 border-dashed border-white/20 rounded-xl hover:border-opus-purple-500 transition-colors bg-white/5 hover:bg-white/10">
                    <Droplet className="w-12 h-12 mx-auto mb-3 text-gray-400" />
                    <p className="text-white font-medium mb-1">Upload watermark</p>
                    <p className="text-gray-500 text-xs">PNG with transparency recommended</p>
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {/* Watermark Settings */}
              {uploadedLogos.length > 0 && (
                <div className="space-y-4">
                  <h4 className="text-white text-sm font-semibold">Watermark Settings</h4>

                  {/* Opacity Control */}
                  <div>
                    <label className="text-gray-300 text-sm block mb-2">Opacity</label>
                    <input
                      type="range"
                      min="10"
                      max="100"
                      defaultValue="30"
                      className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-opus-purple-600"
                    />
                    <div className="flex justify-between text-xs text-gray-500 mt-1">
                      <span>10%</span>
                      <span>100%</span>
                    </div>
                  </div>

                  {/* Position Presets */}
                  <div>
                    <label className="text-gray-300 text-sm block mb-2">Position</label>
                    <div className="grid grid-cols-3 gap-2">
                      {['Top Left', 'Top Right', 'Center', 'Bottom Left', 'Bottom Right', 'Custom'].map((pos) => (
                        <button
                          key={pos}
                          className="px-3 py-2 bg-white/5 hover:bg-opus-purple-600 text-gray-300 hover:text-white rounded-lg text-xs transition-all"
                        >
                          {pos}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    onClick={() => onAddElement?.('watermark', {
                      imageUrl: uploadedLogos[uploadedLogos.length - 1],
                      opacity: 0.3,
                      position: 'bottom-right'
                    })}
                    className="w-full px-4 py-2.5 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg transition-colors font-semibold"
                  >
                    Add Watermark
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
