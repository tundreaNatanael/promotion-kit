// SVG to PNG with resvg compiled to WebAssembly (sharp can't run on Workers).
// The brand font is bundled into the Worker; system fonts are never loaded.
// [SAMPLE] Inter stands in for the hospice's brand font until it arrives.

import { initWasm, Resvg } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';
import interRegular from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf';
import interBold from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf';
import interExtraBold from '@expo-google-fonts/inter/800ExtraBold/Inter_800ExtraBold.ttf';
import { BRAND } from '../brand';

let ready: Promise<void> | null = null;

function init(): Promise<void> {
  ready ??= initWasm(resvgWasm).catch((err: unknown) => {
    // initWasm throws if called twice in one isolate; treat that as ready.
    if (String(err).includes('Already initialized')) return;
    ready = null;
    throw err;
  });
  return ready;
}

const fontBuffers = () => [new Uint8Array(interRegular), new Uint8Array(interBold), new Uint8Array(interExtraBold)];

export async function svgToPng(svg: string): Promise<Uint8Array> {
  await init();
  const resvg = new Resvg(svg, {
    font: { fontBuffers: fontBuffers(), loadSystemFonts: false, defaultFontFamily: BRAND.fontFamily },
    fitTo: { mode: 'original' },
  });
  try {
    return resvg.render().asPng();
  } finally {
    resvg.free();
  }
}
