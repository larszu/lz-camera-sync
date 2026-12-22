import Foundation
import Network

struct LineError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// One TCP connection, read the way electron/main.cjs does it: everything that
/// arrives is taken in at once, so the camera's event channel never fills up
/// while nobody asks for it; `read` hands out the next piece or waits.
final class TcpLine {
    typealias Read = (Result<Data, LineError>) -> Void

    private static let chunk = 64 * 1024
    /// iOS asks once whether the app may reach the local network. Until the
    /// user has answered, the connection only waits.
    private static let permissionTimeout: TimeInterval = 30

    private let connection: NWConnection
    private let queue = DispatchQueue(label: "lz-tcp-line")
    private let at: String
    private var opened: ((LineError?) -> Void)?
    private var deadline: DispatchWorkItem?
    private var chunks: [Data] = []
    private var waiting: [Read] = []
    private var error: LineError?

    init(host: String, port: UInt16) {
        at = "\(host):\(port)"
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        let params = NWParameters(tls: nil, tcp: tcp)
        // A camera's Wi-Fi has no internet; mobile data would never reach it.
        params.prohibitedInterfaceTypes = [.cellular]
        connection = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port) ?? 0, using: params)
    }

    /// Calls back once: nil when connected, otherwise why not.
    func open(timeout: TimeInterval = 5, _ done: @escaping (LineError?) -> Void) {
        queue.async { [self] in
            opened = done
            connection.stateUpdateHandler = { [weak self] in self?.changed($0) }
            expire(after: timeout, LineError(message: "\(at) timed out"))
            connection.start(queue: queue)
        }
    }

    private func expire(after seconds: TimeInterval, _ reason: LineError) {
        deadline?.cancel()
        let item = DispatchWorkItem { [weak self] in self?.end(reason) }
        deadline = item
        queue.asyncAfter(deadline: .now() + seconds, execute: item)
    }

    private func changed(_ state: NWConnection.State) {
        switch state {
        case .ready:
            deadline?.cancel()
            receive()
            opened?(nil)
            opened = nil
        case .waiting(let e):
            if #available(iOS 14.2, *), connection.currentPath?.unsatisfiedReason == .localNetworkDenied {
                expire(after: Self.permissionTimeout, LineError(message: "local-network-denied"))
            } else if case .posix(let code) = e, [.ECONNREFUSED, .EHOSTUNREACH, .EHOSTDOWN].contains(code) {
                // Network.framework would go on trying; the operator wants to know now.
                end(named(e))
            }
        case .failed(let e):
            end(named(e))
        case .cancelled:
            end(LineError(message: "connection closed"))
        default:
            break
        }
    }

    /// src/ui/actions.ts recognises an unreachable camera by these words.
    private func named(_ e: NWError) -> LineError {
        guard case .posix(let code) = e else { return LineError(message: e.localizedDescription) }
        switch code {
        case .ECONNREFUSED: return LineError(message: "ECONNREFUSED \(at)")
        case .EHOSTUNREACH, .EHOSTDOWN: return LineError(message: "EHOSTUNREACH \(at)")
        case .ENETUNREACH, .ENETDOWN: return LineError(message: "ENETUNREACH \(at)")
        case .ETIMEDOUT: return LineError(message: "\(at) timed out")
        default: return LineError(message: "connection closed: \(e.localizedDescription)")
        }
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: Self.chunk) { [weak self] data, _, complete, error in
            guard let self else { return }
            if let data, !data.isEmpty { self.deliver(data) }
            if let error { return self.end(self.named(error)) }
            if complete { return self.end(LineError(message: "connection closed")) }
            self.receive()
        }
    }

    private func deliver(_ data: Data) {
        if waiting.isEmpty {
            chunks.append(data)
        } else {
            waiting.removeFirst()(.success(data))
        }
    }

    private func end(_ reason: LineError) {
        guard error == nil else { return }
        error = reason
        deadline?.cancel()
        connection.cancel()
        opened?(reason)
        opened = nil
        let open = waiting
        waiting = []
        for r in open { r(.failure(reason)) }
    }

    /// Answers with what is there, otherwise with the next piece that arrives.
    func read(_ done: @escaping Read) {
        queue.async { [self] in
            if !chunks.isEmpty {
                done(.success(chunks.removeFirst()))
            } else if let error {
                done(.failure(error))
            } else {
                waiting.append(done)
            }
        }
    }

    func write(_ data: Data, _ done: @escaping (LineError?) -> Void) {
        queue.async { [self] in
            if let error { return done(error) }
            connection.send(content: data, completion: .contentProcessed { [weak self] e in
                done(e.map { self?.named($0) ?? LineError(message: "connection closed") })
            })
        }
    }

    func close() {
        queue.async { [self] in end(LineError(message: "connection closed")) }
    }
}
