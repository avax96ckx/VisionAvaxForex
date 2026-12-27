// Lightweight, site-wide media defaults. Does not rewrite URLs or alter uploads.
export function installMediaOptimizations() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const observedVideos = new WeakSet<HTMLVideoElement>();
  const imageObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            const img = entry.target as HTMLImageElement;
            img.classList.add('vaf-image-visible');
            imageObserver?.unobserve(img);
          }
        });
      }, { rootMargin: '240px 0px' })
    : null;

  const videoObserver = 'IntersectionObserver' in window
    ? new IntersectionObserver(entries => {
        entries.forEach(entry => {
          const video = entry.target as HTMLVideoElement;
          if (entry.isIntersecting) {
            if (video.paused && !video.autoplay) video.preload = 'metadata';
          } else {
            if (!video.paused) video.pause();
            video.preload = 'none';
          }
        });
      }, { threshold: 0.25, rootMargin: '120px 0px' })
    : null;

  const prepareImage = (img: HTMLImageElement) => {
    if (!img.hasAttribute('decoding')) img.decoding = 'async';
    const rect = img.getBoundingClientRect();
    const isInitiallyVisible = rect.top < window.innerHeight * 1.15 && rect.bottom > 0;
    if (!img.hasAttribute('loading')) img.loading = isInitiallyVisible ? 'eager' : 'lazy';
    if (isInitiallyVisible && !img.hasAttribute('fetchpriority')) {
      const priorityImages = document.querySelectorAll('img[fetchpriority="high"]');
      if (priorityImages.length < 2) img.setAttribute('fetchpriority', 'high');
    }
    if (!img.complete) {
      img.classList.add('vaf-image-loading');
      img.addEventListener('load', () => img.classList.remove('vaf-image-loading'), { once: true });
      img.addEventListener('error', () => img.classList.remove('vaf-image-loading'), { once: true });
    }
    imageObserver?.observe(img);
  };

  const prepareVideo = (video: HTMLVideoElement) => {
    if (!video.hasAttribute('preload')) video.preload = video.autoplay ? 'auto' : 'metadata';
    if (!video.hasAttribute('poster')) video.poster = '/placeholder.svg';
    video.setAttribute('playsinline', '');
    if (!observedVideos.has(video)) {
      observedVideos.add(video);
      videoObserver?.observe(video);
      video.addEventListener('play', () => {
        document.querySelectorAll('video').forEach(other => {
          if (other !== video && !other.paused) other.pause();
        });
      });
    }
  };

  const scan = (root: ParentNode) => {
    root.querySelectorAll('img').forEach(prepareImage);
    root.querySelectorAll('video').forEach(prepareVideo);
    if (root instanceof HTMLImageElement) prepareImage(root);
    if (root instanceof HTMLVideoElement) prepareVideo(root);
  };

  scan(document);
  const mutationObserver = new MutationObserver(records => {
    records.forEach(record => record.addedNodes.forEach(node => {
      if (node instanceof Element) scan(node);
    }));
  });
  mutationObserver.observe(document.documentElement, { childList: true, subtree: true });
}
