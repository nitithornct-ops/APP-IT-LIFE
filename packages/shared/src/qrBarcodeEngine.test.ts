import { expect, it } from 'vitest';
import engine from './qrBarcodeEngine';

it('renders a vector QR with the same encoder for Thai text and rejects unsupported symbologies', () => {
  const svg = engine.toSVG({ bcid: 'qrcode', text: 'ทดสอบเอกสาร LIFE', scale: 2 });
  expect(svg).toContain('<svg');
  expect(svg).toContain('<path');
  expect(svg).not.toContain('<image');
  expect(() => engine.toSVG({ bcid: 'code128', text: 'test' })).toThrow('Unsupported document barcode');
});
