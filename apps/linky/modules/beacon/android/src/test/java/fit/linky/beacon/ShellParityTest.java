package fit.linky.beacon;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import fit.linky.app.ShellBeaconCodec;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

/** For a fixed identity, contact set, time and trade, the module advertises exactly the bytes the Capacitor shell does. */
public class ShellParityTest {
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

	@Test
	public void slotsAgree() {
		assertEquals(ShellBeaconCodec.slot(NOW_MS), BeaconCodec.slot(NOW_MS));
	}

	@Test
	public void contactFramesAndGattPacketMatchTheShell() {
		long slot = BeaconCodec.slot(NOW_MS);
		for (int count : new int[] { 0, 1, 7, 8, 15, 16, 40, 200 }) {
			for (int state = BeaconCodec.STATE_NEARBY; state <= BeaconCodec.STATE_SELL; state++) {
				for (int nonce : new int[] { 0, 17, 255 }) {
					List<byte[]> entries = new ArrayList<>();
					List<byte[]> shellEntries = new ArrayList<>();
					for (byte[] key : keys(count)) {
						entries.add(BeaconCodec.entry(key, slot, nonce, state));
						shellEntries.add(ShellBeaconCodec.entry(key, slot, nonce, state));
					}
					List<BeaconCodec.Frame> frames = BeaconCodec.frames(nonce, entries);
					List<byte[][]> shellFrames = ShellBeaconCodec.frames(nonce, shellEntries);
					String at = count + " contacts, state " + state + ", nonce " + nonce;
					assertEquals(at, shellFrames.size(), frames.size());
					for (int i = 0; i < frames.size(); i++) {
						assertArrayEquals(at + " frame " + i, shellFrames.get(i)[0], frames.get(i).adv());
						assertArrayEquals(at + " frame " + i, shellFrames.get(i)[1], frames.get(i).scanResponse());
					}
					assertArrayEquals(
						at,
						ShellBeaconCodec.contactPacket(keys(count), slot, nonce, state),
						BeaconCodec.contactPacket(keys(count), slot, nonce, state)
					);
				}
			}
		}
	}

	@Test
	public void identitySetMatchesTheShell() {
		assertArrayEquals(ShellBeaconCodec.identityAdv(IDENTITY), BeaconCodec.identityAdv(IDENTITY));
		assertArrayEquals(ShellBeaconCodec.identityScanResponse(IDENTITY), BeaconCodec.identityScanResponse(IDENTITY));
	}
}
