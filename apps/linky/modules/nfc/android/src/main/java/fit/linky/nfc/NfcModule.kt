package fit.linky.nfc

import android.nfc.FormatException
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.Ndef
import android.nfc.tech.NdefFormatable
import android.nfc.tech.TagTechnology
import android.os.Bundle
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

private const val READER_FLAGS =
  NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_NFC_F or NfcAdapter.FLAG_READER_NFC_V

private class PendingWrite(val url: String, val replacing: String?, val promise: Promise) {
  /** Set by whichever settles the write, a tag or a cancel: a cancel must not hide what a tag already being written ends up holding. */
  val claimed = AtomicBoolean()
}

/** `LinkyNfc`: writes a link to a tag and hands JS the links read from text records. */
class NfcModule : Module() {
  companion object {
    @Volatile
    private var pendingLink: String? = null
    private val linkObservers = CopyOnWriteArraySet<(String) -> Unit>()

    fun deliverLink(url: String) {
      pendingLink = url
      linkObservers.forEach { it(url) }
    }
  }

  private val linkObserver: (String) -> Unit = { url -> sendEvent("onLink", mapOf("url" to url)) }
  private val pendingWrite = AtomicReference<PendingWrite?>()
  private val adapter get() = appContext.reactContext?.let(NfcAdapter::getDefaultAdapter)

  override fun definition() = ModuleDefinition {
    Name("LinkyNfc")

    Events("onWriteArmed", "onLink")

    OnStartObserving("onLink") { linkObservers.add(linkObserver) }

    OnStopObserving("onLink") { linkObservers.remove(linkObserver) }

    OnActivityEntersBackground { cancelWrite() }

    OnDestroy {
      linkObservers.remove(linkObserver)
      cancelWrite()
    }

    Function("isSupported") { adapter != null }

    Function("getPendingLink") { pendingLink }

    Function("clearPendingLink") { pendingLink = null }

    // On the main queue like `writeUri`, so a cancel sent right after a write finds it.
    AsyncFunction("cancelWrite") { cancelWrite() }.runOnQueue(Queues.MAIN)

    AsyncFunction("writeUri") { url: String, replacing: String?, promise: Promise ->
      val link = linkOf(url) ?: return@AsyncFunction promise.resolve(outcome("error", "Unsupported NFC payload."))
      val adapter = adapter ?: return@AsyncFunction promise.resolve(outcome("unsupported"))
      if (!adapter.isEnabled) return@AsyncFunction promise.resolve(outcome("disabled"))
      val write = PendingWrite(link, replacing, promise)
      if (!pendingWrite.compareAndSet(null, write)) return@AsyncFunction promise.resolve(outcome("busy"))

      try {
        val options = Bundle().apply { putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 150) }
        adapter.enableReaderMode(appContext.throwingActivity, { tag -> writeTag(write, tag) }, READER_FLAGS, options)
        sendEvent("onWriteArmed")
      } catch (error: Exception) {
        settle(write, outcome("error", error.message ?: "Failed to start NFC write."))
      }
    }.runOnQueue(Queues.MAIN)
  }

  private fun writeTag(write: PendingWrite, tag: Tag) {
    if (!write.claimed.compareAndSet(false, true)) return
    val result = try {
      writeMessage(tag, NdefMessage(NdefRecord.createUri(write.url)), write.replacing)
    } catch (error: FormatException) {
      outcome("error", error.message ?: "Failed to encode NFC tag.")
    } catch (error: Exception) {
      outcome("error", error.message ?: "Failed to write NFC tag.")
    }
    // A reread could open the old link while the user is deciding whether to replace it.
    runCatching { adapter?.ignore(tag, 500, null, null) }
    settle(write, result)
  }

  private fun writeMessage(tag: Tag, message: NdefMessage, replacing: String?): Map<String, Any> {
    val ndef = Ndef.get(tag)
    val formatable = NdefFormatable.get(tag)
    when {
      ndef != null -> ndef.connected {
        check(isWritable) { "NFC tag is read-only." }
        if (maxSize in 1 until message.byteArrayLength) {
          return mapOf("status" to "tooSmall", "capacity" to maxSize)
        }
        val current = ndefMessage
        if (current != null && current.records.any { it.tnf != NdefRecord.TNF_EMPTY }) {
          val digest = MessageDigest.getInstance("SHA-256")
          digest.update(tag.id)
          val fingerprint = android.util.Base64.encodeToString(digest.digest(current.toByteArray()), android.util.Base64.NO_WRAP)
          if (fingerprint != replacing) return mapOf("status" to "occupied", "fingerprint" to fingerprint)
        }
        writeNdefMessage(message)
      }
      formatable != null -> formatable.connected { format(message) }
      else -> error("NFC tag does not support NDEF.")
    }
    return outcome("success")
  }

  // A tag gone by the time it is closed still holds what was written, so a failing close is not the write's failure.
  private inline fun <T : TagTechnology> T.connected(io: T.() -> Unit) {
    try {
      connect()
      io()
    } finally {
      runCatching { close() }
    }
  }

  // Resolves before reader mode stops, so JS hears of the write before Android can read the tag again.
  private fun settle(write: PendingWrite, result: Map<String, Any>) {
    pendingWrite.set(null)
    write.promise.resolve(result)
    stopReaderMode()
  }

  private fun cancelWrite() {
    val write = pendingWrite.get() ?: return
    if (write.claimed.compareAndSet(false, true)) settle(write, outcome("cancelled"))
  }

  private fun stopReaderMode() {
    val activity = appContext.currentActivity ?: return
    val adapter = adapter ?: return
    activity.runOnUiThread { runCatching { adapter.disableReaderMode(activity) } }
  }
}

private fun outcome(status: String, message: String? = null) =
  listOfNotNull("status" to status, message?.let { "message" to it }).toMap()
