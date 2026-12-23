export type InputPlatform = 'desktop' | 'android' | 'ios' | 'tablet';

export interface PlatformInfo {
  platform: InputPlatform;
  isTouch: boolean;
  isMobile: boolean;
  isAndroid: boolean;
  supportsGamepad: boolean;
  supportsGyro: boolean;
  isLandscape: boolean;
  viewportWidth: number;
  viewportHeight: number;
  controlScale: number; // 0.72..1.18 responsive scaling for touch controls
}

/**
 * Pure platform classification helper testable with arbitrary UA/viewport inputs.
 */
export function classifyPlatform(
  userAgent: string,
  hasTouch: boolean,
  maxTouchPoints: number,
  width: number,
  height: number,
): PlatformInfo {
  const ua = userAgent.toLowerCase();
  const isAndroid = ua.includes('android');
  const isIOS = /iphone|ipad|ipod/.test(ua) || (ua.includes('macintosh') && maxTouchPoints > 1);
  const isTouch = hasTouch || maxTouchPoints > 0;
  const shortestSide = Math.min(width, height);
  const isTablet = isTouch && shortestSide >= 640 && (isAndroid || isIOS || ua.includes('tablet'));

  let platform: InputPlatform = 'desktop';
  if (isTablet) platform = 'tablet';
  else if (isAndroid) platform = 'android';
  else if (isIOS) platform = 'ios';
  else if (isTouch && shortestSide < 640) platform = 'android';

  const isMobile = platform === 'android' || platform === 'ios';
  const isLandscape = width >= height;

  // Smoothly scale touch controls across compact phones (360px), standard (412–844px), and tablets
  let controlScale = 1.0;
  if (shortestSide < 380) controlScale = 0.82;
  else if (shortestSide < 460) controlScale = 0.92;
  else if (shortestSide >= 768) controlScale = 1.12;

  return {
    platform,
    isTouch,
    isMobile,
    isAndroid,
    supportsGamepad: typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function',
    supportsGyro: typeof window !== 'undefined' && 'DeviceOrientationEvent' in window,
    isLandscape,
    viewportWidth: width,
    viewportHeight: height,
    controlScale,
  };
}

export function detectCurrentPlatform(): PlatformInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return classifyPlatform('', false, 0, 1280, 720);
  }
  const hasTouch =
    'ontouchstart' in window || window.matchMedia?.('(pointer: coarse)')?.matches === true;
  return classifyPlatform(
    navigator.userAgent || '',
    hasTouch,
    navigator.maxTouchPoints || 0,
    window.innerWidth,
    window.innerHeight,
  );
}

/** Pure helper mapping raw gamepad axis through deadzone and exponential curve. */
export function applyAxisCurve(raw: number, deadzone: number, exponent: number, sensitivity: number): number {
  const abs = Math.abs(raw);
  if (abs <= deadzone) return 0;
  const norm = Math.min(1, (abs - deadzone) / Math.max(0.01, 1 - deadzone));
  return Math.max(-1, Math.min(1, Math.sign(raw) * Math.pow(norm, exponent) * sensitivity));
}

/** Pure helper mapping gyroscope tilt angle to normalized steering [-1, 1]. */
export function mapGyroTiltToSteer(
  rawTiltDeg: number,
  neutralDeg: number,
  deadzoneDeg: number,
  sensitivity: number,
): number {
  const delta = rawTiltDeg - neutralDeg;
  const abs = Math.abs(delta);
  if (abs <= deadzoneDeg) return 0;
  const maxAngle = 28 / Math.max(0.4, sensitivity);
  const norm = Math.min(1, (abs - deadzoneDeg) / Math.max(4, maxAngle - deadzoneDeg));
  return Math.max(-1, Math.min(1, Math.sign(delta) * Math.pow(norm, 1.18)));
}
