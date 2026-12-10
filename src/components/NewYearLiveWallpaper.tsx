import { useEffect, useRef } from 'react';

const BACKGROUND_VIDEO_SRC = '/assets/aistudio/gemini_generated_video_773f20ff_eeacba28.mp4';

export function NewYearLiveWallpaper() {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    // Enforce muted + inline attributes directly on DOM element for strict iOS/Android autoplay
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');

    const ensurePlaying = () => {
      if (video.paused) {
        const playPromise = video.play();
        if (playPromise !== undefined) {
          playPromise.catch(() => {
            // Autoplay will resume on first user interaction if restricted
          });
        }
      }
    };

    ensurePlaying();

    const handleCanPlay = () => ensurePlaying();
    const handleEnded = () => {
      video.currentTime = 0;
      ensurePlaying();
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        ensurePlaying();
      }
    };

    video.addEventListener('loadedmetadata', handleCanPlay);
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('ended', handleEnded);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pointerdown', ensurePlaying, { passive: true });
    window.addEventListener('touchstart', ensurePlaying, { passive: true });
    window.addEventListener('scroll', ensurePlaying, { once: true, passive: true });

    return () => {
      video.removeEventListener('loadedmetadata', handleCanPlay);
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('ended', handleEnded);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pointerdown', ensurePlaying);
      window.removeEventListener('touchstart', ensurePlaying);
      window.removeEventListener('scroll', ensurePlaying);
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-0 w-full h-[100lvh] min-h-dvh pointer-events-none overflow-hidden bg-[#070A1A]"
      aria-hidden="true"
    >
      {/* Layer 0: Deep midnight backdrop visible only before the first video frame paints */}
      <div className="absolute inset-0 z-0 bg-[radial-gradient(ellipse_at_top,#1B2354_0%,#0E1330_45%,#070A1A_100%)]" />

      {/* Layer 1: Full-Screen Continuous Looping MP4 Video Background */}
      <video
        ref={videoRef}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        className="absolute inset-0 z-10 w-full h-full object-cover object-center"
      >
        <source src={BACKGROUND_VIDEO_SRC} type="video/mp4" />
      </video>

      {/* Layer 2: Measured Contrast Scrim so fireworks shine brightly while foreground text stays razor-sharp */}
      <div className="absolute inset-0 z-20 bg-gradient-to-b from-[#040714]/65 via-[#05081A]/52 to-[#040714]/75" />
    </div>
  );
}
