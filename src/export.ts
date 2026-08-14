import {
  AlphaType,
  ColorType,
  Skia,
  type SkImage,
} from "@shopify/react-native-skia";

/** Decode a base64 data URL (or bare base64) into an SkImage. */
export function imageFromDataURL(dataUrl: string): SkImage | null {
  const commaIndex = dataUrl.indexOf(",");
  const base64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl;
  const data = Skia.Data.fromBase64(base64);
  return data ? Skia.Image.MakeImageFromEncoded(data) : null;
}

// Port of the WebView version's isWhite(): transparent or near-white pixels
// count as blank, so trimming behaves the same on white backgrounds.
function isBlank(pixels: Uint8Array | Float32Array, offset: number): boolean {
  const r = pixels[offset];
  const g = pixels[offset + 1];
  const b = pixels[offset + 2];
  const a = pixels[offset + 3];
  return !a || (r > 200 && g > 200 && b > 200);
}

/**
 * Crop surrounding blank space from a snapshot — replacement for the WebView
 * version's cropWhitespace(). Returns the input image when nothing (or
 * everything) is blank.
 */
export function trimImage(image: SkImage): SkImage {
  const width = image.width();
  const height = image.height();
  const pixels = image.readPixels(0, 0, {
    width,
    height,
    colorType: ColorType.RGBA_8888,
    alphaType: AlphaType.Unpremul,
  });
  if (!pixels) {
    return image;
  }

  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!isBlank(pixels, (y * width + x) * 4)) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0) {
    return image; // fully blank — nothing to trim
  }

  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  if (cropWidth === width && cropHeight === height) {
    return image;
  }
  const surface = Skia.Surface.Make(cropWidth, cropHeight);
  if (!surface) {
    return image;
  }
  surface.getCanvas().drawImage(image, -left, -top);
  return surface.makeImageSnapshot();
}
