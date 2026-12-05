package fit.linky.beacon;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class BeaconStopsTest {
	private final List<Runnable> scheduled = new ArrayList<>();
	private boolean radioOff;
	private final BeaconStops stops = new BeaconStops((task, delayMs) -> scheduled.add(task), () -> radioOff, 2_000L);
	private final List<Boolean> answers = new ArrayList<>();

	private void timeout() {
		new ArrayList<>(scheduled).forEach(Runnable::run);
		scheduled.clear();
	}

	@Test
	public void answersOnceTheServiceIsGoneAndTheStackConfirmedEverySet() {
		Object contactSet = new Object();
		Object identitySet = new Object();
		stops.startRequested();
		stops.serviceStarted();
		stops.setStarted(contactSet);
		stops.setStarted(identitySet);
		stops.awaitOff(answers::add);
		stops.stopRequested(contactSet);
		stops.stopRequested(identitySet);
		stops.serviceDestroyed();
		assertEquals(List.of(), answers);

		stops.setStopped(contactSet);
		assertEquals(List.of(), answers);
		stops.setStopped(identitySet);
		assertEquals(List.of(true), answers);
	}

	@Test
	public void waitsForAnUnconfirmedSetWhenTheServiceIsAlreadyGone() {
		Object set = new Object();
		stops.serviceStarted();
		stops.setStarted(set);
		stops.stopRequested(set);
		stops.serviceDestroyed();

		stops.awaitOff(answers::add);
		assertEquals(List.of(), answers);
		stops.setStopped(set);
		assertEquals(List.of(true), answers);
	}

	@Test
	public void failsWhenASetIsStillUnconfirmedAtTheTimeout() {
		Object set = new Object();
		stops.serviceStarted();
		stops.setStarted(set);
		stops.stopRequested(set);
		stops.serviceDestroyed();

		stops.awaitOff(answers::add);
		timeout();
		assertEquals(List.of(false), answers);

		stops.awaitOff(answers::add);
		timeout();
		assertEquals(List.of(false, false), answers);
	}

	@Test
	public void countsBluetoothGoingOffAsTheRadioDown() {
		Object set = new Object();
		stops.serviceStarted();
		stops.setStarted(set);
		stops.stopRequested(set);
		stops.serviceDestroyed();
		stops.awaitOff(answers::add);

		radioOff = true;
		timeout();
		assertEquals(List.of(true), answers);
	}

	@Test
	public void needsNoConfirmationForASetStoppedBeforeTheStackStartedIt() {
		Object set = new Object();
		stops.serviceStarted();
		stops.stopRequested(set);
		stops.serviceDestroyed();
		stops.awaitOff(answers::add);
		assertEquals(List.of(true), answers);
	}

	@Test
	public void waitsForASetWhoseStartArrivesAfterItsStop() {
		Object set = new Object();
		stops.serviceStarted();
		stops.stopRequested(set);
		stops.setStarted(set);
		stops.serviceDestroyed();
		stops.awaitOff(answers::add);
		assertEquals(List.of(), answers);
		stops.setStopped(set);
		assertEquals(List.of(true), answers);
	}

	@Test
	public void aSecondStartAgainstARunningServiceDoesNotLeaveItStarting() {
		stops.startRequested();
		stops.serviceStarted();
		stops.startRequested();
		stops.serviceStarted();
		stops.serviceDestroyed();
		stops.awaitOff(answers::add);
		assertEquals(List.of(true), answers);
	}

	@Test
	public void waitsWhileAStartIsStillOnItsWay() {
		stops.startRequested();
		stops.awaitOff(answers::add);
		assertEquals(List.of(), answers);
		stops.serviceStarted();
		stops.serviceDestroyed();
		assertEquals(List.of(true), answers);
	}
}
