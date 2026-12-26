import ExpoModulesCore
import secp256k1

public final class SchnorrModule: Module {
  private static let context: OpaquePointer = {
    let context = secp256k1_context_create(UInt32(SECP256K1_CONTEXT_NONE))!
    var seed = randomBytes()
    _ = secp256k1_context_randomize(context, &seed)
    return context
  }()

  public func definition() -> ModuleDefinition {
    Name("LinkySchnorr")

    // Uint8Array reads the key in place, so the keypair is its only native copy.
    Function("sign") { (id: String, key: Uint8Array) throws -> String in
      guard let id = bytes(id, count: 32), key.byteLength == 32 else {
        throw Exception(name: "InvalidSchnorrInput", description: "The id or the key has a wrong length")
      }
      var keypair = secp256k1_keypair()
      defer { memset_s(&keypair, MemoryLayout<secp256k1_keypair>.size, 0, MemoryLayout<secp256k1_keypair>.size) }
      var random = randomBytes()
      var signature = [UInt8](repeating: 0, count: 64)
      guard secp256k1_keypair_create(Self.context, &keypair, key.rawPointer.assumingMemoryBound(to: UInt8.self)) == 1,
            secp256k1_schnorrsig_sign32(Self.context, &signature, id, &keypair, &random) == 1 else {
        throw Exception(name: "InvalidSchnorrKey", description: "The key is not a valid secret key")
      }
      return signature.map { String(format: "%02x", $0) }.joined()
    }

    Function("verify") { (signature: String, id: String, pubkey: String) -> Bool in
      var key = secp256k1_xonly_pubkey()
      guard let signature = bytes(signature, count: 64), let id = bytes(id, count: 32),
            let pubkey = bytes(pubkey, count: 32),
            secp256k1_xonly_pubkey_parse(Self.context, &key, pubkey) == 1 else { return false }
      return secp256k1_schnorrsig_verify(Self.context, signature, id, id.count, &key) == 1
    }
  }
}

private func randomBytes() -> [UInt8] {
  var bytes = [UInt8](repeating: 0, count: 32)
  arc4random_buf(&bytes, bytes.count)
  return bytes
}

private func bytes(_ hex: String, count: Int) -> [UInt8]? {
  guard hex.utf8.count == 2 * count else { return nil }
  let digits = hex.utf8.compactMap { Character(UnicodeScalar($0)).hexDigitValue }
  guard digits.count == 2 * count else { return nil }
  return stride(from: 0, to: digits.count, by: 2).map { UInt8(digits[$0] << 4 | digits[$0 + 1]) }
}
