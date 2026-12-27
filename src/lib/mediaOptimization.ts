/**
 * Browser-side media preparation helpers for Supabase Storage.
 * Image conversion is limited to static raster images; animated GIFs and
 * SVGs are left untouched to preserve animation and vector quality.
 */
export async function prepareImageForUpload(file: File, path: string): Promise<{ file: File; path: string }> {
  const type = file.type.toLowerCase();
  const canConvert = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif', 'image/bmp'].includes(type);
  if (!canConvert || typeof document === 'undefined') return { file, path };

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 800 / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) { bitmap.close(); return { file, path }; }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.75));
    if (!blob || blob.type !== 'image/webp') return { file, path };

    const optimizedName = file.name.replace(/\.[^.]+$/, '') + '.webp';
    const optimizedFile = new File([blob], optimizedName, {
      type: 'image/webp',
      lastModified: file.lastModified,
    });
    const optimizedPath = path.replace(/\.[^/.]+$/, '') + '.webp';
    return { file: optimizedFile, path: optimizedPath };
  } catch (error) {
    console.warn('Image optimization skipped; uploading original file.', error);
    return { file, path };
  }
}

/** Capture the first decoded video frame as a small WebP poster. */
export async function createVideoThumbnail(file: File): Promise<File | null> {
  if (!file.type.startsWith('video/') || typeof document === 'undefined') return null;
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Video thumbnail timeout')), 12000);
      video.addEventListener('loadeddata', () => { window.clearTimeout(timeout); resolve(); }, { once: true });
      video.addEventListener('error', () => { window.clearTimeout(timeout); reject(new Error('Unable to decode video frame')); }, { once: true });
      video.load();
    });

    if (!video.videoWidth || !video.videoHeight) return null;
    const scale = Math.min(1, 480 / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.72));
    if (!blob || blob.type !== 'image/webp') return null;
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'video';
    return new File([blob], baseName + '.poster.webp', { type: 'image/webp' });
  } catch (error) {
    console.warn('Video thumbnail could not be generated.', error);
    return null;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

/** Poster objects use a deterministic sibling path, so no DB column is required. */
export function getVideoPosterUrl(videoUrl?: string | null): string | undefined {
  if (!videoUrl) return undefined;
  try {
    const url = new URL(videoUrl);
    if (!url.pathname.includes('/storage/v1/object/public/')) return undefined;
    url.pathname += '.poster.webp';
    return url.toString();
  } catch {
    return undefined;
  }
}
