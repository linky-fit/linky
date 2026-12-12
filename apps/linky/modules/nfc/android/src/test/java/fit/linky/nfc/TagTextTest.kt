package fit.linky.nfc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TagTextTest {
  private fun textRecord(status: Int, language: String, text: ByteArray) =
    byteArrayOf(status.toByte()) + language.toByteArray(Charsets.US_ASCII) + text

  @Test
  fun decodesUtf16() {
    val payload = textRecord(0x80 or 2, "cs", "cashu://čau".toByteArray(Charsets.UTF_16))
    assertEquals("cashu://čau", textRecordText(payload))
  }

  @Test
  fun decodesUtf8AfterTheLanguageCode() {
    assertEquals("nostr://čau", textRecordText(textRecord(5, "en-US", "nostr://čau".toByteArray())))
  }

  @Test
  fun rejectsAPayloadWithNoTextAfterTheLanguageCode() {
    assertNull(textRecordText(byteArrayOf()))
    assertNull(textRecordText(textRecord(2, "en", byteArrayOf())))
    assertNull(textRecordText(textRecord(5, "en", "x".toByteArray())))
  }

  @Test
  fun acceptsOnlyLinkyLinks() {
    assertEquals("NOSTR://npub1x", linkOf("  NOSTR://npub1x\n"))
    assertEquals("cashu://token", linkOf("cashu://token"))
    assertEquals("nostrconnect://x", linkOf("nostrconnect://x"))
    val profile = "https://linky.fit/p/npub1x?nfc=1"
    assertEquals(profile, linkOf(profile))
    assertNull(linkOf("https://linky.fit.example/p/npub1x"))
    assertNull(linkOf("https://linky.fit"))
    assertNull(linkOf("nostr:npub1x"))
    assertNull(linkOf(null))
  }
}
