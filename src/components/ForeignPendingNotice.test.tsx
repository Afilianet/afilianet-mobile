import { render, screen } from "@testing-library/react-native";
import { ForeignPendingNotice } from "./ForeignPendingNotice";

jest.mock("../services/foreignPending", () => ({
  ...jest.requireActual("../services/foreignPending"),
  countForeignPending: jest.fn(),
}));

describe("ForeignPendingNotice", () => {
  it("says how many records of each kind the test version left, and nothing about anyone", async () => {
    await render(<ForeignPendingNotice load={async () => ({ assisted: 2, surveyResponses: 1, surveyDrafts: 0 })} />);
    expect(await screen.findByText("Hay registros pendientes de la versión de pruebas")).toBeTruthy();
    expect(screen.getByText("Este teléfono guarda 2 registros asistidos y 1 respuesta de encuesta de la versión de pruebas de Afilianet. Esta app no los envía ni los borra.")).toBeTruthy();
    expect(screen.getByText(/avisa a quien coordina tus pruebas/)).toBeTruthy();
    // No action: nothing here sends, moves or deletes them.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing when there is nothing from another server, or the count fails", async () => {
    const empty = await render(<ForeignPendingNotice load={async () => ({ assisted: 0, surveyResponses: 0, surveyDrafts: 0 })} />);
    expect(screen.queryByTestId("foreign-pending-notice")).toBeNull();
    empty.unmount();
    await render(<ForeignPendingNotice load={() => Promise.reject(new Error("keystore"))} />);
    expect(screen.queryByTestId("foreign-pending-notice")).toBeNull();
  });
});
