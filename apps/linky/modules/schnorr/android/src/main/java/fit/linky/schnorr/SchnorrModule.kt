package fit.linky.schnorr

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import fr.acinq.secp256k1.Secp256k1
import java.security.SecureRandom

class SchnorrModule : Module() {
  private val random = SecureRandom()

  override fun definition() = ModuleDefinition {
    Name("LinkySchnorr")
    Function("sign") { id: String, key: ByteArray ->
      try {
        Secp256k1.signSchnorr(id.hexToByteArray(), key, random.generateSeed(32)).toHexString()
      } finally {
        key.fill(0)
      }
    }
    Function("verify") { sig: String, id: String, pubkey: String ->
      Secp256k1.verifySchnorr(sig.hexToByteArray(), id.hexToByteArray(), pubkey.hexToByteArray())
    }
  }
}
