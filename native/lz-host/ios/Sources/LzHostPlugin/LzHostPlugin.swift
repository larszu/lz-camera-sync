import Capacitor
import Foundation
import UIKit

/// The native half of window.lzHost (electron/ptp-host.d.ts) on iOS: TCP,
/// stored logins, text recognition and saving files. Bytes cross the bridge
/// as base64; src/native/host.ts turns them back.
///
/// Not here: USB (iOS gives apps no bulk endpoints), the SSH tunnel, and the
/// search on the network (multicast needs a permit from Apple).
@objc(LzHostPlugin)
public class LzHostPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LzHostPlugin"
    public let jsName = "LzHost"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "tcpOpen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tcpWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tcpRead", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tcpClose", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loginGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loginSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loginRemove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveFile", returnType: CAPPluginReturnPromise)
    ]

    private let lock = NSLock()
    private var lines: [String: TcpLine] = [:]
    private var nextLine = 1
    private let logins = LoginStore()
    private var saving: SaveDialog?

    // MARK: TCP (PTP/IP)

    @objc func tcpOpen(_ call: CAPPluginCall) {
        if call.getObject("ssh") != nil { return call.reject("ssh-module-missing") }
        guard let host = call.getString("host"), let port = UInt16(exactly: call.getInt("port") ?? 0), port > 0 else {
            return call.reject("no address")
        }
        let line = TcpLine(host: host, port: port)
        line.open { [weak self] error in
            if let error { return call.reject(error.message) }
            guard let self else { return line.close() }
            self.lock.lock()
            let id = "tcp\(self.nextLine)"
            self.nextLine += 1
            self.lines[id] = line
            self.lock.unlock()
            call.resolve(["id": id])
        }
    }

    private func line(_ call: CAPPluginCall, remove: Bool = false) -> TcpLine? {
        let id = call.getString("id") ?? ""
        lock.lock()
        defer { lock.unlock() }
        return remove ? lines.removeValue(forKey: id) : lines[id]
    }

    private func notOpen(_ call: CAPPluginCall) {
        call.reject("\(call.getString("id") ?? "") not open")
    }

    @objc func tcpWrite(_ call: CAPPluginCall) {
        guard let line = line(call) else { return notOpen(call) }
        guard let data = Data(base64Encoded: call.getString("data") ?? "") else { return call.reject("no data") }
        line.write(data) { error in
            if let error { call.reject(error.message) } else { call.resolve() }
        }
    }

    @objc func tcpRead(_ call: CAPPluginCall) {
        guard let line = line(call) else { return notOpen(call) }
        line.read { result in
            switch result {
            case .success(let data): call.resolve(["data": data.base64EncodedString()])
            case .failure(let error): call.reject(error.message)
            }
        }
    }

    @objc func tcpClose(_ call: CAPPluginCall) {
        line(call, remove: true)?.close()
        call.resolve()
    }

    // MARK: Stored logins

    private func answer(_ call: CAPPluginCall, _ job: () throws -> [String: Any]) {
        do {
            call.resolve(try job())
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func loginGet(_ call: CAPPluginCall) {
        answer(call) {
            guard let login = try logins.get(call.getString("key") ?? "") else { return [:] }
            return ["login": login]
        }
    }

    @objc func loginSet(_ call: CAPPluginCall) {
        answer(call) {
            try logins.set(call.getString("key") ?? "", ["user": call.getString("user") ?? "", "password": call.getString("password") ?? ""])
            return [:]
        }
    }

    @objc func loginRemove(_ call: CAPPluginCall) {
        answer(call) {
            try logins.remove(call.getString("key") ?? "")
            return [:]
        }
    }

    // MARK: Text in a picture (timecode on a camera's display)

    @objc func readText(_ call: CAPPluginCall) {
        guard let jpeg = Data(base64Encoded: call.getString("image") ?? "") else { return call.reject("not a picture") }
        DispatchQueue.global(qos: .userInitiated).async {
            self.answer(call) { ["lines": try TextReader.lines(in: jpeg)] }
        }
    }

    // MARK: Files

    /// The web view cannot download; the system's dialog asks where the file goes.
    @objc func saveFile(_ call: CAPPluginCall) {
        let name = (call.getString("name") ?? "lz-camera-sync.json").replacingOccurrences(of: "/", with: "_")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let file = folder.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data((call.getString("text") ?? "").utf8).write(to: file)
        } catch {
            return call.reject(error.localizedDescription)
        }
        DispatchQueue.main.async { [self] in
            let dialog = SaveDialog { [weak self] saved in
                try? FileManager.default.removeItem(at: folder)
                self?.saving = nil
                call.resolve(["saved": saved])
            }
            saving = dialog
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = dialog
            bridge?.viewController?.present(picker, animated: true)
        }
    }
}

private final class SaveDialog: NSObject, UIDocumentPickerDelegate {
    private let done: (Bool) -> Void

    init(_ done: @escaping (Bool) -> Void) {
        self.done = done
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        done(true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        done(false)
    }
}
