package fit.linky.beacon;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/**
 * Whether the beacon is off the air: no service running or being started, and every advertising set the stack
 * reported started either confirmed stopped by the stack or ended by Bluetooth going off. Sets are keyed by their
 * callback. Main thread only.
 */
final class BeaconStops {
	interface Scheduler {
		void schedule(Runnable task, long delayMs);
	}

	private final Scheduler scheduler;
	private final BooleanSupplier radioOff;
	private final long timeoutMs;
	private boolean starting;
	private boolean serviceAlive;
	private final Set<Object> onAir = new HashSet<>();
	/** Stopped before the stack reported them started: it frees them itself and tells the app nothing. */
	private final Set<Object> stoppedEarly = new HashSet<>();
	private final Set<Object> unconfirmed = new HashSet<>();
	private final List<Consumer<Boolean>> waiters = new ArrayList<>();

	BeaconStops(Scheduler scheduler, BooleanSupplier radioOff, long timeoutMs) {
		this.scheduler = scheduler;
		this.radioOff = radioOff;
		this.timeoutMs = timeoutMs;
	}

	boolean isStarting() {
		return starting;
	}

	void startRequested() {
		starting = true;
	}

	void startRefused() {
		starting = false;
		settle();
	}

	/** onCreate, and each onStartCommand, which a start against a running service gets without onCreate. */
	void serviceStarted() {
		starting = false;
		serviceAlive = true;
	}

	void serviceDestroyed() {
		serviceAlive = false;
		settle();
	}

	void setStarted(Object set) {
		if (stoppedEarly.remove(set)) {
			unconfirmed.add(set);
		} else {
			onAir.add(set);
		}
	}

	void stopRequested(Object set) {
		if (onAir.remove(set)) {
			unconfirmed.add(set);
		} else {
			stoppedEarly.add(set);
		}
	}

	void setStopped(Object set) {
		onAir.remove(set);
		stoppedEarly.remove(set);
		unconfirmed.remove(set);
		settle();
	}

	void radioWentOff() {
		onAir.clear();
		stoppedEarly.clear();
		unconfirmed.clear();
		settle();
	}

	/** {@code done} gets true once the beacon is off the air, false if it is not within the timeout. */
	void awaitOff(Consumer<Boolean> done) {
		waiters.add(done);
		if (settle()) {
			return;
		}
		scheduler.schedule(() -> {
			if (!settle() && waiters.remove(done)) {
				done.accept(false);
			}
		}, timeoutMs);
	}

	private boolean settle() {
		boolean off = !serviceAlive && !starting && (unconfirmed.isEmpty() || radioOff.getAsBoolean());
		if (off && !waiters.isEmpty()) {
			List<Consumer<Boolean>> due = new ArrayList<>(waiters);
			waiters.clear();
			due.forEach(waiter -> waiter.accept(true));
		}
		return off;
	}
}
