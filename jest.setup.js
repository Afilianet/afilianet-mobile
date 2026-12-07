/* global jest */
// The keyboard library is native; its own Jest mock renders plain views.
jest.mock("react-native-keyboard-controller", () => require("react-native-keyboard-controller/jest"));
// AsyncStorage is native too; screens that cache public data (e.g. the SMS notice) use its official in-memory mock.
jest.mock("@react-native-async-storage/async-storage", () => require("@react-native-async-storage/async-storage/jest/async-storage-mock"));
