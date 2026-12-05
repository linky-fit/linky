package fit.linky.beacon;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * The advertising sets from their start until the stack confirms their stop, keyed by callback, and the stop requests
 * waiting for them. A set counts for at most the bound after its stop was requested, and a request waits for at most
 * the bound, then answers in any case. Main thread only.
 */
final class BeaconStops {
	interface Scheduler {
		void schedule(Runnable task, long delayMs);
	}

	private final Scheduler scheduler;
	private final long boundMs;
	private final Set<Object> live = new HashSet<>();
	private final Set<Object> stopping = new HashSet<>();
	private final List<Runnable> waiters = new ArrayList<>();

	BeaconStops(Scheduler scheduler, long boundMs) {
		this.scheduler = scheduler;
		this.boundMs = boundMs;
	}

	void starting(Object set) {
		live.add(set);
	}

	void stopRequested(Object set) {
		if (live.remove(set)) {
			stopping.add(set);
			scheduler.schedule(() -> stopped(set), boundMs);
		}
	}

	/** True for a set whose stop came before its start result, which the caller then ignores. */
	boolean isStopped(Object set) {
		return !live.contains(set);
	}

	/** The stack confirmed the stop, or the start failed. */
	void stopped(Object set) {
		live.remove(set);
		stopping.remove(set);
		if (live.isEmpty() && stopping.isEmpty()) {
			List<Runnable> due = new ArrayList<>(waiters);
			waiters.clear();
			due.forEach(Runnable::run);
		}
	}

	/** {@code done} runs once no set is on air or starting, or after the bound. */
	void awaitStopped(Runnable done) {
		if (live.isEmpty() && stopping.isEmpty()) {
			done.run();
			return;
		}
		waiters.add(done);
		scheduler.schedule(() -> {
			if (waiters.remove(done)) {
				done.run();
			}
		}, boundMs);
	}
}
