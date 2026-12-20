/**
 * Opening the phone's camera with an end to the waiting. A browser can leave
 * the request unanswered for good (seen on a Redmi Note 13 Pro: neither the
 * tracker nor the plain camera ever got a picture, and the game sat in the
 * menu without a word). Every later request of the page waits behind that one,
 * so the only ways out are telling the player and loading the page again.
 */

/** A healthy camera answers in 1–3 s. */
const ANSWER_MS = 10_000;
/** From the answer to the first picture. */
export const PICTURE_MS = 6000;

/** The browser didn't answer: nothing on this page can open the camera any more. */
export class CameraStuckError extends Error {
  override name = 'CameraStuckError';
}

export function isCameraStuck(e: unknown): boolean {
  return e instanceof CameraStuckError || (e as { cause?: unknown })?.cause instanceof CameraStuckError;
}

export async function cameraPermission(): Promise<string> {
  try {
    return (await navigator.permissions?.query({ name: 'camera' as PermissionName }))?.state ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Rejects when the camera didn't answer in time. While the browser is asking the player for permission, the clock stands still. */
export function cameraDeadline(answered: () => boolean, ms = ANSWER_MS): { failed: Promise<never>; cancel: () => void } {
  let timer = 0;
  const failed = new Promise<never>((_, reject) => {
    let waited = 0;
    const step = 500;
    const tick = async (): Promise<void> => {
      if (answered()) return;
      const perm = await cameraPermission();
      if (perm !== 'prompt' && !document.hidden) waited += step;
      if (waited >= ms && !answered()) reject(new CameraStuckError(`camera did not answer (permission ${perm})`));
      else timer = window.setTimeout(() => void tick(), step);
    };
    timer = window.setTimeout(() => void tick(), step);
  });
  // Nobody may be waiting any more when it fails.
  failed.catch(() => undefined);
  return { failed, cancel: () => window.clearTimeout(timer) };
}

export async function openCamera(constraints: MediaStreamConstraints): Promise<MediaStream> {
  let done = false;
  let late = false;
  const asked = navigator.mediaDevices.getUserMedia(constraints).then((s) => {
    done = true;
    // Too late, nobody needs it: let go of the camera.
    if (late) s.getTracks().forEach((t) => t.stop());
    return s;
  });
  const deadline = cameraDeadline(() => done);
  try {
    return await Promise.race([asked, deadline.failed]);
  } catch (e) {
    late = true;
    throw e;
  } finally {
    done = true;
    deadline.cancel();
  }
}

/** Starts the picture; a stream that never gives one is an error, not a wait. */
export async function playPicture(video: HTMLVideoElement): Promise<void> {
  let timer = 0;
  try {
    await Promise.race([
      video.play(),
      new Promise<never>((_, reject) => (timer = window.setTimeout(() => reject(new Error('camera gives no picture')), PICTURE_MS))),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}
