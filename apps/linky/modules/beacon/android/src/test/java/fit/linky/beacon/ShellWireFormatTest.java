package fit.linky.beacon;

import static org.junit.Assert.assertEquals;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

/**
 * For a fixed identity, contact set, time and trade, the module advertises the bytes the Capacitor shell's codec
 * advertised, which phones still running that shell read: the digest was taken from that codec.
 */
public class ShellWireFormatTest {
	private static final String SHELL_DIGEST = "f7f702c5e885988f8977f157ca192c450f993f88d9883fb01823727642e105e4";
	private static final long NOW_MS = 1_774_873_800_000L;
	private static final byte[] IDENTITY = BeaconCodec.unhex("531fe6068134503d2723133227c867ac8fa6c83c537e9a44c3c5bdbdcb1fe337", 32);

	private static List<byte[]> keys(int count) {
		List<byte[]> keys = new ArrayList<>();
		for (int i = 0; i < count; i++) {
			byte[] key = new byte[32];
			for (int j = 0; j < key.length; j++) {
				key[j] = (byte) (i * 31 + j * 7 + 1);
			}
			keys.add(key);
		}
		return keys;
	}

	/** Length-prefixed, so that the digest tells the frames apart; -1 for a frame without a scan response. */
	private static void put(ByteArrayOutputStream out, byte[] bytes) {
		out.writeBytes(ByteBuffer.allocate(4).putInt(bytes == null ? -1 : bytes.length).array());
		if (bytes != null) {
			out.writeBytes(bytes);
		}
	}

	@Test
	public void advertisesWhatTheShellAdvertised() throws Exception {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		long slot = BeaconCodec.slot(NOW_MS);
		out.writeBytes(ByteBuffer.allocate(8).putLong(slot).array());
		for (int count : new int[] { 0, 1, 7, 8, 15, 16, 40, 200 }) {
			for (int state = BeaconCodec.STATE_NEARBY; state <= BeaconCodec.STATE_SELL; state++) {
				for (int nonce : new int[] { 0, 17, 255 }) {
					List<byte[]> entries = new ArrayList<>();
					for (byte[] key : keys(count)) {
						entries.add(BeaconCodec.entry(key, slot, nonce, state));
					}
					for (BeaconCodec.Frame frame : BeaconCodec.frames(nonce, entries)) {
						put(out, frame.adv());
						put(out, frame.scanResponse());
					}
					put(out, BeaconCodec.contactPacket(keys(count), slot, nonce, state));
				}
			}
		}
		put(out, BeaconCodec.identityAdv(IDENTITY));
		put(out, BeaconCodec.identityScanResponse(IDENTITY));
		assertEquals(SHELL_DIGEST, BeaconCodec.hex(MessageDigest.getInstance("SHA-256").digest(out.toByteArray())));
	}
}
