/**
 * window.lzHost on the phone: the same shape the desktop app gets from
 * electron/preload.cjs, on top of the native plugin in native/lz-host.
 * Capacitor carries JSON only, so bytes cross as base64.
 */

import type { FoundCamera, LzHost, SshLogin, UsbCameraInfo } from '../../electron/ptp-host'

/** The plugin's methods; Java implements all of them, Swift those that iOS allows (LzHostPlugin). */
export interface LzHostPlugin {
  usbList(): Promise<{ devices: UsbCameraInfo[]; reason?: string }>
  usbOpen(o: { id: string }): Promise<void>
  usbWrite(o: { id: string; data: string }): Promise<void>
  usbRead(o: { id: string }): Promise<{ data: string }>
  usbClose(o: { id: string }): Promise<void>
  tcpOpen(o: { host: string; port: number; ssh?: SshLogin }): Promise<{ id: string }>
  tcpWrite(o: { id: string; data: string }): Promise<void>
  tcpRead(o: { id: string }): Promise<{ data: string }>
  tcpClose(o: { id: string }): Promise<void>
  discover(): Promise<{ cameras: FoundCamera[] }>
  loginGet(o: { key: string }): Promise<{ login?: { user: string; password: string } }>
  loginSet(o: { key: string; user: string; password: string }): Promise<void>
  loginRemove(o: { key: string }): Promise<void>
  readText(o: { image: string }): Promise<{ lines: string[] }>
  saveFile(o: { name: string; text: string }): Promise<{ saved: boolean }>
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  // In pieces: a whole live view picture is too many arguments for one call.
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}

export function phoneHost(plugin: LzHostPlugin, system: 'android' | 'ios'): LzHost {
  const usb: LzHost['usb'] = {
    list: () => plugin.usbList(),
    open: (id) => plugin.usbOpen({ id }),
    write: (id, bytes) => plugin.usbWrite({ id, data: toBase64(bytes) }),
    read: async (id) => fromBase64((await plugin.usbRead({ id })).data),
    close: (id) => plugin.usbClose({ id }),
  }
  const discover: LzHost['discover'] = async () => (await plugin.discover()).cameras
  return {
    platform: 'capacitor',
    // iOS gives apps no USB bulk endpoints, and multicast only with a permit from Apple.
    ...(system === 'android' ? { usb, discover } : {}),
    tcp: {
      noSsh: system === 'ios',
      open: async (host, port, opts) => (await plugin.tcpOpen({ host, port, ssh: opts?.ssh })).id,
      write: (id, bytes) => plugin.tcpWrite({ id, data: toBase64(bytes) }),
      read: async (id) => fromBase64((await plugin.tcpRead({ id })).data),
      close: (id) => plugin.tcpClose({ id }),
    },
    logins: {
      get: async (key) => (await plugin.loginGet({ key })).login ?? null,
      set: async (key, value) => {
        await plugin.loginSet({ key, ...value })
        return true
      },
      remove: (key) => plugin.loginRemove({ key }),
    },
    readText: async (jpeg) => (await plugin.readText({ image: toBase64(jpeg) })).lines,
    saveFile: async (name, text) => (await plugin.saveFile({ name, text })).saved,
  }
}
