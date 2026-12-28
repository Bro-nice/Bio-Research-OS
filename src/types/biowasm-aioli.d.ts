declare module '@biowasm/aioli' {
  export interface AioliMountedFile {
    name: string;
    data: string | Uint8Array | File | Blob;
  }

  export interface AioliExecResult {
    stdout?: string;
    stderr?: string;
    exitCode?: number;
  }

  export default class Aioli {
    constructor(
      tools: Array<string | { tool: string; version: string; urlPrefix?: string }>,
      options?: { printInterleaved?: boolean; debug?: boolean }
    );
    mount(files: AioliMountedFile[] | File[] | File): Promise<string[]>;
    exec(command: string, args?: string[]): Promise<string | AioliExecResult>;
    cat(path: string): Promise<string>;
    ls(path: string): Promise<string[]>;
    fs?: {
      writeFile(path: string, data: string | Uint8Array): Promise<void>;
      readFile(path: string, encoding?: string): Promise<string | Uint8Array>;
    };
  }
}
