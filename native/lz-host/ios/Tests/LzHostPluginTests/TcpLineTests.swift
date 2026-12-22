import Network
import XCTest
@testable import LzHostPlugin

/// Against a real local server, the same cases as BytePipeTest on Android.
final class TcpLineTests: XCTestCase {
    private var listener: NWListener!
    private var camera: NWConnection!
    private var line: TcpLine!
    private let queue = DispatchQueue(label: "test-camera")

    override func setUpWithError() throws {
        listener = try NWListener(using: .tcp, on: .any)
        let ready = expectation(description: "listening")
        let accepted = expectation(description: "accepted")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.newConnectionHandler = { [weak self] c in
            self?.camera = c
            c.start(queue: self!.queue)
            accepted.fulfill()
        }
        listener.start(queue: queue)
        wait(for: [ready], timeout: 5)
        line = TcpLine(host: "127.0.0.1", port: listener.port!.rawValue)
        XCTAssertNil(open(line))
        wait(for: [accepted], timeout: 5)
    }

    override func tearDown() {
        line.close()
        camera.cancel()
        listener.cancel()
    }

    private func open(_ line: TcpLine) -> String? {
        let done = expectation(description: "open")
        var message: String?
        line.open { message = $0?.message; done.fulfill() }
        wait(for: [done], timeout: 10)
        return message
    }

    private func start(_ line: TcpLine) -> (XCTestExpectation, () -> Result<Data, LineError>?) {
        let done = expectation(description: "read")
        var result: Result<Data, LineError>?
        line.read { result = $0; done.fulfill() }
        return (done, { result })
    }

    private func read(_ line: TcpLine) throws -> Data {
        let (done, result) = start(line)
        wait(for: [done], timeout: 5)
        return try XCTUnwrap(result()).get()
    }

    private func send(_ data: Data, last: Bool = false) {
        let sent = expectation(description: "sent")
        camera.send(content: data, contentContext: last ? .finalMessage : .defaultMessage, isComplete: last, completion: .contentProcessed { _ in sent.fulfill() })
        wait(for: [sent], timeout: 5)
    }

    func testAWaitingReadGetsWhatArrivesLater() throws {
        let (done, result) = start(line)
        send(Data([1, 2, 200]))
        wait(for: [done], timeout: 5)
        XCTAssertEqual(try XCTUnwrap(result()).get(), Data([1, 2, 200]))
    }

    func testNothingIsLostWhenNobodyReads() throws {
        let sent = Data((0..<300_000).map { UInt8(truncatingIfNeeded: $0 * 7) })
        send(sent)
        var got = Data()
        while got.count < sent.count { got.append(try read(line)) }
        XCTAssertEqual(got, sent)
    }

    func testWritesReachTheCamera() {
        let written = expectation(description: "written")
        line.write(Data([9, 8, 7])) { XCTAssertNil($0); written.fulfill() }
        let received = expectation(description: "received")
        camera.receive(minimumIncompleteLength: 3, maximumLength: 3) { data, _, _, _ in
            XCTAssertEqual(data, Data([9, 8, 7]))
            received.fulfill()
        }
        wait(for: [written, received], timeout: 5)
    }

    func testWhatArrivedBeforeTheCameraLeftIsStillRead() throws {
        send(Data([5]), last: true)
        XCTAssertEqual(try read(line), Data([5]))
        XCTAssertThrowsError(try read(line)) { XCTAssertEqual(($0 as? LineError)?.message, "connection closed") }
        let refused = expectation(description: "refused")
        line.write(Data([1])) { XCTAssertNotNil($0); refused.fulfill() }
        wait(for: [refused], timeout: 5)
    }

    func testClosingEndsAWaitingRead() {
        let (done, result) = start(line)
        line.close()
        wait(for: [done], timeout: 5)
        XCTAssertThrowsError(try XCTUnwrap(result()).get())
    }

    func testAClosedPortIsRefused() throws {
        let free = try NWListener(using: .tcp, on: .any)
        let ready = expectation(description: "listening")
        let gone = expectation(description: "gone")
        free.newConnectionHandler = { $0.cancel() }
        free.stateUpdateHandler = {
            if case .ready = $0 { ready.fulfill() }
            if case .cancelled = $0 { gone.fulfill() }
        }
        free.start(queue: queue)
        wait(for: [ready], timeout: 5)
        let port = free.port!.rawValue
        free.cancel()
        wait(for: [gone], timeout: 5)
        XCTAssertEqual(open(TcpLine(host: "127.0.0.1", port: port)), "ECONNREFUSED 127.0.0.1:\(port)")
    }
}
