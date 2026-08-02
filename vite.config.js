import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base: './' so the built assets work when uploaded to an S3 bucket
// or served from a CloudFront distribution at any path.
export default defineConfig({
  plugins: [react()],
  base: "./",
  // amazon-cognito-identity-js (via the buffer/crypto polyfills it pulls in)
  // expects Node's `global` to exist — shim it to the browser's globalThis.
  define: {
    global: "globalThis",
  },
});
