import { render, screen } from "@testing-library/react-native";
import { EnvironmentRibbon } from "./EnvironmentRibbon";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }) }));

describe("EnvironmentRibbon", () => {
  it("marks every test build, without taking touches", async () => {
    for (const appEnv of ["staging", "internal"] as const) {
      const view = await render(<EnvironmentRibbon appEnv={appEnv} />);
      expect(screen.getByText("PRUEBAS")).toBeTruthy();
      expect(screen.getByTestId("environment-ribbon").props.pointerEvents).toBe("none");
      expect(screen.getByLabelText(/No es la app pública/)).toBeTruthy();
      view.unmount();
    }
  });

  it("shows nothing in the public app or in development", async () => {
    for (const appEnv of ["production", "development"] as const) {
      const view = await render(<EnvironmentRibbon appEnv={appEnv} />);
      expect(screen.queryByTestId("environment-ribbon")).toBeNull();
      view.unmount();
    }
  });
});
