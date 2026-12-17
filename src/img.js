// Small pictures for references. Kept on this device only (not synced), shrunk to keep storage light.
export async function shrinkImage(blob, max = 320) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

export async function fetchShrunk(url, fetchFn = fetch) {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error('image ' + res.status);
  return shrinkImage(await res.blob());
}
