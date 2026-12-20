/// <reference lib="webworker" />
/** Fits the room's walls to the tracker's points with the ar-map SDK, off the main thread. */
import { buildRoomGeometry, type RoomGeometry } from '@ar-map/sdk-web';
import type { ToWallWorker } from './wallFinder';

self.onmessage = (e: MessageEvent<ToWallWorker>) => {
  let g: RoomGeometry | null = null;
  try {
    // Points are sent relative to the floor; they are rougher than ar-map's own, hence the wider band.
    g = buildRoomGeometry(e.data.points, { floorY: 0, planeTolM: e.data.tolM, minSeen: e.data.minSeen });
  } catch {
    /* no walls this time */
  }
  (self as unknown as Worker).postMessage(g);
};
