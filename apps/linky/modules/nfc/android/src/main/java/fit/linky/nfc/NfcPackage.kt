package fit.linky.nfc

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

class NfcPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(TagLinkListener)
}

/** Android dispatches a `text/plain` tag without a data URI, so expo-linking never sees it. */
private object TagLinkListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    activity?.intent?.let(::receive)
  }

  // `true` would stop ReactActivity from passing the intent on to the Activity's own onNewIntent.
  override fun onNewIntent(intent: Intent?): Boolean {
    intent?.let(::receive)
    return false
  }

  private fun receive(intent: Intent) {
    if (intent.action == NfcAdapter.ACTION_NDEF_DISCOVERED && intent.data == null) {
      tagLinkOf(intent)?.let(NfcModule::deliverLink)
    }
  }
}

private fun tagLinkOf(intent: Intent): String? {
  @Suppress("DEPRECATION")
  val messages = intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES) ?: return null
  return messages
    .filterIsInstance<NdefMessage>()
    .flatMap { it.records.asList() }
    .firstNotNullOfOrNull { it.link() }
}

// A URI record reaches here only behind a text record, which decides how Android dispatches the tag.
private fun NdefRecord.link(): String? = linkOf(toUri()?.toString()) ?: when {
  tnf == NdefRecord.TNF_WELL_KNOWN && type.contentEquals(NdefRecord.RTD_TEXT) -> linkOf(textRecordText(payload))
  tnf == NdefRecord.TNF_MIME_MEDIA && toMimeType() == "text/plain" -> linkOf(payload.decodeToString())
  else -> null
}
