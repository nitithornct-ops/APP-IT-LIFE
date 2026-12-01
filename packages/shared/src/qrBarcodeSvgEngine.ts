import { drawingSVG, qrcode, type RenderOptions } from '@bwip-js/generic';

// Workers generate vector QR in PDFs and never need browser canvas or PNG APIs.
export default {
  toSVG(options: RenderOptions): string {
    if (options.bcid !== 'qrcode') throw new Error('Unsupported document barcode type');
    return qrcode({ ...options, includetext: false }, drawingSVG());
  },
};
