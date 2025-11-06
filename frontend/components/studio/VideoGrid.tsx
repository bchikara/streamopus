'use client';

import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface Participant {
  id: string;
  name: string;
  stream: MediaStream | null;
  isCameraOn: boolean;
  isMicOn: boolean;
}

interface VideoGridProps {
  participants: Participant[];
  renderVideoTile: (participant: Participant, index: number) => React.ReactNode;
}

/**
 * Get grid layout classes based on participant count
 * IMPORTANT: Always use 3x3 grid when using pagination to maintain consistent heights
 */
const getGridClass = (count: number, hasMultiplePages: boolean): string => {
  // If pagination is active, always use 3x3 to maintain consistent heights
  if (hasMultiplePages) {
    return 'grid-cols-3 grid-rows-3';
  }

  // Otherwise, use dynamic layouts for better space usage
  if (count === 1) return 'grid-cols-1 grid-rows-1';
  if (count === 2) return 'grid-cols-2 grid-rows-1';
  if (count === 3) return 'grid-cols-3 grid-rows-1';
  if (count === 4) return 'grid-cols-2 grid-rows-2';
  if (count === 5 || count === 6) return 'grid-cols-3 grid-rows-2';
  if (count === 7 || count === 8 || count === 9) return 'grid-cols-3 grid-rows-3';
  return 'grid-cols-3 grid-rows-3';
};

export default function VideoGrid({ participants, renderVideoTile }: VideoGridProps) {
  const [currentPage, setCurrentPage] = useState(0);

  const MAX_PER_PAGE = 9;
  const totalParticipants = participants.length;
  const totalPages = Math.ceil(totalParticipants / MAX_PER_PAGE);
  const hasMultiplePages = totalPages > 1;

  // Get participants for current page
  const startIndex = currentPage * MAX_PER_PAGE;
  const endIndex = Math.min(startIndex + MAX_PER_PAGE, totalParticipants);
  const visibleParticipants = participants.slice(startIndex, endIndex);

  const handlePrevPage = () => {
    setCurrentPage((prev) => Math.max(0, prev - 1));
  };

  const handleNextPage = () => {
    setCurrentPage((prev) => Math.min(totalPages - 1, prev + 1));
  };

  console.log('🎬 [VideoGrid] Rendering:', {
    totalParticipants,
    visibleCount: visibleParticipants.length,
    currentPage,
    totalPages,
  });

  return (
    <div className="relative w-full h-full flex items-center gap-4">
      {/* Left Carousel Button - Outside the grid */}
      {hasMultiplePages && (
        <button
          onClick={handlePrevPage}
          disabled={currentPage === 0}
          className="flex-shrink-0 w-12 h-12 rounded-full bg-black/80 backdrop-blur-xl border border-white/20 hover:bg-black/90 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center text-white transition-all shadow-xl"
          title="Previous page"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}

      {/* Video Grid - CSS Grid Layout */}
      <div className="flex-1 h-full">
        <div
          className={`grid gap-4 w-full h-full ${getGridClass(visibleParticipants.length, hasMultiplePages)}`}
          style={{
            gridAutoRows: '1fr',
          }}
        >
          {visibleParticipants.map((participant, index) => (
            <div key={participant.id} className="w-full h-full min-h-0">
              {renderVideoTile(participant, startIndex + index)}
            </div>
          ))}
        </div>
      </div>

      {/* Right Carousel Button - Outside the grid */}
      {hasMultiplePages && (
        <button
          onClick={handleNextPage}
          disabled={currentPage === totalPages - 1}
          className="flex-shrink-0 w-12 h-12 rounded-full bg-black/80 backdrop-blur-xl border border-white/20 hover:bg-black/90 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center text-white transition-all shadow-xl"
          title="Next page"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}
    </div>
  );
}
