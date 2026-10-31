/** Check signatures/dimensions before browser decode. SVG and mismatched files are rejected. */
export function inspectImage(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0,
    height = 0,
    mime = '',
    frames = 1;
  if (
    bytes.length >= 24 &&
    bytes[0] === 137 &&
    String.fromCharCode(...bytes.slice(1, 8)) === 'PNG\r\n\x1a\n'
  ) {
    width = v.getUint32(16);
    height = v.getUint32(20);
    mime = 'image/png';
  } else if (
    bytes.length >= 10 &&
    ['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.slice(0, 6)))
  ) {
    width = v.getUint16(6, true);
    height = v.getUint16(8, true);
    mime = 'image/gif';
    frames = 0;
    let i = 13 + (bytes[10] & 128 ? 3 * 2 ** ((bytes[10] & 7) + 1) : 0);
    const blocks = () => {
      while (i < bytes.length) {
        const size = bytes[i++];
        if (!size) return;
        i += size;
      }
      throw Error('Invalid GIF.');
    };
    while (i < bytes.length) {
      const type = bytes[i++];
      if (type === 0x3b) break;
      if (type === 0x21) {
        i++;
        blocks();
      } else if (type === 0x2c) {
        if (i + 9 > bytes.length) throw Error('Invalid GIF.');
        const fw = v.getUint16(i + 4, true),
          fh = v.getUint16(i + 6, true);
        if (!fw || !fh || fw > 4096 || fh > 4096 || fw * fh > 16_000_000)
          throw Error('GIF frame is too large.');
        const flags = bytes[i + 8];
        i += 9;
        if (flags & 128) i += 3 * 2 ** ((flags & 7) + 1);
        i++;
        blocks();
        frames++;
        if (frames > 400 || Math.max(width * height, fw * fh) * frames > 160_000_000)
          throw Error('GIF has too many decoded pixels.');
      } else throw Error('Invalid GIF.');
    }
    if (!frames) throw Error('GIF has no image frames.');
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    mime = 'image/jpeg';
    let i = 2;
    while (i + 4 < bytes.length) {
      if (bytes[i++] !== 255) continue;
      let marker = bytes[i++];
      while (marker === 255) marker = bytes[i++];
      if (marker === 0xd9 || marker === 0xda) break;
      const length = v.getUint16(i);
      if (length < 2 || i + length > bytes.length) break;
      if (
        [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(
          marker,
        )
      ) {
        if (length < 8) throw Error('Invalid JPEG.');
        height = v.getUint16(i + 3);
        width = v.getUint16(i + 5);
        break;
      }
      i += length;
    }
  }
  if (!mime || !width || !height) throw Error('Choose a valid PNG, JPEG or GIF image.');
  if (
    width > 4096 ||
    height > 4096 ||
    width * height > 16_000_000 ||
    width * height * frames > 160_000_000
  )
    throw Error('Image is too large. Maximum 4096 pixels and 160 million decoded GIF pixels.');
  return { width, height, mime, animated: mime === 'image/gif' && frames > 1 };
}
export async function prepareBackground(file: File) {
  if (file.size > 20 * 1024 * 1024) throw Error('Use a background under 20 MB.');
  const buffer = await file.arrayBuffer(),
    info = inspectImage(new Uint8Array(buffer));
  const blob = new Blob([buffer], { type: info.mime }),
    url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Image decoding is unavailable.');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const poster = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (x) => (x ? resolve(x) : reject(Error('Cannot prepare image preview.'))),
        'image/png',
      ),
    );
    return { ...info, blob, poster };
  } finally {
    URL.revokeObjectURL(url);
  }
}
