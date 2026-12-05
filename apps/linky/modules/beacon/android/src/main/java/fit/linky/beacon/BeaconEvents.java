package fit.linky.beacon;

import org.json.JSONObject;

/** Hands beacon events to the module; while no module listens they are dropped, as the shell's web view drops them. */
final class BeaconEvents {
	interface Sink {
		void dispatch(String eventName, String detailJson);
	}

	private static volatile Sink sink;

	private BeaconEvents() {}

	static void setSink(Sink next) {
		sink = next;
	}

	static void dispatch(String eventName, JSONObject detail) {
		Sink current = sink;
		if (current != null) {
			current.dispatch(eventName, detail.toString());
		}
	}
}
