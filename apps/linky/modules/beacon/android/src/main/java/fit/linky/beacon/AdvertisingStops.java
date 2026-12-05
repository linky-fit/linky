package fit.linky.beacon;

import android.os.Handler;

import java.util.ArrayList;
import java.util.List;

/**
 * Advertising sets whose stop the Bluetooth stack has not confirmed yet: stopAdvertisingSet returns before the
 * set is gone. Main thread only.
 */
final class AdvertisingStops {
	private static int pending;
	private static final List<Runnable> waiters = new ArrayList<>();

	private AdvertisingStops() {}

	static void requested() {
		pending++;
	}

	static void confirmed() {
		pending = Math.max(0, pending - 1);
		if (pending == 0) {
			List<Runnable> due = new ArrayList<>(waiters);
			waiters.clear();
			due.forEach(Runnable::run);
		}
	}

	/** Runs {@code done} once every requested stop is confirmed, or after {@code timeoutMs} for a set that never started. */
	static void whenDone(Handler main, long timeoutMs, Runnable done) {
		if (pending == 0) {
			done.run();
			return;
		}
		waiters.add(done);
		main.postDelayed(() -> {
			if (waiters.remove(done)) {
				pending = 0;
				done.run();
			}
		}, timeoutMs);
	}
}
