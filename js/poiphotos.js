"use strict";
// POI photos: pick them from the camera roll at sync, shrink them, group them by the day they were taken.
(function (root) {
  const MAX_SIDE = 1600, QUALITIES = [0.6, 0.5, 0.4], TARGET = 0.3;   // aim for about 70% smaller; never lower than 0.4 so the details stay readable

  /** The "date taken" inside a JPEG (EXIF DateTimeOriginal) as { y, m, d } or null. */
  function exifDate(buf) {
    try {
      const v = new DataView(buf);
      if (v.getUint16(0) !== 0xffd8) return null;
      let p = 2;
      while (p + 4 < v.byteLength) {
        const marker = v.getUint16(p), len = v.getUint16(p + 2);
        if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966) {   // "Exif"
          const t = p + 10, little = v.getUint16(t) === 0x4949;
          const u16 = (o) => v.getUint16(t + o, little), u32 = (o) => v.getUint32(t + o, little);
          const readStr = (off, n) => { let s = ""; for (let i = 0; i < n - 1; i++) s += String.fromCharCode(v.getUint8(t + off + i)); return s; };
          const findTag = (ifd, tag) => {
            const n = u16(ifd);
            for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return { type: u16(e + 2), count: u32(e + 4), val: e + 8 }; }
            return null;
          };
          const ifd0 = u32(4), exifPtr = findTag(ifd0, 0x8769);
          if (!exifPtr) return null;
          const ifdExif = u32(exifPtr.val), tag = findTag(ifdExif, 0x9003) || findTag(ifdExif, 0x9004);
          if (!tag || tag.count < 19) return null;
          const m = /^(\d{4}):(\d{2}):(\d{2})/.exec(readStr(u32(tag.val), tag.count));
          return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
        }
        if (marker === 0xffda) break;
        p += 2 + len;
      }
    } catch (e) { /* no date in this one */ }
    return null;
  }
  const pad = (n) => String(n).padStart(2, "0");
  const dayKey = (d) => `${d.y}-${pad(d.m)}-${pad(d.d)}`;
  /** The day a picked file was taken: the photo's own date, else the file's date. */
  async function takenDay(file) {
    const head = await file.slice(0, 131072).arrayBuffer();
    const e = exifDate(head);
    if (e) return dayKey(e);
    const t = new Date(file.lastModified || Date.now());
    return dayKey({ y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() });
  }

  /** Smaller copy of a photo (longest side 1600 px, JPEG). Falls back to the original if the phone can't decode it. */
  async function shrink(file) {
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      let best = null;
      for (const q of QUALITIES) {
        best = await new Promise((res) => c.toBlob(res, "image/jpeg", q));
        if (best && best.size <= file.size * TARGET) break;
      }
      return best && best.size < file.size ? best : file;
    } catch (e) { return file; }
  }

  (root.TN = root.TN || {}).poiPhotos = { exifDate, dayKey, takenDay, shrink };
})(typeof self !== "undefined" ? self : globalThis);
