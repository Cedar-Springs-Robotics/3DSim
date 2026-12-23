import { describe, expect, it } from 'vitest';
import {
  computeWheelRollDeltaRad,
  threeToWpi,
  threeYawRadToWpiHeadingDeg,
  wpiHeadingToThreeYawRad,
  wpiModuleAngleToThreeRad,
  wpiModuleLocalToThree,
  wpiToThree,
  wrapAngleDeg,
  wrapAngleRad,
} from '../src/core/axisConverter';
import { FIELD_LENGTH_M, FIELD_WIDTH_M, ROBOT_WHEEL_RADIUS_M } from '../src/core/constants';

describe('axisConverter — LOCKED WPILib -> Three.js conversions', () => {
  it('centers the field at origin (8.23, 4.115, 0) -> (0, 0, 0)', () => {
    const center = wpiToThree(FIELD_LENGTH_M / 2, FIELD_WIDTH_M / 2, 0);
    expect(center.x).toBeCloseTo(0, 6);
    expect(center.y).toBeCloseTo(0, 6);
    expect(center.z).toBeCloseTo(0, 6);
  });

  it('maps Blue wall (wx=0) to -8.23 and Red wall (wx=16.46) to +8.23', () => {
    const blueWall = wpiToThree(0, 4.115, 0);
    const redWall = wpiToThree(16.46, 4.115, 0);
    expect(blueWall.x).toBeCloseTo(-8.23, 6);
    expect(redWall.x).toBeCloseTo(8.23, 6);
  });

  it('driving forward (+wx) moves robot toward Red wall (+X_three)', () => {
    const p0 = wpiToThree(2.0, 4.115);
    const p1 = wpiToThree(5.0, 4.115);
    expect(p1.x - p0.x).toBeCloseTo(3.0, 6);
    expect(p1.z - p0.z).toBeCloseTo(0, 6);
  });

  it('strafing left (+wy) moves robot toward -Z_three', () => {
    const p0 = wpiToThree(4.0, 4.115);
    const p1 = wpiToThree(4.0, 6.115);
    expect(p1.x - p0.x).toBeCloseTo(0, 6);
    expect(p1.z - p0.z).toBeCloseTo(-2.0, 6);
  });

  it('preserves height wz -> +Y_three and round-trips cleanly via threeToWpi', () => {
    const three = wpiToThree(12.34, 2.75, 1.65);
    expect(three.y).toBeCloseTo(1.65, 6);
    const back = threeToWpi(three.x, three.y, three.z);
    expect(back.x).toBeCloseTo(12.34, 6);
    expect(back.y).toBeCloseTo(2.75, 6);
    expect(back.z).toBeCloseTo(1.65, 6);
  });

  it('maps CCW+ heading degrees to +Y_three radians and round-trips', () => {
    expect(wpiHeadingToThreeYawRad(0)).toBeCloseTo(0, 6);
    expect(wpiHeadingToThreeYawRad(90)).toBeCloseTo(Math.PI / 2, 6);
    expect(wpiHeadingToThreeYawRad(-45)).toBeCloseTo(-Math.PI / 4, 6);
    expect(threeYawRadToWpiHeadingDeg(wpiHeadingToThreeYawRad(135))).toBeCloseTo(135, 6);
  });

  it('places all 4 MAXSwerve modules at exact locked Three.js local coordinates', () => {
    // 0: FL (+0.35, +0.35) -> (+0.35, 0, -0.35)
    expect(wpiModuleLocalToThree(0.35, 0.35)).toEqual({ x: 0.35, y: 0, z: -0.35 });
    // 1: FR (+0.35, -0.35) -> (+0.35, 0, +0.35)
    expect(wpiModuleLocalToThree(0.35, -0.35)).toEqual({ x: 0.35, y: 0, z: 0.35 });
    // 2: BL (-0.35, +0.35) -> (-0.35, 0, -0.35)
    expect(wpiModuleLocalToThree(-0.35, 0.35)).toEqual({ x: -0.35, y: 0, z: -0.35 });
    // 3: BR (-0.35, -0.35) -> (-0.35, 0, +0.35)
    expect(wpiModuleLocalToThree(-0.35, -0.35)).toEqual({ x: -0.35, y: 0, z: 0.35 });
  });

  it('computes steer yaw (+angleRad) and forward wheel roll (-speed/r * dt around +Z)', () => {
    expect(wpiModuleAngleToThreeRad(45)).toBeCloseTo(Math.PI / 4, 6);
    const deltaFwd = computeWheelRollDeltaRad(2.0, ROBOT_WHEEL_RADIUS_M, 0.02);
    expect(deltaFwd).toBeLessThan(0);
    expect(deltaFwd).toBeCloseTo(-(2.0 / ROBOT_WHEEL_RADIUS_M) * 0.02, 6);

    const deltaRev = computeWheelRollDeltaRad(-2.0, ROBOT_WHEEL_RADIUS_M, 0.02);
    expect(deltaRev).toBeGreaterThan(0);
  });

  it('wraps angles into (-PI, PI] and (-180, 180]', () => {
    expect(wrapAngleDeg(270)).toBeCloseTo(-90, 6);
    expect(wrapAngleDeg(-270)).toBeCloseTo(90, 6);
    expect(wrapAngleRad(Math.PI * 1.5)).toBeCloseTo(-Math.PI / 2, 6);
  });
});
