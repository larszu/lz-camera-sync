import Foundation
import Vision

/// Text recognition with Apple's Vision framework, on the device.
enum TextReader {
    static func lines(in jpeg: Data) throws -> [String] {
        let request = VNRecognizeTextRequest()
        // Digits, not words: a language model would only get in the way.
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        do {
            try VNImageRequestHandler(data: jpeg).perform([request])
        } catch {
            throw LineError(message: "not a picture: \(error.localizedDescription)")
        }
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    }
}
