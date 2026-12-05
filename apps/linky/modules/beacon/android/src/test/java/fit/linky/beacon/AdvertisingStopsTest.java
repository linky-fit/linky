package fit.linky.beacon;

import static org.junit.Assert.assertEquals;

import android.os.Handler;

import java.util.concurrent.atomic.AtomicInteger;

import org.junit.Test;

public class AdvertisingStopsTest {
	@Test
	public void waitsUntilTheStackConfirmsEveryRequestedStop() {
		AtomicInteger done = new AtomicInteger();
		AdvertisingStops.requested();
		AdvertisingStops.requested();
		AdvertisingStops.whenDone(new Handler(), 2_000L, done::incrementAndGet);
		assertEquals(0, done.get());

		AdvertisingStops.confirmed();
		assertEquals(0, done.get());
		AdvertisingStops.confirmed();
		assertEquals(1, done.get());

		AdvertisingStops.whenDone(new Handler(), 2_000L, done::incrementAndGet);
		assertEquals(2, done.get());
	}
}
