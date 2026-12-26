// Product photo handling: any-size upload -> max-220px JPEG thumbnail data URL.
// Original photo is never stored; only the small compressed thumbnail is sent
// to the API, keeping workbook loads fast.

export const THUMBNAIL_MAX_PX = 220;
const JPEG_QUALITY = 0.72;

export interface ProcessedPhoto {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read that image file.'));
    img.src = src;
  });
}

/** Resizes any image file to a max-220px JPEG thumbnail data URL (larger cap for heroes). */
export async function fileToThumbnail(file: File, maxPx: number = THUMBNAIL_MAX_PX): Promise<ProcessedPhoto> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPG, PNG or WebP).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is not available in this browser.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    return {
      dataUrl,
      originalBytes: file.size,
      compressedBytes: Math.round((dataUrl.length * 3) / 4),
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
