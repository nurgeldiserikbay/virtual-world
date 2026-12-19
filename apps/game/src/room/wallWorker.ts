/// <reference lib="webworker" />
/** Fits the room's walls to the tracker's points with the ar-map SDK, off the main thread. */
import { buildRoomGeometry, type MapPoint, type RoomGeometry } from '@ar-map/sdk-web';

self.onmessage = (e: MessageEvent<MapPoint[]>) => {
  let g: RoomGeometry | null = null;
  try {
    // The floor is y = 0 by the engine's definition; its points are rougher than ar-map's own, hence the wider band.
    g = buildRoomGeometry(e.data, { floorY: 0, planeTolM: 0.06 });
  } catch {
    /* no walls this time */
  }
  (self as unknown as Worker).postMessage(g);
};
