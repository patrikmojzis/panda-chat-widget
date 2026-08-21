// The small upper-left sparkle makes the combined paths asymmetrical. Center
// their visible bounds in the viewport so the mark reads centered in circles.
export const PANDA_SPARKLE_VIEW_BOX = '-1.1 -1.5 24 24' as const;
export const PANDA_SPARKLE_PATHS = [
  'm12 3-1.2 3.3a5 5 0 0 1-3 3L4.5 10.5l3.3 1.2a5 5 0 0 1 3 3L12 18l1.2-3.3a5 5 0 0 1 3-3l3.3-1.2-3.3-1.2a5 5 0 0 1-3-3L12 3Z',
  'm5 3-.4 1.1a2 2 0 0 1-1.2 1.2L2.3 5.7l1.1.4a2 2 0 0 1 1.2 1.2L5 8.4l.4-1.1a2 2 0 0 1 1.2-1.2l1.1-.4-1.1-.4a2 2 0 0 1-1.2-1.2L5 3Z',
] as const;
