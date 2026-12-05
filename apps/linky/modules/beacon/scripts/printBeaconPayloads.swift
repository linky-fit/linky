import Foundation

/// Prints the GATT contact packets a codec builds for a fixed contact set, time and trade, one hex line each.
@main
enum PrintBeaconPayloads {
    static func main() {
        let slot = BeaconCodec.slot(at: Date(timeIntervalSince1970: 1_774_873_800))
        print("slot \(slot)")
        for count in [0, 1, 7, 8, 15, 16, 40, 170, 200] {
            let keys = (0..<count).map { contact in
                Data((0..<32).map { UInt8(truncatingIfNeeded: contact * 31 + $0 * 7 + 1) })
            }
            for state in [BeaconCodec.stateNearby, BeaconCodec.stateBuy, BeaconCodec.stateSell] {
                for nonce: UInt8 in [0, 17, 255] {
                    let packet = BeaconCodec.packet(keys: keys, slot: slot, nonce: nonce, state: state)
                    print("\(count) \(state) \(nonce) \(BeaconCodec.hex(packet))")
                }
            }
        }
    }
}
