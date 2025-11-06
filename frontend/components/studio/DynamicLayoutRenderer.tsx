'use client';

import { ReactNode } from 'react';
import { getLayoutConfig, LayoutType, VideoTilePosition } from '@/lib/layoutConfig';

interface Participant {
  id: string;
  name: string;
  stream?: MediaStream;
  isCameraOn?: boolean;
  isMicOn?: boolean;
}

interface DynamicLayoutRendererProps {
  layoutId: LayoutType;
  participants: Participant[];
  renderVideoTile: (participant: Participant, index: number, tileConfig: VideoTilePosition) => ReactNode;
}

export default function DynamicLayoutRenderer({
  layoutId,
  participants,
  renderVideoTile,
}: DynamicLayoutRendererProps) {
  // Get the layout configuration
  const layoutConfig = getLayoutConfig(layoutId);

  // Ensure we don't exceed the layout's max participants
  let displayParticipants = participants.slice(0, layoutConfig.maxParticipants);

  // Reverse order for overlay layouts (PiP, floating overlay)
  // This puts media stream/invite card in background and host camera in overlay
  if (layoutConfig.reverseOrder) {
    displayParticipants = [...displayParticipants].reverse();
  }

  // Build Tailwind classes for positioning
  const buildTileClasses = (tile: VideoTilePosition): string => {
    const classes = [
      tile.width,
      tile.height,
      tile.position || 'relative',
      tile.rounded ? `rounded-${tile.rounded}` : '',
      tile.top ? `top-[${tile.top}]` : '',
      tile.left ? `left-[${tile.left}]` : '',
      tile.right ? `right-[${tile.right}]` : '',
      tile.bottom ? `bottom-[${tile.bottom}]` : '',
      tile.zIndex ? `z-${tile.zIndex}` : '',
    ];

    return classes.filter(Boolean).join(' ');
  };

  return (
    <div className={`${layoutConfig.containerStyle} transition-all duration-300 ease-in-out`}>
      {displayParticipants.map((participant, index) => {
        const tileConfig = layoutConfig.tiles[index] || layoutConfig.tiles[0];
        const tileClasses = buildTileClasses(tileConfig);

        return (
          <div
            key={participant.id}
            className={tileClasses}
            style={{
              // Fallback for dynamic values that Tailwind can't generate
              ...(tileConfig.width.startsWith('w-[') && {
                width: tileConfig.width.replace('w-[', '').replace(']', '')
              }),
              ...(tileConfig.height.startsWith('h-[') && {
                height: tileConfig.height.replace('h-[', '').replace(']', '')
              }),
              ...(tileConfig.top && { top: tileConfig.top }),
              ...(tileConfig.left && { left: tileConfig.left }),
              ...(tileConfig.right && { right: tileConfig.right }),
              ...(tileConfig.bottom && { bottom: tileConfig.bottom }),
              ...(tileConfig.zIndex && { zIndex: tileConfig.zIndex }),
            }}
          >
            {renderVideoTile(participant, index, tileConfig)}
          </div>
        );
      })}
    </div>
  );
}
