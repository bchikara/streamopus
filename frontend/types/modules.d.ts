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

// Google Identity Services token client (Add recordings > From Google Drive, drive.file scope)
interface GoogleTokenResponse { access_token?: string; error?: string }
interface GoogleTokenClient { requestAccessToken(overrides?: { prompt?: string }): void }
interface GoogleAccountsOauth2 {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: { type?: string }) => void;
  }): GoogleTokenClient;
}

// Google Picker (loaded through gapi.load('picker')); only what Cue uses.
interface GooglePickerDoc { id: string; name?: string; mimeType?: string; sizeBytes?: number }
interface GooglePickerData { action: string; docs?: GooglePickerDoc[] }
interface GooglePickerDocsView {
  setMimeTypes(types: string): GooglePickerDocsView;
  setIncludeFolders(on: boolean): GooglePickerDocsView;
  setSelectFolderEnabled(on: boolean): GooglePickerDocsView;
}
interface GooglePickerBuilder {
  addView(view: GooglePickerDocsView): GooglePickerBuilder;
  enableFeature(feature: string): GooglePickerBuilder;
  setMaxItems(n: number): GooglePickerBuilder;
  setOAuthToken(token: string): GooglePickerBuilder;
  setDeveloperKey(key: string): GooglePickerBuilder;
  setAppId(id: string): GooglePickerBuilder;
  setTitle(title: string): GooglePickerBuilder;
  setCallback(cb: (data: GooglePickerData) => void): GooglePickerBuilder;
  build(): { setVisible(on: boolean): void };
}
interface GooglePickerApi {
  DocsView: new (viewId?: string) => GooglePickerDocsView;
  PickerBuilder: new () => GooglePickerBuilder;
  ViewId: { DOCS: string };
  Feature: { MULTISELECT_ENABLED: string };
  Action: { PICKED: string; CANCEL: string };
}

// Dropbox Chooser (dropins.js); only what Cue uses.
interface DropboxChooserFile { name: string; link: string; bytes: number; isDir?: boolean }
interface DropboxChooseOptions {
  success: (files: DropboxChooserFile[]) => void;
  cancel?: () => void;
  linkType: 'direct' | 'preview';
  multiselect: boolean;
  extensions?: string[];
  folderselect?: boolean;
  sizeLimit?: number;
}

interface Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsId;
      oauth2?: GoogleAccountsOauth2;
    };
    picker?: GooglePickerApi;
  };
  gapi?: { load(name: string, callback: () => void): void };
  Dropbox?: { choose(options: DropboxChooseOptions): void };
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
