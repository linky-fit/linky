package fit.linky.nfc

private val linkPrefixes = listOf("https://linky.fit/p/npub1", "nostr://", "cashu://", "nostrconnect://")

internal fun linkOf(text: String?): String? =
  text?.trim()?.takeIf { trimmed -> linkPrefixes.any { trimmed.startsWith(it, ignoreCase = true) } }

/** The text of an NFC Forum Text record: a status byte (bit 7 = UTF-16, low 6 bits = language code length), the language code, then the text. */
internal fun textRecordText(payload: ByteArray): String? {
  val status = payload.firstOrNull()?.toInt() ?: return null
  val start = 1 + (status and 0x3F)
  if (payload.size <= start) return null
  val charset = if (status and 0x80 != 0) Charsets.UTF_16 else Charsets.UTF_8
  return String(payload, start, payload.size - start, charset)
}
