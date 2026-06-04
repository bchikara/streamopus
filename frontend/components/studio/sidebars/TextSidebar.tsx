'use client';

import { useState } from 'react';
import { Type, AlignLeft, AlignCenter, AlignRight, Bold, Italic, Underline, X, BarChart3, Heading1, Heading2 } from 'lucide-react';

interface TextSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onAddElement?: (type: 'text' | 'title' | 'subtitle' | 'lower-third', data: unknown) => void;
}

export default function TextSidebar({ isOpen, onClose, onAddElement }: TextSidebarProps) {
  const [activeTab, setActiveTab] = useState<'text' | 'title' | 'subtitle' | 'lower-third'>('text');
  const [textContent, setTextContent] = useState('Enter your text...');
  const [fontSize, setFontSize] = useState(24);
  const [fontColor, setFontColor] = useState('#ffffff');
  const [backgroundColor, setBackgroundColor] = useState('rgba(0, 0, 0, 0.5)');
  const [textAlign, setTextAlign] = useState<'left' | 'center' | 'right'>('left');
  const [fontWeight, setFontWeight] = useState<'normal' | 'bold'>('normal');
  const [fontStyle, setFontStyle] = useState<'normal' | 'italic'>('normal');
  const [textDecoration, setTextDecoration] = useState<'none' | 'underline'>('none');

  // Color presets
  const colorPresets = [
    { name: 'White', value: '#ffffff' },
    { name: 'Black', value: '#000000' },
    { name: 'Purple', value: '#a855f7' },
    { name: 'Gold', value: '#fbbf24' },
    { name: 'Red', value: '#ef4444' },
    { name: 'Blue', value: '#3b82f6' },
    { name: 'Green', value: '#10b981' },
    { name: 'Orange', value: '#f97316' },
  ];

  // Font families
  const fontFamilies = [
    { name: 'Inter', value: 'Inter, sans-serif' },
    { name: 'Roboto', value: 'Roboto, sans-serif' },
    { name: 'Montserrat', value: 'Montserrat, sans-serif' },
    { name: 'Poppins', value: 'Poppins, sans-serif' },
    { name: 'Playfair', value: 'Playfair Display, serif' },
    { name: 'Bebas Neue', value: 'Bebas Neue, cursive' },
  ];

  const [selectedFont, setSelectedFont] = useState(fontFamilies[0].value);

  const handleAddText = () => {
    const commonData = {
      text: textContent,
      fontSize,
      fontColor,
      backgroundColor,
      textAlign,
      fontWeight,
      fontStyle,
      textDecoration,
      fontFamily: selectedFont,
    };

    onAddElement?.(activeTab, commonData);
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
              <Type className="w-5 h-5 text-opus-purple-400" />
              Text Elements
            </h3>
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-white transition-colors p-1 hover:bg-white/10 rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Tab Navigation */}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setActiveTab('text')}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'text'
                  ? 'bg-opus-purple-600 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Type className="w-4 h-4" />
              Text
            </button>
            <button
              onClick={() => setActiveTab('title')}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'title'
                  ? 'bg-opus-purple-600 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Heading1 className="w-4 h-4" />
              Title
            </button>
            <button
              onClick={() => setActiveTab('subtitle')}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'subtitle'
                  ? 'bg-opus-purple-600 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Heading2 className="w-4 h-4" />
              Subtitle
            </button>
            <button
              onClick={() => setActiveTab('lower-third')}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 ${
                activeTab === 'lower-third'
                  ? 'bg-opus-purple-600 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              Lower Third
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 space-y-4">
          {/* Text Input */}
          <div>
            <label className="text-gray-300 text-sm font-medium block mb-2">
              {activeTab === 'title' ? 'Title Text' : activeTab === 'subtitle' ? 'Subtitle Text' : activeTab === 'lower-third' ? 'Name' : 'Text Content'}
            </label>
            <textarea
              value={textContent}
              onChange={(e) => setTextContent(e.target.value)}
              rows={3}
              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-opus-purple-500 resize-none"
              placeholder="Enter your text..."
            />
          </div>

          {/* Lower Third Additional Field */}
          {activeTab === 'lower-third' && (
            <div>
              <label className="text-gray-300 text-sm font-medium block mb-2">Subtitle/Role</label>
              <input
                type="text"
                placeholder="e.g., CEO, Host, Guest Speaker"
                className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-opus-purple-500"
              />
            </div>
          )}

          {/* Font Family */}
          <div>
            <label className="text-gray-300 text-sm font-medium block mb-2">Font Family</label>
            <select
              value={selectedFont}
              onChange={(e) => setSelectedFont(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-opus-purple-500"
            >
              {fontFamilies.map((font) => (
                <option key={font.value} value={font.value} style={{ fontFamily: font.value }}>
                  {font.name}
                </option>
              ))}
            </select>
          </div>

          {/* Font Size */}
          <div>
            <label className="text-gray-300 text-sm font-medium block mb-2">
              Font Size: {fontSize}px
            </label>
            <input
              type="range"
              min="12"
              max="96"
              step="2"
              value={fontSize}
              onChange={(e) => setFontSize(parseInt(e.target.value))}
              className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-opus-purple-600"
            />
            <div className="flex justify-between text-xs text-gray-500 mt-1">
              <span>12px</span>
              <span>96px</span>
            </div>
          </div>

          {/* Text Color */}
          <div>
            <label className="text-gray-300 text-sm font-medium block mb-2">Text Color</label>
            <div className="flex gap-2 mb-2">
              <input
                type="color"
                value={fontColor}
                onChange={(e) => setFontColor(e.target.value)}
                className="w-12 h-10 bg-white/5 border border-white/10 rounded-lg cursor-pointer"
              />
              <input
                type="text"
                value={fontColor}
                onChange={(e) => setFontColor(e.target.value)}
                className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-opus-purple-500"
              />
            </div>
            {/* Color Presets */}
            <div className="grid grid-cols-8 gap-2">
              {colorPresets.map((color) => (
                <button
                  key={color.value}
                  onClick={() => setFontColor(color.value)}
                  className={`w-full aspect-square rounded-lg border-2 transition-all ${
                    fontColor === color.value ? 'border-opus-purple-400 scale-110' : 'border-white/10'
                  }`}
                  style={{ backgroundColor: color.value }}
                  title={color.name}
                />
              ))}
            </div>
          </div>

          {/* Background Color */}
          <div>
            <label className="text-gray-300 text-sm font-medium block mb-2">Background Color</label>
            <div className="flex gap-2">
              <input
                type="color"
                value={backgroundColor.startsWith('rgba') ? '#000000' : backgroundColor}
                onChange={(e) => setBackgroundColor(e.target.value)}
                className="w-12 h-10 bg-white/5 border border-white/10 rounded-lg cursor-pointer"
              />
              <input
                type="text"
                value={backgroundColor}
                onChange={(e) => setBackgroundColor(e.target.value)}
                placeholder="rgba(0, 0, 0, 0.5)"
                className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-opus-purple-500"
              />
            </div>
          </div>

          {/* Text Formatting */}
          <div>
            <label className="text-gray-300 text-sm font-medium block mb-2">Formatting</label>
            <div className="flex gap-2">
              <button
                onClick={() => setFontWeight(fontWeight === 'bold' ? 'normal' : 'bold')}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                  fontWeight === 'bold'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 hover:bg-white/10'
                }`}
              >
                <Bold className="w-4 h-4" />
              </button>
              <button
                onClick={() => setFontStyle(fontStyle === 'italic' ? 'normal' : 'italic')}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                  fontStyle === 'italic'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 hover:bg-white/10'
                }`}
              >
                <Italic className="w-4 h-4" />
              </button>
              <button
                onClick={() => setTextDecoration(textDecoration === 'underline' ? 'none' : 'underline')}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                  textDecoration === 'underline'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 hover:bg-white/10'
                }`}
              >
                <Underline className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Text Alignment */}
          <div>
            <label className="text-gray-300 text-sm font-medium block mb-2">Text Alignment</label>
            <div className="flex gap-2">
              <button
                onClick={() => setTextAlign('left')}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                  textAlign === 'left'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 hover:bg-white/10'
                }`}
              >
                <AlignLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setTextAlign('center')}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                  textAlign === 'center'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 hover:bg-white/10'
                }`}
              >
                <AlignCenter className="w-4 h-4" />
              </button>
              <button
                onClick={() => setTextAlign('right')}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all flex items-center justify-center gap-2 ${
                  textAlign === 'right'
                    ? 'bg-opus-purple-600 text-white'
                    : 'bg-white/5 text-gray-400 hover:bg-white/10'
                }`}
              >
                <AlignRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Preview */}
          <div className="bg-white/5 rounded-xl p-4 border border-white/10">
            <p className="text-gray-400 text-xs mb-3">Preview</p>
            <div
              className="min-h-[80px] rounded-lg p-3 flex items-center justify-center"
              style={{ backgroundColor }}
            >
              <p
                style={{
                  fontSize: `${fontSize}px`,
                  color: fontColor,
                  textAlign,
                  fontWeight,
                  fontStyle,
                  textDecoration,
                  fontFamily: selectedFont,
                }}
              >
                {textContent}
              </p>
            </div>
          </div>

          {/* Add Button */}
          <button
            onClick={handleAddText}
            className="w-full px-4 py-2.5 bg-opus-purple-600 hover:bg-opus-purple-700 text-white rounded-lg transition-colors font-semibold flex items-center justify-center gap-2"
          >
            <Type className="w-4 h-4" />
            Add {activeTab === 'text' ? 'Text' : activeTab === 'title' ? 'Title' : activeTab === 'subtitle' ? 'Subtitle' : 'Lower Third'}
          </button>
        </div>
      </div>
    </>
  );
}
