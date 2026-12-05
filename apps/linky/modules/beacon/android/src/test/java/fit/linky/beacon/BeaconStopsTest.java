package fit.linky.beacon;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class BeaconStopsTest {
	private final List<Runnable> scheduled = new ArrayList<>();
	private final BeaconStops stops = new BeaconStops((task, delayMs) -> scheduled.add(task), 2_000L);
	private int answers;

	private void reachTheBound() {
		List<Runnable> due = new ArrayList<>(scheduled);
		scheduled.clear();
		due.forEach(Runnable::run);
	}

	@Test
	public void answersOnceTheStackConfirmedEverySet() {
		Object contactSet = new Object();
		Object identitySet = new Object();
		stops.starting(contactSet);
		stops.starting(identitySet);
		stops.awaitStopped(() -> answers++);
		stops.stopRequested(contactSet);
		stops.stopRequested(identitySet);

		stops.stopped(contactSet);
		assertEquals(0, answers);
		stops.stopped(identitySet);
		assertEquals(1, answers);

		reachTheBound();
		assertEquals(1, answers);
	}

	@Test
	public void answersAtTheBoundWhenASetNeverConfirms() {
		Object set = new Object();
		stops.starting(set);
		stops.stopRequested(set);
		stops.awaitStopped(() -> answers++);
		assertEquals(0, answers);

		reachTheBound();
		assertEquals(1, answers);
	}

	@Test
	public void stopsASetWhoseStartResultComesAfterItsStop() {
		Object set = new Object();
		Object other = new Object();
		stops.starting(set);
		stops.starting(other);
		stops.stopRequested(set);
		stops.awaitStopped(() -> answers++);
		reachTheBound();

		assertTrue(stops.isStopped(set));
		assertFalse(stops.isStopped(other));
	}

	@Test
	public void aRequestAfterTheStackShutDownAnswersAtOnce() {
		Object set = new Object();
		stops.starting(set);
		stops.stopRequested(set);
		reachTheBound();

		stops.awaitStopped(() -> answers++);
		assertEquals(1, answers);
	}

	@Test
	public void aFailedStartLeavesNothingToWaitFor() {
		Object set = new Object();
		stops.starting(set);
		stops.awaitStopped(() -> answers++);
		stops.stopped(set);
		assertEquals(1, answers);
	}
}
