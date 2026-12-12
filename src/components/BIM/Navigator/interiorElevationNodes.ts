import { FACES } from '../Views/faces';
import type { Face, RoomRef } from '../Views/interiorElevationTypes';

export interface NavigatorNode {
  id: string;
  label: string;
  children?: NavigatorNode[];
  view?: { type: 'interior-elevation'; roomId: string; storeyId: string; face: Face };
}

/** "Bedroom 1" -> BED1, "Living Room" -> LIV */
export function roomCode(room: RoomRef): string {
  if (room.code) return room.code;
  const letters = (room.name.match(/\p{L}+/u)?.[0] ?? 'RM').slice(0, 3).toUpperCase();
  return letters + (room.name.match(/\d+/)?.[0] ?? '');
}

/** One group per room, each expanding to its four faces. */
export function buildInteriorElevationNode(rooms: RoomRef[]): NavigatorNode {
  const used = new Set<string>();
  return {
    id: 'interior-elevations',
    label: 'Interior Elevations',
    children: rooms.map((room) => {
      const base = roomCode(room);
      let code = base;
      for (let n = 2; used.has(code); n++) code = `${base}_${n}`;
      used.add(code);
      return {
        id: `ie:${room.id}`,
        label: room.name,
        children: FACES.map((face) => ({
          id: `ie:${room.id}:${face}`,
          label: `${code}-${face}`,
          view: { type: 'interior-elevation' as const, roomId: room.id, storeyId: room.storeyId, face },
        })),
      };
    }),
  };
}
