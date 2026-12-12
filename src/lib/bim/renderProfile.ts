export const ANDROID_DRAW_CALL_BUDGET = 50_000;

export interface RenderProfile {
  rendererOptions: { antialias: boolean; alpha: boolean; powerPreference: 'default' | 'high-performance' };
  shadows: boolean;
  maxPixelRatio: number;
  drawCallBudget: number | null;
}

export function getRenderProfile(userAgent: string): RenderProfile {
  const android = /Android/i.test(userAgent);
  return {
    rendererOptions: {
      antialias: !android,
      alpha: true,
      powerPreference: android ? 'default' : 'high-performance',
    },
    shadows: !android,
    maxPixelRatio: android ? 1 : 2,
    drawCallBudget: android ? ANDROID_DRAW_CALL_BUDGET : null,
  };
}
