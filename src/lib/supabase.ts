import { createClient } from '@supabase/supabase-js';
import { prepareImageForUpload, createVideoThumbnail } from '@/lib/mediaOptimization';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: true, autoRefreshToken: true },
});

export const ADMIN_EMAIL = 'visionavaxforex@gmail.com';
export const WHATSAPP_NUMBER = '+255746715235';
export const PAYMENT_NAME = 'LAURENT MATABAZI';

/**
 * uploadFile — simple, reliable upload for ALL file types and sizes.
 *
 * Uses Supabase SDK `.upload()` directly which handles auth token automatically.
 * For videos/large files with progress tracking, uses XHR.
 *
 * @param bucket     — e.g. 'media', 'avatars', 'courses'
 * @param path       — file path inside bucket (no leading slash)
 * @param file       — the File object
 * @param onProgress — optional (loaded, total) callback for XHR uploads
 * @returns public URL string
 */
export async function uploadFile(
  bucket: string,
  path: string,
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<string> {
  let uploadPath = path.replace(/[^\\w.\\-/]/g, '_');
  let upload = file;

  if (file.type.startsWith('image/')) {
    const optimized = await prepareImageForUpload(file, uploadPath);
    upload = optimized.file;
    uploadPath = optimized.path;
  }

  let publicUrl: string;
  if (onProgress || upload.type.startsWith('video/') || upload.size > 10 * 1024 * 1024) {
    publicUrl = await uploadWithXHR(bucket, uploadPath, upload, onProgress);
  } else {
    const { error } = await supabase.storage.from(bucket).upload(uploadPath, upload, {
      upsert: true,
      contentType: upload.type || 'application/octet-stream',
      cacheControl: '31536000',
    });
    if (error) throw new Error(`Upload failed: ${error.message}`);
    publicUrl = supabase.storage.from(bucket).getPublicUrl(uploadPath).data.publicUrl;
  }

  if (upload.type.startsWith('video/')) {
    await uploadVideoPoster(bucket, uploadPath, upload);
  }
  return publicUrl;
}

async function uploadVideoPoster(bucket: string, videoPath: string, videoFile: File): Promise<void> {
  try {
    const poster = await createVideoThumbnail(videoFile);
    if (!poster) return;
    const { error } = await supabase.storage.from(bucket).upload(`${videoPath}.poster.webp`, poster, {
      upsert: true,
      contentType: 'image/webp',
      cacheControl: '31536000',
    });
    if (error) console.warn('Video poster upload failed; video remains available.', error.message);
  } catch (error) {
    console.warn('Video poster generation skipped; video remains available.', error);
  }
}

/** XHR upload with real progress events for large files and videos. */
function uploadWithXHR(
  bucket: string,
  path: string,
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<string> {
  return new Promise(async (resolve, reject) => {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token || supabaseAnonKey;
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const uploadUrl = `${supabaseUrl}/storage/v1/object/${bucket}/${encodedPath}`;
    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener('progress', e => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
    });
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(file.size, file.size);
        resolve(supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl);
      } else {
        let msg = `Upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          msg += `: ${parsed.error || parsed.message || xhr.responseText.slice(0, 200)}`;
        } catch {
          msg += `: ${xhr.responseText.slice(0, 200)}`;
        }
        reject(new Error(msg));
      }
    });
    xhr.addEventListener('error', () => reject(new Error('Network error during upload')));
    xhr.addEventListener('abort', () => reject(new Error('Upload cancelled')));
    xhr.open('POST', uploadUrl);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('x-upsert', 'true');
    xhr.setRequestHeader('cache-control', 'max-age=31536000');
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.send(file);
  });
}

export async function uploadFileWithProgress(
  bucket: string,
  path: string,
  file: File,
  onProgress: (loaded: number, total: number) => void
): Promise<string> {
  return uploadFile(bucket, path, file, onProgress);
}

export function getPublicUrl(bucket: string, path: string): string {
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/**
 * Always resolve the current support number from site_settings at click time.
 * The supplied number is only a fallback for an unavailable/empty setting.
 * Open a blank tab synchronously so browser popup blockers do not block the
 * redirect while the latest number is being fetched.
 */
export async function openWhatsApp(fallbackNumber: string, message: string) {
  const popup = window.open('about:blank', '_blank');

  try {
    const { data, error } = await supabase
      .from('site_settings')
      .select('whatsapp_number')
      .eq('id', 'main')
      .maybeSingle();

    const configuredNumber = !error && data?.whatsapp_number
      ? String(data.whatsapp_number)
      : fallbackNumber || WHATSAPP_NUMBER;
    const clean = configuredNumber.replace(/\D/g, '');

    if (clean.length < 8 || clean.length > 15) {
      throw new Error('The configured WhatsApp number is invalid. Ask the admin to update it in Contact & Payment Info.');
    }

    const url = `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
    if (popup && !popup.closed) {
      popup.location.replace(url);
    } else {
      window.location.assign(url);
    }
  } catch (err) {
    if (popup && !popup.closed) popup.close();
    console.error('Unable to open the configured WhatsApp contact:', err);
    window.alert(err instanceof Error ? err.message : 'Unable to open WhatsApp. Please try again.');
  }
}

export function isVIPActive(profile: { is_vip: boolean; vip_expires_at?: string | null }): boolean {
  if (!profile.is_vip) return false;
  if (!profile.vip_expires_at) return true;
  return new Date(profile.vip_expires_at) > new Date();
}

export function generateReferralCode(userId: string): string {
  return `VAF${userId.slice(0, 6).toUpperCase()}`;
}
