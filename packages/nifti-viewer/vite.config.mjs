import { defineConfig } from 'vite';

// Bundle NiiVue and the component styles so consumers only need a browser ES module.
export default defineConfig({
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: () => 'index.js' },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
