import { Directory, File, Paths } from "expo-file-system";

/**
 * Where expo-audio (SDK 57) writes a recording before we seal it: Android
 * `cacheDir/Audio/recording-<uuid>.m4a`, iOS `Caches/ExpoAudio/recording-<UUID>.m4a`
 * (AudioRecorder.kt createRecordingFilePath, AudioUtils.swift createRecordingUrl).
 */
const RECORDING_DIRECTORIES = ["Audio", "ExpoAudio"];
const RAW_RECORDING = /^recording-[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\.m4a$/;

let swept = false;

/**
 * Deletes unencrypted raw interview recordings left behind when the app was
 * killed while recording (or before a pending seal was retried).
 *
 * A raw file is only ever needed by the recorder instance that created it,
 * and that instance lives in memory: after a restart nothing can attach the
 * file to a draft, and a recording cut by a kill usually lacks its MP4 index
 * anyway. The draft's answers are untouched (they are sealed separately).
 *
 * Runs at most once per process and must run before any recorder exists
 * (the root layout calls it at startup), so it can never touch a live recording.
 * Returns how many files it removed; never throws.
 */
export function sweepOrphanRecordings(): number {
  if (swept) return 0;
  swept = true;
  let removed = 0;
  for (const name of RECORDING_DIRECTORIES) {
    try {
      const directory = new Directory(Paths.cache, name);
      if (!directory.exists) continue;
      for (const entry of directory.list()) {
        if (!(entry instanceof File) || !RAW_RECORDING.test(entry.name)) continue;
        try {
          entry.delete();
          removed += 1;
        } catch {
          // Left for the next start; never blocks the app.
        }
      }
    } catch {
      // Cache unavailable: nothing to clean.
    }
  }
  return removed;
}

/** Tests only. */
export function resetOrphanSweepForTests(): void {
  swept = false;
}
