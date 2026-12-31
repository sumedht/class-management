/** Question pictures are shrunk in the browser, so 30 PCs can load a whole paper quickly. */
const MAX_WIDTH = 1400;
const MAX_HEIGHT = 2000;
const MAX_BYTES = 500_000;

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((ok, fail) =>
    c.toBlob((b) => (b ? ok(b) : fail(new Error('Could not read this picture.'))), type, quality),
  );

/** The picture in base64, ready to upload. */
export async function prepareImage(file: Blob): Promise<string> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('This file is not a picture. Use PNG or JPG.');
  }
  const scale = Math.min(1, MAX_WIDTH / bmp.width, MAX_HEIGHT / bmp.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const g = c.getContext('2d')!;
  // Black text on a see-through background would vanish in JPG.
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  let blob = await toBlob(c, 'image/webp', 0.9); // Safari gives PNG instead
  for (const q of [0.85, 0.7, 0.5]) {
    if (blob.size <= MAX_BYTES) break;
    blob = await toBlob(c, 'image/jpeg', q);
  }
  const url = await new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => fail(new Error('Could not read this picture.'));
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}
