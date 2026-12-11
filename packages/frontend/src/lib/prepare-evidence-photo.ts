export async function prepareEvidencePhoto(file: File, label = 'evidence photo') {
  if (!file.size || file.size > 15 * 1024 * 1024) throw new Error('Choose a ' + label + ' up to 15 MB.');
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Choose a readable ' + label + '.');
  });
  try {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('This browser could not prepare the ' + label + '.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    if (!data || data.length > 900000) data = canvas.toDataURL('image/jpeg', 0.6).split(',')[1];
    if (!data || data.length > 900000) throw new Error('Choose a smaller ' + label + '.');
    return data;
  } finally {
    bitmap.close();
  }
}
