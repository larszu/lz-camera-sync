import { Capacitor, registerPlugin } from '@capacitor/core'
import { phoneHost, type LzHostPlugin } from './host'

/** In the phone app, before the UI starts. In the browser and in Electron this does nothing. */
export function installPhoneHost(): void {
  if (window.lzHost || !Capacitor.isPluginAvailable('LzHost')) return
  window.lzHost = phoneHost(registerPlugin<LzHostPlugin>('LzHost'), Capacitor.getPlatform() === 'ios' ? 'ios' : 'android')
}
