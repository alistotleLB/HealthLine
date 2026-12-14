// libheif-js ships no type declarations; only the WASM bundle's decoder is used (see decode.ts).
declare module 'libheif-js/wasm-bundle.js' {
  const libheif: unknown
  export default libheif
}
