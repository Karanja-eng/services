import type { Face } from './interiorElevationTypes';

/** Clockwise, i.e. the order you see walls when turning right. */
export const FACES: readonly Face[] = ['N', 'E', 'S', 'W'];

export const cycleFace = (face: Face, step: 1 | -1): Face =>
  FACES[(FACES.indexOf(face) + step + FACES.length) % FACES.length];
