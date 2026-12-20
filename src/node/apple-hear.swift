// Hearing with macOS's own speech model (SpeechTranscriber, macOS 26+), for voice mode's
// captions in place of Moonshine (hear-apple.ts). Nothing to download with the app; the
// system fetches its English model once, if it isn't on the Mac yet.
//
//   anur-hear --ready   exit 0 when it can hear here; "installing" on stdout while the model comes
//   anur-hear --serve   a JSON line in for each stretch of sound, one out for each answer:
//     in:  {"id":"1","pcm":"<base64 float32, 16 kHz, one channel>"}
//     out: {"id":"1","text":"…"}  or  {"id":"1","error":"…"}
import AVFoundation
import Foundation
import Speech

func say(_ o: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: o)
  FileHandle.standardOutput.write(data + Data([0x0A]))
}

@available(macOS 26, *)
enum Apple {
  static func locale() async -> Locale? {
    await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "en-US"))
  }

  static func ready() async -> Bool {
    guard let locale = await locale() else { return false }
    let module = SpeechTranscriber(locale: locale, preset: .transcription)
    do {
      if let req = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
        say(["installing": true])
        try await req.downloadAndInstall()
      }
      return true
    } catch {
      return false
    }
  }

  static func hear(_ samples: [Float], locale: Locale) async throws -> String {
    let module = SpeechTranscriber(locale: locale, preset: .transcription)
    let from = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!
    let to = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) ?? from
    let pcm = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: AVAudioFrameCount(samples.count))!
    pcm.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { pcm.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count) }
    let buffer = try convert(pcm, to: to)
    let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
    let analyzer = SpeechAnalyzer(modules: [module])
    let words = Task { () -> String in
      var s = ""
      for try await r in module.results where r.isFinal { s += String(r.text.characters) }
      return s
    }
    input.yield(AnalyzerInput(buffer: buffer))
    input.finish()
    if let end = try await analyzer.analyzeSequence(stream) {
      try await analyzer.finalizeAndFinish(through: end)
    } else {
      await analyzer.cancelAndFinishNow()
    }
    return try await words.value.trimmingCharacters(in: .whitespaces)
  }

  static func convert(_ pcm: AVAudioPCMBuffer, to format: AVAudioFormat) throws -> AVAudioPCMBuffer {
    if pcm.format == format { return pcm }
    guard let conv = AVAudioConverter(from: pcm.format, to: format) else { return pcm }
    let ratio = format.sampleRate / pcm.format.sampleRate
    let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(Double(pcm.frameLength) * ratio) + 1024)!
    var given = false
    var err: NSError?
    conv.convert(to: out, error: &err) { _, status in
      if given { status.pointee = .endOfStream; return nil }
      given = true
      status.pointee = .haveData
      return pcm
    }
    if let err { throw err }
    return out
  }

  static func serve() async {
    guard let locale = await locale() else { exit(1) }
    while let line = readLine(strippingNewline: true) {
      guard let m = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
        let id = m["id"] as? String
      else { continue }
      guard let b64 = m["pcm"] as? String, let data = Data(base64Encoded: b64) else {
        say(["id": id, "error": "No sound."])
        continue
      }
      let samples = data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
      if samples.count < 1600 {
        say(["id": id, "text": ""])
        continue
      }
      do {
        say(["id": id, "text": try await hear(samples, locale: locale)])
      } catch {
        say(["id": id, "error": "\(error)"])
      }
    }
  }
}

@main
struct AnurHear {
  static func main() async {
    guard #available(macOS 26, *) else { exit(1) }
    switch CommandLine.arguments.dropFirst().first {
    case "--ready": exit(await Apple.ready() ? 0 : 1)
    case "--serve": await Apple.serve()
    default:
      FileHandle.standardError.write(Data("anur-hear --ready | --serve\n".utf8))
      exit(2)
    }
  }
}
