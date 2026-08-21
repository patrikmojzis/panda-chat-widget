export const ASSISTANT_AVATAR_INPUT_MAX_BYTES = 5 * 1024 * 1024;
export const ASSISTANT_AVATAR_OUTPUT_MAX_BYTES = 320 * 1024;
export const ASSISTANT_AVATAR_DIMENSION = 256;

const ACCEPTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export class AssistantAvatarError extends Error {
  constructor(readonly code: 'unsupported_type' | 'input_too_large' | 'decode_failed' | 'output_too_large') {
    super(code);
    this.name = 'AssistantAvatarError';
  }
}

export async function normalizeAssistantAvatar(file: File): Promise<{ pngBase64: string; previewUrl: string }> {
  if (!ACCEPTED_IMAGE_TYPES.has(file.type)) throw new AssistantAvatarError('unsupported_type');
  if (file.size > ASSISTANT_AVATAR_INPUT_MAX_BYTES) throw new AssistantAvatarError('input_too_large');

  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new AssistantAvatarError('decode_failed');
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = ASSISTANT_AVATAR_DIMENSION;
    canvas.height = ASSISTANT_AVATAR_DIMENSION;
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) throw new AssistantAvatarError('decode_failed');

    const cropSize = Math.min(image.width, image.height);
    const sourceX = (image.width - cropSize) / 2;
    const sourceY = (image.height - cropSize) / 2;
    context.drawImage(
      image,
      sourceX,
      sourceY,
      cropSize,
      cropSize,
      0,
      0,
      ASSISTANT_AVATAR_DIMENSION,
      ASSISTANT_AVATAR_DIMENSION,
    );

    const blob = await canvasToPng(canvas);
    if (blob.size > ASSISTANT_AVATAR_OUTPUT_MAX_BYTES) throw new AssistantAvatarError('output_too_large');
    const pngBase64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
    return { pngBase64, previewUrl: `data:image/png;base64,${pngBase64}` };
  } finally {
    image.close();
  }
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new AssistantAvatarError('decode_failed'));
    }, 'image/png');
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
