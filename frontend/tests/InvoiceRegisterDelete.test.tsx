import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";

import { InvoiceRegister, type InvoiceRegisterRow } from "../src/components/InvoiceRegister";

afterEach(cleanup);

vi.mock("../src/auth/AuthContext", () => ({ useAuth: () => ({ token: "t", user: { roles: [{ name: "SUPER-ADMIN" }] } }) }));
vi.mock("../src/api/contracts", () => ({ listProjects: vi.fn().mockResolvedValue([]) }));

const row = (id: string, number: string, status: string): InvoiceRegisterRow => ({ id, number, date: "2026-12-01", scope: "RAILWAY", status, total: "100.00", project_id: "p", customer: "Cust" });

test("only a cancelled invoice can be deleted, and deleted ones are listed separately", async () => {
  const run = vi.fn().mockResolvedValue({});
  const remove = { run, loadDeleted: vi.fn().mockResolvedValue([{ ...row("d", "INV-000009", "CANCELLED"), deleted_at: "2026-12-29T10:00:00Z", delete_reason: "Raised by mistake" }]) };
  render(<MemoryRouter><InvoiceRegister title="Tax Invoice Register" noun="tax invoice" detailPath="/tax-invoices" referenceLabel="LOA" load={async () => [row("a", "INV-000001", "CANCELLED"), row("b", "INV-000002", "DRAFT")]} remove={remove} /></MemoryRouter>);
  expect(await screen.findByText("INV-000001")).toBeInTheDocument();
  const buttons = screen.getAllByRole("button", { name: "Delete" });
  expect(buttons[0]).toBeEnabled();
  expect(buttons[1]).toBeDisabled();
  expect(screen.getByText("Raised by mistake")).toBeInTheDocument();
  fireEvent.click(buttons[0]);
  fireEvent.change(await screen.findByLabelText("Cancellation reason"), { target: { value: "Raised by mistake" } });
  fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));
  await waitFor(() => expect(run).toHaveBeenCalled());
  expect(run.mock.calls[0][1].number).toBe("INV-000001");
});
