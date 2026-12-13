const EVOLU_WORKER =
  /@evolu\/web\/dist\/src\/local-first\/(?:Db|Shared)\.worker\.js$/;

/**
 * @param {string} polyfills
 * @returns {{ name: string, transform: (code: string, id: string) => string | null }}
 */
export const evoluWorkerPolyfills = (polyfills) => ({
  name: "evolu-worker-polyfills",
  transform: (code, id) =>
    EVOLU_WORKER.test(id.split("?")[0] ?? id)
      ? `import ${JSON.stringify(polyfills)};\n${code}`
      : null,
});
