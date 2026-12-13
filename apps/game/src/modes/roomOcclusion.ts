/**
 * Real walls and furniture hide the decorations behind them in the AR Map
 * mode. The occluder mesh itself comes from the platform
 * (`roomOccluderMesh` in @ar-map/sdk-web, left-handed for this game); the
 * game only draws it (roomOccluder.ts) and decides when it is on.
 */

/** On unless the address says ?armapOcclusion=0 (for comparing on a phone). */
export function roomOcclusionWanted(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('armapOcclusion') !== '0';
}
