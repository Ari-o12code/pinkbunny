import { defineConfig } from "vite";

// embed.js is a plain script that host pages load, so it is built apart from the app.
export default defineConfig({
  publicDir: false,
  build: {
    emptyOutDir: false,
    lib: { entry: "src/embed.ts", name: "PinkBunnyEmbed", formats: ["iife"], fileName: () => "embed.js" },
  },
});
