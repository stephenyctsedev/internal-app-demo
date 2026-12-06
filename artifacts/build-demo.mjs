// Portfolio demo build: compiles both apps with `__DEMO__` (sample data in
// the browser's localStorage, no Google Sheets, no keys) into a static site
// in ../docs/, ready for GitHub Pages ("Deploy from branch → /docs") or any
// static host. Icon paths are relative so it works under a sub-path.
// The invite pages (管理 / 申請 / 我的鑰匙) are the server pages from
// api/_ui.js, rendered in the browser by demo/access.js.
import { build } from "esbuild";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildPage } from "./build.mjs";

const OUT = fileURLToPath(new URL("../docs/", import.meta.url));
mkdirSync(OUT, { recursive: true });

const pages = {
  "warehouse.html": await buildPage("warehouse", "倉庫存貨", { demo: true, icon: "stock", iconBase: "icons/" }),
  "groupbuy.html": await buildPage("groupbuy", "團購記錄", { demo: true, icon: "groupbuy", iconBase: "icons/" }),
};

// api/_lib.js, _access.js and _passkey.js import node:crypto (Google login,
// key fingerprints, passkeys); the pages never call it, so the browser
// bundle gets an empty stand-in (CommonJS, so any named import resolves).
const access = await build({
  entryPoints: [fileURLToPath(new URL("demo/access.js", import.meta.url))],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  write: false,
  logLevel: "warning",
  plugins: [
    {
      name: "no-node",
      setup(b) {
        b.onResolve({ filter: /^node:/ }, (a) => ({ path: a.path, namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "module.exports = {};" }));
      },
    },
  ],
});
const accessJs = access.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const accessPage = (page, title, icon) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light dark" />
<link rel="icon" type="image/svg+xml" href="icons/${icon}.svg" />
<title>${title}</title>
</head>
<body>
<script data-page="${page}">${accessJs}</script>
</body>
</html>
`;
pages["invites.html"] = accessPage("invites", "Invite links", "admin");
pages["invite.html"] = accessPage("invite", "Request a key", "admin");
pages["key.html"] = accessPage("key", "My key", "admin");

for (const [file, html] of Object.entries(pages)) {
  writeFileSync(OUT + file, html);
  console.log(file, (html.length / 1024).toFixed(0) + " KB");
}
// Icons, but not the iPhone launch screens (icons/splash/): those are only
// for home-screen apps on the real site.
cpSync(fileURLToPath(new URL("../public/icons/", import.meta.url)), OUT + "icons/", {
  recursive: true,
  filter: (src) => !/[\\/]splash([\\/]|$)/.test(src),
});
cpSync(fileURLToPath(new URL("demo/index.html", import.meta.url)), OUT + "index.html");
writeFileSync(OUT + ".nojekyll", "");
console.log("index.html + icons → docs/");
