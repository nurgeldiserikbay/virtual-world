/**
 * @ar-map/sdk-web runtime bundle: the SDK wrapper (src/) plus the embeddable
 * VO runtime for phones without WebXR / ARCore and the printable marker.
 * Game-agnostic. Built by `npm run build:bundle` into dist/ (ESM, a worker
 * chunk and the C++ core as WebAssembly). Games pin a tested commit of this
 * bundle; they do not copy the sources.
 */
export * from '../src/index.ts';
export { startVoTracking, type VoFrame, type VoTracking, type VoTrackingInfo, type VoTrackingOptions, } from '../../../prototypes/visual-tracking/src/runtime.ts';
export { buildRoomGeometry, floorSpot, FREE, OBSTACLE, OUTSIDE, type FloorGrid, type MapPoint, type Obstacle, type RoomGeometry, type RoomGeometryOptions, type Wall, } from '../../../prototypes/visual-tracking/src/room-geometry.ts';
export { buildNavGrid, canStand, findPath, lineWalkable, type NavGrid, type NavOptions, type NavPath } from '../../../prototypes/visual-tracking/src/room-nav.ts';
export { roomChanges, type RoomChange, type RoomChanges } from '../../../prototypes/visual-tracking/src/room-changes.ts';
export { roomOccluderMesh, type OccluderMesh, type OccluderOptions } from '../../../prototypes/visual-tracking/src/room-occluder.ts';
export { HandOcclusion, maskBlobs, blobDepths, pickOccluders, paintMask, foregroundClasses, categoryToMask, occluderCard, type MaskBlob, type HandOcclusionOptions, type HandOcclusionFrame, type OccluderCard } from '../../../prototypes/visual-tracking/src/hand-occluder.ts';
export { arrangeRoom, arrangePrompt, parseArrangeHints, ARRANGE_HINTS_SCHEMA, type ArrangeItem, type ArrangeHint, type ArrangeKind, type ArrangeOptions, type ArrangePlacement, type ArrangeResult, type ArrangeSkipReason, } from '../../../prototypes/visual-tracking/src/room-arrange.ts';
export { roomColliders, insideBox, type BoxCollider, type ColliderOptions } from '../../../prototypes/visual-tracking/src/room-colliders.ts';
export { scanCoverage, scanHint, DEFAULT_SCAN_COVERAGE, type ScanCoverage, type ScanCoverageOptions, type ScanHint, type ScanHintKind, type SectorCoverage, } from '../../../prototypes/visual-tracking/src/scan-coverage.ts';
export { camFromMapVia, makePlacePrint, placePrintBytes, PrintRelocalizer, type MapInWorld, type PlacePrint, type PrintFix, type PrintOptions, type PrintRelocOptions, } from '../../../prototypes/visual-tracking/src/place-print.ts';
export { MOVER_LABELS, moverClasses, moverMask, dilateMask, onMover, stripMovers, type MoverMask } from '../../../prototypes/visual-tracking/src/movers.ts';
export { DEVICE_PROFILES, profileById, type DeviceProfile } from '../../../prototypes/visual-tracking/src/adaptive.ts';
export type { FrameLoopStats } from '../../../prototypes/visual-tracking/src/frame-loop.ts';
export { markerSvg } from '../../../prototypes/marker-core/src/detector.ts';
export { LightEstimator, type LightEstimate, type LightEstimateOptions } from '../../../prototypes/visual-tracking/src/light-estimate.ts';
export { shBasis, shFromSamples, shEvaluate, shIrradiance, shToLeftHanded, type ShRgb } from '../../../prototypes/visual-tracking/src/light-sh.ts';
export { shadowSettings, floorShadow, boxCorners, type ShadowSettings, type ShadowOptions } from '../../../prototypes/visual-tracking/src/light-shadow.ts';
export { alignMapToEnu, enuFromMap, mapFromEnu, northInMap, pointSigmaM, type CompassSample, type GeoAlignment, type GeoAlignOptions, type GeoAlignResult, type GeoFix, } from '../../../prototypes/visual-tracking/src/geo-align.ts';
/** Version of this bundle's public surface (bumped on breaking changes). */
export declare const AR_MAP_WEB_BUNDLE = "0.1.0";
