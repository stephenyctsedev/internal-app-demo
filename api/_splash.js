// iPhone launch screens for home-screen apps. Without one, iOS shows a
// plain black (dark mode) or white screen until the page has loaded; with
// one it shows the app's icon on the app's own background straight away.
// iOS only uses an image whose media query matches the phone exactly, so
// there is one per screen size (portrait), each in light and dark.
// Drawn by artifacts/icons/make-icons.mjs → public/icons/splash/.

/** [CSS width, CSS height, pixel ratio] — iPhones from 2017 on. */
export const SPLASH_SIZES = [
  [440, 956, 3], // 16 Pro Max, 17 Pro Max
  [402, 874, 3], // 16 Pro, 17, 17 Pro
  [420, 912, 3], // Air
  [430, 932, 3], // 14 Pro Max, 15 Plus / Pro Max, 16 Plus
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [428, 926, 3], // 12 / 13 Pro Max, 14 Plus
  [390, 844, 3], // 12, 12 Pro, 13, 13 Pro, 14, 16e
  [360, 780, 3], // 12 mini, 13 mini
  [375, 812, 3], // X, XS, 11 Pro
  [414, 896, 3], // XS Max, 11 Pro Max
  [414, 896, 2], // XR, 11
  [375, 667, 2], // SE (2nd / 3rd), 8
];

/** Page backgrounds the splash matches (the app's --bg). */
export const SPLASH_BG = {
  stock: { light: "#f7f7f5", dark: "#131110" },
  groupbuy: { light: "#faf9f6", dark: "#141311" },
  orderslip: { light: "#f7f9fc", dark: "#10151d" },
  admin: { light: "#f6f6f3", dark: "#141413" },
  key: { light: "#f6f6f3", dark: "#141413" },
};

export const splashFile = (name, [w, h, r], theme) => `${name}-${w * r}x${h * r}-${theme}.png`;

/** The <link rel="apple-touch-startup-image"> tags for one icon. */
export function splashLinks(name) {
  return SPLASH_SIZES.flatMap((s) =>
    ["light", "dark"].map(
      (theme) =>
        `<link rel="apple-touch-startup-image" media="(device-width: ${s[0]}px) and (device-height: ${s[1]}px) and (-webkit-device-pixel-ratio: ${s[2]}) and (orientation: portrait) and (prefers-color-scheme: ${theme})" href="/icons/splash/${splashFile(name, s, theme)}" />`,
    ),
  ).join("\n");
}
