/** Seitenverhältnis für die Ablehnung: bekannte Formate beim Namen, sonst „1,50:1“. */
export function ratioText(width, height) {
  const ratio = width / height;
  const known = [[4 / 3, '4:3'], [3 / 2, '3:2'], [16 / 9, '16:9'], [1, '1:1'], [3 / 4, '3:4'], [9 / 16, '9:16']]
    .find(([value]) => Math.abs(value - ratio) < .03);
  return known ? known[1] : ratio.toFixed(2).replace('.', ',') + ':1';
}
export function validatePanoramaDimensions(width, height) {
  if (Math.abs(width / height - 2) > .05)
    throw Error(`Seitenverhältnis ${ratioText(width, height)} – vermutlich kein 360°-Panorama (erwartet etwa 2:1).`);
  if (width < 1024 || height < 512)
    throw Error(`Auflösung ${width} × ${height} px ist zu gering (mindestens 1024 × 512 px).`);
}
/** Prüft Art und Größe, bevor das Bild dekodiert wird. */
export function validatePanoramaFile(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type)) {
    const ending = file.name?.includes('.') ? file.name.split('.').pop().toUpperCase() : '';
    throw Error(`Dateiformat ${ending ? ending + ' ' : ''}wird nicht unterstützt. Bitte JPEG, PNG oder WebP verwenden.`);
  }
  if (file.size > 64 * 1024 * 1024) throw Error('Datei ist größer als 64 MB.');
}
const jpeg = (canvas, quality) => new Promise((resolve, reject) =>
  canvas.toBlob((blob) => blob ? resolve(blob) : reject(Error('Bild konnte nicht erzeugt werden.')), 'image/jpeg', quality));
/** Kleines Vorschaubild (480 × 240) für Standortliste und Übersichtskarte. source: Blob oder Bildadresse. */
export async function panoramaThumb(source) {
  const blob = source instanceof Blob ? source : await (await fetch(source)).blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 240;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, 480, 240);
    return await jpeg(canvas, .75);
  } finally { bitmap.close(); }
}
export async function readPanorama(file) {
  validatePanoramaFile(file);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error('Datei ist beschädigt oder nicht lesbar.');
  });
  try {
    validatePanoramaDimensions(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(4096, bitmap.width);
    canvas.height = Math.round(canvas.width / 2);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await jpeg(canvas, .86);
  } finally { bitmap.close(); }
}
