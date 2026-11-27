// captureStream is not in the standard TypeScript DOM types but is widely supported
interface HTMLMediaElementWithCapture extends HTMLAudioElement {
  captureStream(): MediaStream;
}

// Google Identity Services (GIS) — no official @types package
interface GoogleAccountsId {
  initialize(config: {
    client_id: string;
    callback: (response: { credential: string }) => void;
    /** Echoed in the ID token; the backend checks it against its HTTP-only cookie. */
    nonce?: string;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
  prompt(): void;
}

interface Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsId;
    };
  };
}

declare module 'simple-peer' {
  interface Options {
    initiator?: boolean;
    stream?: MediaStream;
    trickle?: boolean;
    config?: RTCConfiguration;
    [key: string]: unknown;
  }
  class Instance {
    constructor(opts?: Options);
    signal(data: unknown): void;
    send(data: string | ArrayBuffer): void;
    destroy(): void;
    connected: boolean;
    on(event: string, listener: (...args: unknown[]) => void): this;
    removeAllListeners(): this;
  }
  export default Instance;
  export type { Options };
}

declare module 'apollo-upload-client/UploadHttpLink.mjs' {
  import { ApolloLink } from '@apollo/client';
  interface UploadHttpLinkOptions {
    uri?: string;
    headers?: Record<string, string>;
    fetch?: typeof fetch;
    credentials?: string;
  }
  export default class UploadHttpLink extends ApolloLink {
    constructor(options: UploadHttpLinkOptions);
  }
}
