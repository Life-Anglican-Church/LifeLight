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
