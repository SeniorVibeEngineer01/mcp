declare module "gifenc" {
  const gifenc: {
    GIFEncoder(): {
      writeFrame(
        data: Uint8Array,
        width: number,
        height: number,
        options: {
          palette?: number[][];
          delay: number;
          transparent: boolean;
          transparentIndex: number;
          dispose: number;
        },
      ): void;
      finish(): void;
      bytes(): Uint8Array;
    };
  };
  export default gifenc;
}
