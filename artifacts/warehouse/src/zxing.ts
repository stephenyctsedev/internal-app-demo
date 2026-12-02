// ZXing (barcode decoding for browsers without BarcodeDetector, e.g. iPhone)
// is ~430 KB — more than the rest of the app. In the web build it is NOT in
// the page: it's a separate file (public/vendor/zxing-<hash>.js, built by
// build-web.mjs, cached by the browser) fetched the first time the scanner
// needs it, so opening the app no longer waits for it. The claude.ai
// artifact build is one self-contained file, so there it stays bundled.
type ZXingBrowser = typeof import("@zxing/browser");

let loading: Promise<ZXingBrowser> | null = null;

export function loadZxing(): Promise<ZXingBrowser> {
  if (!__WEB__) return import("@zxing/browser");
  loading ??= new Promise<ZXingBrowser>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = __ZXING_URL__;
    s.async = true;
    s.onload = () => {
      const z = (window as unknown as { ZXingBrowser?: ZXingBrowser }).ZXingBrowser;
      if (z) resolve(z);
      else reject(new Error("ZXing failed to load"));
    };
    s.onerror = () => reject(new Error("ZXing failed to load"));
    document.head.append(s);
  }).catch((e: unknown) => {
    loading = null; // let the next try fetch it again (e.g. was offline)
    throw e;
  });
  return loading;
}
