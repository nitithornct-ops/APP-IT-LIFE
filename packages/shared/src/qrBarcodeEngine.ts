// Saved form schemas support QR only. Named encoders allow the bundler to omit
// the other barcode engines; never use bwip-js.toSVG's all-encoder registry.
import { drawingSVG, qrcode, type RenderOptions } from '@bwip-js/browser';

function qrOptions(options: RenderOptions): RenderOptions {
  if (options.bcid !== 'qrcode') throw new Error('Unsupported document barcode type');
  return { ...options, includetext: false };
}

export default {
  toSVG(options: RenderOptions): string {
    return qrcode(qrOptions(options), drawingSVG());
  },
  toCanvas(canvas: Parameters<typeof import('@bwip-js/browser').toCanvas>[0], options: RenderOptions) {
    return qrcode(canvas, qrOptions(options));
  },
};
