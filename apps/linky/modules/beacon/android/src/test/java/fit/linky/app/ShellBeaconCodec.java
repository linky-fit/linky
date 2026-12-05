package fit.linky.app;

import java.util.ArrayList;
import java.util.List;

/** Opens the Capacitor shell's package-private codec to the parity test; goes with the shell. */
public final class ShellBeaconCodec {
	private ShellBeaconCodec() {}

	public static byte[] entry(byte[] key, long slot, int nonce, int state) {
		return BeaconCodec.entry(key, slot, nonce, state);
	}

	/** Each frame's advertisement and scan response, the latter null when the frame has none. */
	public static List<byte[][]> frames(int nonce, List<byte[]> entries) {
		List<byte[][]> out = new ArrayList<>();
		for (BeaconCodec.Frame frame : BeaconCodec.frames(nonce, entries)) {
			out.add(new byte[][] { frame.adv(), frame.scanResponse() });
		}
		return out;
	}

	public static byte[] contactPacket(List<byte[]> keys, long slot, int nonce, int state) {
		return BeaconCodec.contactPacket(keys, slot, nonce, state);
	}

	public static byte[] identityAdv(byte[] pubkey) {
		return BeaconCodec.identityAdv(pubkey);
	}

	public static byte[] identityScanResponse(byte[] pubkey) {
		return BeaconCodec.identityScanResponse(pubkey);
	}

	public static long slot(long nowMs) {
		return BeaconCodec.slot(nowMs);
	}
}
