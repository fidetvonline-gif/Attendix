import { useRef, useState } from 'react';
import { Camera, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { btnSecondary } from './common';

/**
 * Profile picture / logo upload — free storage, no paid service.
 * The image is resized in the browser to at most 256×256 and compressed
 * under ~60 KB, then sent as a data URL to be stored in D1. The server
 * re-validates type, magic bytes and size.
 */

export const MAX_IMAGE_BYTES = 60 * 1024;
export const MAX_IMAGE_DIMENSION = 256;

export function initialsOf(name?: string | null): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** Picture with initials fallback, used wherever a name/avatar shows. */
export function Avatar({ name, src, size = 40, className = '' }: {
  name?: string | null; src?: string | null; size?: number; className?: string;
}) {
  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) };
  if (src) {
    return <img src={src} alt={name ? `${name} profile picture` : 'Profile picture'}
      style={style} className={`shrink-0 rounded-full border border-line object-cover ${className}`} />;
  }
  return (
    <span aria-hidden="true" style={style}
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-line bg-brand-soft font-black text-brand ${className}`}>
      {initialsOf(name)}
    </span>
  );
}

/** Organisation logo with initials fallback (keeps its own aspect ratio). */
export function OrgLogo({ name, src, size = 40, className = '' }: {
  name?: string | null; src?: string | null; size?: number; className?: string;
}) {
  if (src) {
    return <img src={src} alt={name ? `${name} logo` : 'Organisation logo'}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded-md border border-line bg-surface object-contain ${className}`} />;
  }
  return (
    <span aria-hidden="true" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-md border border-line bg-brand-soft font-black text-brand ${className}`}>
      {initialsOf(name)}
    </span>
  );
}

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('That picture could not be read. Choose another image.'));
      img.src = url;
    });
    return img;
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Resize/compress a chosen file to a data URL within the free-storage
 * limits. shape 'square' centre-crops (profile pictures); 'contain'
 * fits the whole image inside 256×256 (organisation logos).
 */
export async function compressImageFile(file: File, shape: 'square' | 'contain' = 'square'): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Choose an image file (JPEG, PNG or WebP) for the picture.');
  }
  const source = await loadBitmap(file);
  const sw = 'width' in source ? source.width : 0;
  const sh = 'height' in source ? source.height : 0;
  if (!sw || !sh) throw new Error('That picture could not be read. Choose another image.');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Picture resizing is not available in this browser.');
  if (shape === 'square') {
    const side = Math.min(sw, sh);
    const out = Math.min(MAX_IMAGE_DIMENSION, side);
    canvas.width = out; canvas.height = out;
    ctx.drawImage(source as CanvasImageSource, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, out, out);
  } else {
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(sw, sh));
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    ctx.drawImage(source as CanvasImageSource, 0, 0, canvas.width, canvas.height);
  }
  if ('close' in source) (source as ImageBitmap).close();
  // JPEG for photos; WebP keeps logo transparency where supported.
  const types = shape === 'contain' ? ['image/webp', 'image/png', 'image/jpeg'] : ['image/jpeg', 'image/webp'];
  for (const type of types) {
    for (const quality of [0.85, 0.75, 0.65, 0.55, 0.45]) {
      const dataUrl = canvas.toDataURL(type, quality);
      if (!dataUrl.startsWith(`data:${type}`)) break; // encoder unsupported
      const bytes = Math.floor((dataUrl.length - dataUrl.indexOf(',') - 1) * 3 / 4);
      if (bytes <= MAX_IMAGE_BYTES) return dataUrl;
    }
  }
  throw new Error('That picture is still too large after resizing. Choose a simpler or smaller image.');
}

export function ProfilePictureUpload({ name, src, label = 'Profile picture', shape = 'square', onSave }: {
  name?: string | null;
  src?: string | null;
  label?: string;
  shape?: 'square' | 'contain';
  /** Persist the data URL, or null to remove. Throw to show an error. */
  onSave: (image: string | null) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const image = await compressImageFile(file, shape);
      await onSave(image);
      toast.success(`${label} updated`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Picture upload failed');
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    try { await onSave(null); toast.success(`${label} removed`); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Could not remove picture'); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-2">
      <p className="text-xs font-bold uppercase tracking-wide text-ink-secondary">{label}</p>
      <div
        className={`flex flex-wrap items-center gap-3 rounded-md border px-3 py-3 ${dragging ? 'border-brand bg-brand-soft' : 'border-line bg-canvas'}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void handleFile(e.dataTransfer.files?.[0]); }}>
        {shape === 'contain'
          ? <OrgLogo name={name} src={src} size={56} />
          : <Avatar name={name} src={src} size={56} />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} disabled={busy}
              onClick={() => inputRef.current?.click()}>
              {src ? <Camera className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
              {busy ? 'Uploading…' : src ? 'Change picture' : 'Upload picture'}
            </button>
            {src && (
              <button type="button" className={btnSecondary} disabled={busy} onClick={() => void remove()}>
                <Trash2 className="h-4 w-4" /> Remove
              </button>
            )}
          </div>
          <p className="mt-1.5 text-xs text-ink-secondary">
            JPEG, PNG or WebP. Resized to 256×256 and stored free in Attendix — or drag &amp; drop here.
            On a phone you can take a photo.
          </p>
        </div>
        <input ref={inputRef} type="file" accept="image/*" className="hidden"
          aria-label={`Upload ${label.toLowerCase()}`}
          onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
    </div>
  );
}
