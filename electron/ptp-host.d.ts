/**
 * What the native shell gives the shared UI: byte pipes, nothing more.
 * Electron implements it in preload.cjs, src/native/host.ts implements the
 * same shape on the phone, on top of the plugin in native/lz-host.
 */
export interface UsbCameraInfo {
  id: string
  model: string
  serial: string
  productId: number
}

export interface SshLogin {
  user: string
  password: string
  /** SHA256:… or MD5 hex, as confirmed against the camera's menu. */
  fingerprint?: string
  /** Only for tests against a local server; a camera always listens on 22. */
  port?: number
}

/** A camera that answered the SSDP search (Sony DigitalImaging service). */
export interface FoundCamera {
  ip: string
  /** Device name set in the camera, e.g. "VIN_". */
  name: string
  model: string
  /** Short serial from DigitalImagingDesc.xml — the tail of the PTP serial. */
  serial: string
  firmware: string
  mac: string
  /** Access Authentication on: PTP/IP only through SSH. */
  ssh: boolean
  /** Access Authentication off: the camera asks once to pair. */
  pairing: boolean
  remote: boolean
}

export interface UpdateState {
  state: 'idle' | 'checking' | 'current' | 'available' | 'loading' | 'ready' | 'offline' | 'failed'
  installed: string
  /** Release page on GitHub. */
  page: string
  version?: string
  date?: string
  notes?: string
  /** auto: the app replaces itself on restart. manual: it opens the checked package. */
  mode?: 'auto' | 'manual'
  size?: number
  /** Why this copy gets no package: nothing built for the system, or no checksum in the release. */
  reason?: 'system' | 'package'
  percent?: number
  file?: string
  step?: 'check' | 'download'
  error?: string
}

export interface LzHost {
  platform: 'electron' | 'capacitor'
  usb?: {
    list(): Promise<{ devices: UsbCameraInfo[]; reason?: string }>
    open(id: string): Promise<void>
    write(id: string, bytes: Uint8Array): Promise<void>
    read(id: string): Promise<Uint8Array>
    close(id: string): Promise<void>
  }
  /** App updates: check, download and install are separate, each started by the operator. */
  updates?: {
    /** Returns the function that stops listening. */
    onState(cb: (s: UpdateState) => void): () => void
    check(): Promise<UpdateState>
    download(): Promise<UpdateState>
    cancel(): Promise<void>
    install(): Promise<UpdateState>
  }
  /** .cube files kept on this computer (the camera gives none back). */
  luts?: {
    list(): Promise<{ name: string; size: number }[]>
    add(name: string, bytes: Uint8Array): Promise<string>
    read(name: string): Promise<Uint8Array>
    remove(name: string): Promise<void>
    reveal(): Promise<string>
  }
  /** Where the page cannot download by itself: the system asks for the place. False when the user cancelled. */
  saveFile?(name: string, text: string): Promise<boolean>
  /** Text in a JPEG, line by line, read on the device. */
  readText?(jpeg: Uint8Array): Promise<string[]>
  /** SSDP search, about 2.5 s. */
  discover?(): Promise<FoundCamera[]>
  /** Logins per camera, encrypted by the OS key store. Never in localStorage. */
  logins?: {
    get(key: string): Promise<{ user: string; password: string } | null>
    set(key: string, value: { user: string; password: string }): Promise<boolean>
    remove(key: string): Promise<void>
  }
  tcp?: {
    /** This platform has no SSH tunnel: only cameras with Access Authentication off. */
    noSsh?: boolean
    /**
     * `ssh` when the camera has Access Authentication on: the channel then
     * runs through an SSH tunnel to the camera's localhost:`port`. Without a
     * confirmed fingerprint it fails with "ssh-fingerprint-unknown <sha256> <md5>".
     */
    open(host: string, port: number, opts?: { ssh?: SshLogin }): Promise<string>
    write(id: string, bytes: Uint8Array): Promise<void>
    read(id: string): Promise<Uint8Array>
    close(id: string): Promise<void>
  }
}

declare global {
  interface Window {
    lzHost?: LzHost
  }
}
