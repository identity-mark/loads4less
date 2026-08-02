import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base: './' so the built assets work when uploaded to an S3 bucket
// or served from a CloudFront distribution at any path.
export default defineConfig({
  plugins: [react()],
  // Root-relative, not "./" — unlike the office app (always entered at
  // "/"), this app is always entered via a deep link (/invite/<token> from
  // an email), so a relative base would resolve asset URLs against that
  // path instead of the site root and 404 them.
  base: "/",
  // amazon-cognito-identity-js (via the buffer/crypto polyfills it pulls in)
  // expects Node's `global` to exist — shim it to the browser's globalThis.
  define: {
    global: "globalThis",
  },
  // Plain CSS here, no Tailwind — without this, Vite's PostCSS resolution
  // walks up to the office app's postcss.config.js/tailwind.config.js at
  // the repo root and (harmlessly, but confusingly) applies those to this
  // project's build too, since client-portal has no config of its own.
  css: {
    postcss: {},
  },
});
