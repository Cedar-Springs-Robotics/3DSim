import { FIELD_HALF_LENGTH_M, FIELD_HALF_WIDTH_M } from './constants';
import type { Vec3 } from './types';

/**
 * LOCKED AXIS CONVERSION:
 * WPILib (X-forward, Y-left, Z-up; field [0..16.46] x [0..8.23])
 *   -> Three.js (right-handed Y-up, field centered at origin)
 *
 * Formulas:
 *   three.x = wx - 8.23           (Blue wall wx=0 -> -8.23, Red wall wx=16.46 -> +8.23)
 *   three.y = wz                  (Height up)
 *   three.z = -(wy - 4.115)       (Left +wy -> -Z, Right -wy -> +Z)
 *   threeYawRad = headingDeg * Math.PI / 180 (CCW+ around +Y)
 */
export function wpiToThree(wx: number, wy: number, wz = 0): Vec3 {
  return {
    x: wx - FIELD_HALF_LENGTH_M,
    y: wz,
    z: -(wy - FIELD_HALF_WIDTH_M),
  };
}

/**
 * Inverse conversion: Three.js world coordinates -> WPILib field coordinates.
 */
export function threeToWpi(tx: number, ty: number, tz: number): Vec3 {
  return {
    x: tx + FIELD_HALF_LENGTH_M,
    y: FIELD_HALF_WIDTH_M - tz,
    z: ty,
  };
}

/**
 * Converts WPILib heading in degrees (CCW+, 0 = facing +X Red wall)
 * to Three.js Euler Y rotation in radians (CCW+ around +Y).
 */
export function wpiHeadingToThreeYawRad(headingDeg: number): number {
  return (headingDeg * Math.PI) / 180;
}

/**
 * Inverse conversion: Three.js yaw radians -> WPILib heading degrees.
 */
export function threeYawRadToWpiHeadingDeg(yawRad: number): number {
  return (yawRad * 180) / Math.PI;
}

/**
 * Converts a module's robot-local WPILib position (mx fwd, my left)
 * to robot-local Three.js position (mx, 0, -my).
 *
 * Verified module positions:
 *   0 FL (+0.35, +0.35) -> (+0.35, 0, -0.35)
 *   1 FR (+0.35, -0.35) -> (+0.35, 0, +0.35)
 *   2 BL (-0.35, +0.35) -> (-0.35, 0, -0.35)
 *   3 BR (-0.35, -0.35) -> (-0.35, 0, +0.35)
 */
export function wpiModuleLocalToThree(mx: number, my: number): Vec3 {
  return {
    x: mx,
    y: 0,
    z: -my,
  };
}

/**
 * Converts WPILib module steer angle (deg, CCW+) to Three.js local Y rotation (rad, CCW+).
 */
export function wpiModuleAngleToThreeRad(angleDeg: number): number {
  return (angleDeg * Math.PI) / 180;
}

/**
 * Computes wheel spin angle delta around local +Z axle for forward linear speed (m/s).
 * Rolling forward (+X) requires negative rotation around +Z by right-hand rule:
 *   deltaWheelRad = -(speedMps / wheelRadiusM) * dtSec
 */
export function computeWheelRollDeltaRad(
  speedMps: number,
  wheelRadiusM: number,
  dtSec: number,
): number {
  if (wheelRadiusM <= 0) return 0;
  return -(speedMps / wheelRadiusM) * dtSec;
}

/**
 * Wraps an angle in radians to (-PI, PI].
 */
export function wrapAngleRad(angleRad: number): number {
  let a = (angleRad + Math.PI) % (2 * Math.PI);
  if (a <= 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/**
 * Wraps an angle in degrees to (-180, 180].
 */
export function wrapAngleDeg(angleDeg: number): number {
  let a = (angleDeg + 180) % 360;
  if (a <= 0) a += 360;
  return a - 180;
}
