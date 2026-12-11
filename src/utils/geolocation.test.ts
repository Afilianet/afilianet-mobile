import * as Location from "expo-location";
import { buildGeolocationSubmission, captureDeviceGeolocation } from "./geolocation";

jest.mock("expo-location", () => ({
  Accuracy: { Balanced: 3 },
  hasServicesEnabledAsync: jest.fn(async () => true),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

describe("location with ACCESS_COARSE_LOCATION only (store builds since 2026-12-01)", () => {
  it("an approximate grant still captures one position, reporting its real accuracy in metres", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ granted: true, status: "granted", android: { accuracy: "coarse" } });
    (Location.getCurrentPositionAsync as jest.Mock).mockResolvedValue({ coords: { latitude: 19.43, longitude: -99.13, accuracy: 2000 }, timestamp: Date.parse("2026-12-01T12:00:00Z") });
    const outcome = await captureDeviceGeolocation();
    expect(outcome).toEqual({ kind: "captured", latitude: 19.43, longitude: -99.13, accuracyMeters: 2000, capturedAt: "2026-12-01T12:00:00.000Z" });
    // One position, never a watch; the same request as before (no extra precision asked for).
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: Location.Accuracy.Balanced });
    expect(buildGeolocationSubmission(outcome)).toMatchObject({ permission_status: "granted", capture_status: "captured", accuracy_meters: 2000 });
  });

  it("refusing stays optional: no coordinates, verification continues", async () => {
    (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({ granted: false, status: "denied", android: { accuracy: "none" } });
    await expect(captureDeviceGeolocation()).resolves.toEqual({ kind: "denied" });
  });
});
