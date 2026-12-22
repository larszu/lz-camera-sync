/**
 * A simulated FX3 on the network, for trying the Wi-Fi path without a camera.
 *
 *   npm run fake-camera                  # PTP/IP on :15740, pairing style
 *   npm run fake-camera -- --ssh 2222    # Access Authentication: SSH on :2222
 *                                        # user "camera", password "camera"
 *
 * With --ssh, PTP/IP is only reachable through the tunnel, as Sony
 * documents it. Point the app there with LZ_SSH_PORT=2222.
 */
import { SimulatedCamera } from '../src/core/simulator'
import { servePtpIp, serveSsh } from './fake-server'

const sshArg = process.argv.indexOf('--ssh')
const sshPort = sshArg > 0 ? Number(process.argv[sshArg + 1] ?? 2222) : 0
const cam = new SimulatedCamera({ serial: 'NET-FX3', overrides: { 0x500e: 0x00078050, 0xd23f: 4 }, latencyMs: 20 })

if (sshPort) {
  await serveSsh(cam, sshPort)
  console.log(`fake FX3: SSH on 127.0.0.1:${sshPort} (camera/camera)`)
} else {
  await servePtpIp(cam)
  console.log('fake FX3: PTP/IP on 127.0.0.1:15740')
}
