'use client';

import { useState } from 'react';
import { Package, Upload, Smile, Droplet, Star, Award, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';

interface BrandSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onAddElement?: (type: 'logo' | 'sticker' | 'watermark', data: unknown) => void;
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


  // Asset library: a reference surface you pull from while running the room, so
  // non-modal — it used to dim the whole room with bg-black/30 to browse logos.
  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      side="right"
      width="w-[380px]"
      header={
        <div className="flex-shrink-0 border-b border-white/[0.08] p-4">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="cue-sheet-title" className="flex items-center gap-2 font-display text-base font-medium tracking-tight text-cue-text">
              <Package className="h-4 w-4 text-cue-lime" />
              Brand elements
            </h2>
            <button
              onClick={onClose}
              aria-label="Close brand elements"
              className="rounded-cue p-1.5 text-cue-muted transition-colors hover:bg-white/[0.06] hover:text-cue-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Tab Navigation */}
          <div className="flex gap-2">
            <button
              onClick={() => setActiveTab('logo')}
              className={`flex-1 px-3 py-2 rounded-cue text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'logo'
                  ? 'bg-cue-lime text-cue-bg'
                  : 'text-cue-muted hover:text-cue-text hover:bg-white/5'
              }`}
            >
              <Award className="w-4 h-4" />
              Logo
            </button>
            <button
              onClick={() => setActiveTab('sticker')}
              className={`flex-1 px-3 py-2 rounded-cue text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'sticker'
                  ? 'bg-cue-lime text-cue-bg'
                  : 'text-cue-muted hover:text-cue-text hover:bg-white/5'
              }`}
            >
              <Smile className="w-4 h-4" />
              Sticker
            </button>
            <button
              onClick={() => setActiveTab('watermark')}
              className={`flex-1 px-3 py-2 rounded-cue text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'watermark'
                  ? 'bg-cue-lime text-cue-bg'
                  : 'text-cue-muted hover:text-cue-text hover:bg-white/5'
              }`}
            >
              <Droplet className="w-4 h-4" />
              Watermark
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 p-4">
          {/* Logo Tab */}
          {activeTab === 'logo' && (
            <>
              <div className="text-center">
                <p className="text-cue-muted text-sm mb-4">
                  Upload your brand logo to display on your stream
                </p>

                {/* Upload Button */}
                <label className="cursor-pointer">
                  <div className="w-full p-8 border-2 border-dashed border-white/[0.08] rounded-cue-lg hover:border-cue-lime/30 transition-colors bg-white/5 hover:bg-white/10">
                    <Upload className="w-12 h-12 mx-auto mb-3 text-cue-muted" />
                    <p className="text-cue-text font-medium mb-1">Click to upload logo</p>
                    <p className="text-cue-faint text-xs">PNG, JPG, SVG up to 5MB</p>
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
                  <h4 className="text-cue-text text-sm font-semibold">Your Logos</h4>
                  <div className="grid grid-cols-2 gap-3">
                    {uploadedLogos.map((logo, idx) => (
                      <div
                        key={idx}
                        className="aspect-square bg-white/5 rounded-cue-lg border border-white/[0.08] p-3 hover:border-cue-lime/30 cursor-pointer transition-all group"
                        onClick={() => onAddElement?.('logo', { imageUrl: logo })}
                      >
                        <div className="w-full h-full flex items-center justify-center">
                          {/* eslint-disable-next-line @next/next/no-img-element -- user-uploaded logo data-URL in a flexible box; next/image needs fixed dims */}
                          <img src={logo} alt="Logo" className="max-w-full max-h-full object-contain" />
                        </div>
                        <div className="opacity-0 group-hover:opacity-100 transition-opacity text-center mt-2">
                          <p className="text-xs text-cue-lime font-medium">Click to add</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Preset Logos */}
              <div className="space-y-3">
                <h4 className="text-cue-text text-sm font-semibold">Preset Logos</h4>
                <div className="grid grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className="aspect-square bg-cue-lime/10 rounded-cue-lg border border-white/[0.08] p-4 hover:border-cue-lime/30 cursor-pointer transition-all flex items-center justify-center"
                    >
                      <Star className="w-12 h-12 text-cue-lime" />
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
                <p className="text-cue-muted text-sm mb-4">
                  Add emoji stickers to your stream
                </p>
              </div>

              {/* Emoji Grid */}
              <div className="grid grid-cols-8 gap-2">
                {popularEmojis.map((emoji, idx) => (
                  <button
                    key={idx}
                    onClick={() => setSelectedEmoji(emoji)}
                    className={`aspect-square rounded-cue text-2xl hover:bg-white/10 transition-all flex items-center justify-center ${
                      selectedEmoji === emoji
                        ? 'bg-cue-lime ring-2 ring-cue-lime'
                        : 'bg-white/5'
                    }`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              {/* Selected Preview */}
              <div className="bg-white/5 rounded-cue-lg p-6 border border-white/[0.08]">
                <p className="text-cue-muted text-xs mb-3 text-center">Selected Sticker</p>
                <div className="text-center text-6xl mb-3">{selectedEmoji}</div>
                <button
                  onClick={() => onAddElement?.('sticker', { emoji: selectedEmoji })}
                  className="w-full px-4 py-2 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg rounded-cue transition-colors font-semibold text-sm"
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
                <p className="text-cue-muted text-sm mb-4">
                  Add a subtle watermark to protect your content
                </p>

                {/* Upload Button */}
                <label className="cursor-pointer">
                  <div className="w-full p-8 border-2 border-dashed border-white/[0.08] rounded-cue-lg hover:border-cue-lime/30 transition-colors bg-white/5 hover:bg-white/10">
                    <Droplet className="w-12 h-12 mx-auto mb-3 text-cue-muted" />
                    <p className="text-cue-text font-medium mb-1">Upload watermark</p>
                    <p className="text-cue-faint text-xs">PNG with transparency recommended</p>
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
                  <h4 className="text-cue-text text-sm font-semibold">Watermark Settings</h4>

                  {/* Opacity Control */}
                  <div>
                    <label className="text-cue-text text-sm block mb-2">Opacity</label>
                    <input
                      type="range"
                      min="10"
                      max="100"
                      defaultValue="30"
                      className="w-full h-2 bg-cue-raised rounded-cue appearance-none cursor-pointer accent-cue-lime"
                    />
                    <div className="flex justify-between text-xs text-cue-faint mt-1">
                      <span>10%</span>
                      <span>100%</span>
                    </div>
                  </div>

                  {/* Position Presets */}
                  <div>
                    <label className="text-cue-text text-sm block mb-2">Position</label>
                    <div className="grid grid-cols-3 gap-2">
                      {['Top Left', 'Top Right', 'Center', 'Bottom Left', 'Bottom Right', 'Custom'].map((pos) => (
                        <button
                          key={pos}
                          className="px-3 py-2 bg-white/5 hover:bg-cue-lime text-cue-muted hover:text-cue-bg rounded-cue text-xs transition-all"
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
                    className="w-full px-4 py-2.5 bg-cue-lime hover:bg-cue-lime/90 text-cue-bg rounded-cue transition-colors font-semibold"
                  >
                    Add Watermark
                  </button>
                </div>
              )}
            </>
          )}
      </div>
    </Sheet>
  );
}
