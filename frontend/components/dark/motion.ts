/** Shared motion tokens for the dark/lime landing (research-tuned). */
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;       // entrances / reveals
export const EASE_OUT_QUART = [0.23, 1, 0.32, 1] as const; // strong intentional ease-out
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const;    // on-screen movement

export const SPRING_SNAPPY = { type: 'spring', stiffness: 300, damping: 30, mass: 1 } as const;
export const SPRING_SMOOTH = { type: 'spring', stiffness: 200, damping: 26 } as const;
export const SPRING_TILE = { type: 'spring', stiffness: 220, damping: 24 } as const;

export const DUR = { micro: 0.18, ui: 0.26, reveal: 0.6, big: 0.8 } as const;
