declare module 'shpjs' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export default function shp(buffer: ArrayBuffer | Uint8Array): Promise<any>;
}
