import { useEffect, useRef, useState } from 'react';
import { useCallFact } from '../../call/store.ts';
import { addTile, usePicture } from '../../call/tiles.ts';
import './call.css';

/**
 * Someone's camera, filling the box it's in. It takes no space and shows nothing until there's a picture, so whatever is
 * under it (an avatar) stands in. The others' cameras are received only while this is on the page and in view.
 */
export function CameraPicture({ id, own = false }: { id: string; own?: boolean }) {
  const track = usePicture(id);
  const away = useCallFact((s) => s.camAway);
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState<MediaStreamTrack | null>(null);

  useEffect(() => (own ? undefined : addTile(ref.current!.parentElement!, id)), [id, own]);

  useEffect(() => {
    const el = ref.current!;
    // iPhones only start a video by themselves if it's muted from the beginning. (There's no sound in it anyway.)
    el.muted = el.defaultMuted = true;
    el.srcObject = track && new MediaStream([track]);
    if (!track) return;
    const play = () => void el.play().catch(() => {});
    const again = () => el.paused && play();
    play();
    // Held back (to save power, say) or paused in the background: the next touch or return starts it.
    window.addEventListener('pointerup', again, true);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('pointerup', again, true);
      document.removeEventListener('visibilitychange', again);
      el.srcObject = null;
    };
  }, [track]);

  const shown = !!track && playing === track;
  return <video ref={ref} className={`call-video ${shown ? 'on' : ''} ${own && !away ? 'mirrored' : ''}`} playsInline disablePictureInPicture onPlaying={() => setPlaying(track)} aria-hidden />;
}
