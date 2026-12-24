/** Getting at a camera. */
import { troubleOf, type DeviceChoice, type DeviceTrouble } from './mic.ts';

export const CAM_TROUBLE: Record<DeviceTrouble, { title: string; hint: string }> = {
  insecure: { title: 'The camera needs a secure page', hint: 'Browsers only allow it over HTTPS (or on localhost).' },
  blocked: { title: 'The camera is blocked', hint: 'Allow it for this site in your browser’s settings, then try again.' },
  busy: { title: 'The camera is busy', hint: 'Another app may be using it. Close that, or pick another camera.' },
  missing: { title: 'No camera found', hint: 'Plug one in, then try again.' },
  failed: { title: 'The camera didn’t start', hint: 'Try again, or pick another one.' },
};

/** As big as the largest tile needs. */
const SIZE = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 30 } };

/** Open a camera: this one, or without it the one that faces you (`other` if there should have been this one). */
export async function openCamera(deviceId: string | null): Promise<{ track: MediaStreamTrack; other?: boolean } | { trouble: DeviceTrouble }> {
  const devices = navigator.mediaDevices as MediaDevices | undefined;
  if (!devices?.getUserMedia) return { trouble: window.isSecureContext ? 'failed' : 'insecure' };
  try {
    const stream = await devices.getUserMedia({ video: { ...SIZE, ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }) } });
    const track = stream.getVideoTracks()[0];
    // Faces and movement: smooth rather than sharp.
    track.contentHint = 'motion';
    return { track };
  } catch (err) {
    const trouble = troubleOf(err);
    if (!deviceId || trouble !== 'missing') return { trouble };
    const r = await openCamera(null);
    return 'track' in r ? { ...r, other: true } : r;
  }
}

/** Browsers only name them (and phones only tell front from back) once one has been allowed. */
export async function listCameras(): Promise<DeviceChoice[]> {
  try {
    const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId);
    return all.map((d, i) => ({ value: d.deviceId, label: d.label || `Camera ${i + 1}` }));
  } catch {
    return [];
  }
}

/** Whether a camera looks away from you. Only one that faces you is shown as in a mirror. */
export const facesAway = (track: MediaStreamTrack) => track.getSettings().facingMode === 'environment';
