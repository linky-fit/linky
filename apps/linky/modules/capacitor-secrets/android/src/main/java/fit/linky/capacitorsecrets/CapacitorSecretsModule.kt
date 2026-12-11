package fit.linky.capacitorsecrets

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/** `LinkyCapacitorSecrets`: the identity secrets the Capacitor shell (`fit.linky.app` up to 26.12.1) kept in encrypted preferences. */
@Suppress("DEPRECATION") // Only reads and removes what the deprecated security-crypto library wrote.
class CapacitorSecretsModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("LinkyCapacitorSecrets")

    AsyncFunction("read") { readSecrets() }

    AsyncFunction("clear") { context.deleteSharedPreferences(PREFS_NAME) }
  }

  // Checked first, because creating the encrypted preferences writes a new file.
  private fun readSecrets(): Map<String, String>? {
    if (!File(context.applicationInfo.dataDir, "shared_prefs/$PREFS_NAME.xml").exists()) return null
    val masterKey = MasterKey.Builder(context)
      .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
      .build()
    val preferences = EncryptedSharedPreferences.create(
      context,
      PREFS_NAME,
      masterKey,
      EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
      EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )
    return preferences.all.mapNotNull { (key, value) -> (value as? String)?.let { key to it } }.toMap()
  }

  private companion object {
    const val PREFS_NAME = "linky.secure.secrets"
  }
}
