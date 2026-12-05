import jsQR from 'jsqr';

export async function readClipboardImage(clipboard, nativeImage) {
  const items = await clipboard.read();
  for (const item of items) {
    const format = ['image/png', 'image/jpeg'].find(type => item.types.includes(type));
    if (!format) continue;
    const blob = await item.getType(format);
    const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
    if (!image.isEmpty()) return image;
  }
  throw Error('Copy a screenshot of the desk QR first using Win + Shift + S.');
}

export async function readPairingQr(clipboard, nativeImage) {
  const image = await readClipboardImage(clipboard, nativeImage);
  const { width, height } = image.getSize();
  const scaled = Math.max(width, height) > 1800 ? image.resize(width >= height ? { width: 1800 } : { height: 1800 }) : image;
  const size = scaled.getSize();
  const bitmap = scaled.toBitmap({ scaleFactor: 1 });
  const pixels = new Uint8ClampedArray(bitmap.length);
  for (let i = 0; i < bitmap.length; i += 4) {
    pixels[i] = bitmap[i + 2]; pixels[i + 1] = bitmap[i + 1];
    pixels[i + 2] = bitmap[i]; pixels[i + 3] = bitmap[i + 3];
  }
  const qr = jsQR(pixels, size.width, size.height);
  if (!qr) throw Error('No QR found. Use Win + Shift + S and capture just the pairing QR, including its white border.');
  try { return JSON.parse(qr.data); } catch { throw Error('That QR is not a LifeLIGHT pairing code'); }
}
