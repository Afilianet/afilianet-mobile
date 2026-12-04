import { resetOrphanSweepForTests, sweepOrphanRecordings } from "./orphanRecordings";

jest.mock("expo-file-system", () => {
  class File {
    uri: string;
    name: string;
    constructor(uri: string, name: string) {
      this.uri = uri;
      this.name = name;
    }
    delete() {
      const dir = this.uri.slice(0, this.uri.lastIndexOf("/"));
      Directory.files[dir] = (Directory.files[dir] ?? []).filter((entry) => entry !== this.name);
      Directory.deleted.push(this.uri);
    }
  }
  class Directory {
    static files: Record<string, string[]> = {};
    static subdirs: Record<string, string[]> = {};
    static deleted: string[] = [];
    uri: string;
    constructor(parent: { uri: string }, name: string) {
      this.uri = `${parent.uri}/${name}`;
    }
    get exists() {
      return this.uri in Directory.files;
    }
    list() {
      return [
        ...(Directory.files[this.uri] ?? []).map((entry) => new File(`${this.uri}/${entry}`, entry)),
        ...(Directory.subdirs[this.uri] ?? []).map((entry) => new Directory({ uri: this.uri }, entry)),
      ];
    }
  }
  return { File, Directory, Paths: { cache: { uri: "cache" } } };
});

const { Directory } = jest.requireMock("expo-file-system") as {
  Directory: { files: Record<string, string[]>; subdirs: Record<string, string[]>; deleted: string[] };
};
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";

beforeEach(() => {
  Directory.files = {};
  Directory.subdirs = {};
  Directory.deleted = [];
  resetOrphanSweepForTests();
});

test("removes raw recordings left in expo-audio's Android and iOS cache folders", () => {
  Directory.files["cache/Audio"] = [`recording-${UUID}.m4a`];
  Directory.files["cache/ExpoAudio"] = [`recording-${UUID.toUpperCase()}.m4a`];
  expect(sweepOrphanRecordings()).toBe(2);
  expect(Directory.deleted).toEqual([`cache/Audio/recording-${UUID}.m4a`, `cache/ExpoAudio/recording-${UUID.toUpperCase()}.m4a`]);
});

test("touches nothing else: other names, other folders, subfolders", () => {
  Directory.files["cache/Audio"] = ["notes.m4a", `recording-${UUID}.mp3`, `recording-${UUID}.m4a.sealed`, "recording-x.m4a"];
  Directory.subdirs["cache/Audio"] = ["nested"];
  Directory.files["cache/Other"] = [`recording-${UUID}.m4a`];
  expect(sweepOrphanRecordings()).toBe(0);
  expect(Directory.deleted).toEqual([]);
});

test("runs once per process, so a recording started later is never swept", () => {
  expect(sweepOrphanRecordings()).toBe(0);
  Directory.files["cache/Audio"] = [`recording-${UUID}.m4a`];
  expect(sweepOrphanRecordings()).toBe(0);
  expect(Directory.deleted).toEqual([]);
});

test("a failing delete or an unreadable cache never throws", () => {
  Directory.files["cache/Audio"] = [`recording-${UUID}.m4a`];
  const { File } = jest.requireMock("expo-file-system") as { File: { prototype: { delete: () => void } } };
  const spy = jest.spyOn(File.prototype, "delete").mockImplementation(() => {
    throw new Error("busy");
  });
  expect(() => sweepOrphanRecordings()).not.toThrow();
  spy.mockRestore();
  resetOrphanSweepForTests();
  Object.defineProperty((jest.requireMock("expo-file-system") as { Directory: { prototype: object } }).Directory.prototype, "exists", { configurable: true, get: () => { throw new Error("no cache"); } });
  expect(() => sweepOrphanRecordings()).not.toThrow();
});
