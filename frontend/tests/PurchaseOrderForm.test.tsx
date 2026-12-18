import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

afterEach(cleanup);
import { PurchaseOrderForm } from "../src/components/PurchaseOrderForm";

vi.mock("../src/auth/AuthContext", () => ({ useAuth: () => ({ token: "t" }) }));
vi.mock("../src/api/masterData", () => ({ createMasterData: vi.fn().mockResolvedValue({ id: "new-ship" }) }));
vi.mock("../src/api/procurement", () => ({ getCommitments: vi.fn().mockResolvedValue([]) }));

const rec = (id: string, data: Record<string, unknown>) => ({ id, data }) as never;
const lookups = {
  vendors: [rec("v1", { legal_name: "Cygnus Microsystems Pvt Ltd", email: "hary@cygnusmicro.com" })],
  organizations: [rec("o1", { legal_name: "World Communication" })],
  addresses: [rec("a1", { address_type: "BILL_TO", line1: "Girls School Road", city: "Katihar" }), rec("a2", { address_type: "SHIP_TO", line1: "Girls School Road", city: "Katihar" })],
  units: [rec("u1", { name: "Pairs" })], paymentTerms: [], termsVersions: [],
  projects: [{ id: "p1", code: "KIR", name: "Katihar work" }] as never, loas: [],
};

test("builds a multi-item PO payload with free-text model, delivery terms and notes", async () => {
  const onCreate = vi.fn().mockResolvedValue(undefined);
  render(<PurchaseOrderForm lookups={lookups} onCreate={onCreate} />);
  fireEvent.change(screen.getByRole("combobox", { name: "Vendor" }), { target: { value: "v1" } });
  expect(screen.getByText("hary@cygnusmicro.com")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "PO project" }), { target: { value: "p1" } });
  fireEvent.change(screen.getByLabelText("Description 1"), { target: { value: "CYGNUS 845P converter" } });
  fireEvent.change(screen.getByLabelText("Model 1"), { target: { value: "CYGNUS 845P" } });
  fireEvent.change(screen.getByLabelText("Quantity 1"), { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("Rate 1"), { target: { value: "102000" } });
  expect(screen.getAllByText("₹7,14,000.00").length).toBeGreaterThan(0);
  expect(screen.getByText("₹8,42,520.00")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Courier charges"), { target: { value: "1000" } });
  expect(screen.getByText("₹8,43,700.00")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Courier charges"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "+ Add item" }));
  expect(screen.getByLabelText("Description 2")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Remove item 2" }));
  fireEvent.change(document.querySelector("[name=delivery_terms]")!, { target: { value: "Ex-Works" } });
  fireEvent.change(document.querySelector("[name=special_instructions]")!, { target: { value: "RITES fee borne by WC" } });
  fireEvent.submit(screen.getByRole("form", { name: "New purchase order" }));
  await waitFor(() => expect(onCreate).toHaveBeenCalled());
  const payload = onCreate.mock.calls[0][0];
  expect(payload).toMatchObject({ vendor_party_id: "v1", project_id: "p1", tax_mode: "INTER_STATE", delivery_terms: "Ex-Works", special_instructions: "RITES fee borne by WC" });
  expect(payload.lines).toHaveLength(1);
  expect(payload.lines[0]).toMatchObject({ model_number: "CYGNUS 845P", ordered_quantity: "7", unit_rate: "102000", igst_percent: "18", cgst_percent: "0" });
});

test("adds a new ship-to address for this LOA and uses it on the PO", async () => {
  const { createMasterData } = await import("../src/api/masterData");
  const onAddressAdded = vi.fn().mockResolvedValue(undefined);
  render(<PurchaseOrderForm lookups={lookups} onCreate={vi.fn()} onAddressAdded={onAddressAdded} />);
  fireEvent.click(screen.getByRole("button", { name: "+ Add a new ship-to address" }));
  fireEvent.click(screen.getByRole("button", { name: "Save and use this address" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Enter a name");
  fireEvent.change(screen.getByLabelText("Ship-to site name"), { target: { value: "CKP store" } });
  fireEvent.change(screen.getByLabelText("Ship-to address line 1"), { target: { value: "Station Road" } });
  fireEvent.change(screen.getByLabelText("Ship-to city"), { target: { value: "Chakradharpur" } });
  fireEvent.change(screen.getByLabelText("Ship-to state"), { target: { value: "Jharkhand" } });
  fireEvent.change(screen.getByLabelText("Ship-to PIN"), { target: { value: "833102" } });
  fireEvent.click(screen.getByRole("button", { name: "Save and use this address" }));
  await waitFor(() => expect(onAddressAdded).toHaveBeenCalled());
  expect(createMasterData).toHaveBeenCalledWith("t", "organization-addresses", expect.objectContaining({ organization_id: "o1", address_type: "SHIP_TO", label: "CKP store", postal_code: "833102" }));
});

test("keeps everything typed when saving the PO fails", async () => {
  const onCreate = vi.fn().mockResolvedValue(false);
  render(<PurchaseOrderForm lookups={lookups} onCreate={onCreate} />);
  fireEvent.change(screen.getByRole("combobox", { name: "Vendor" }), { target: { value: "v1" } });
  fireEvent.change(screen.getByLabelText("Description 1"), { target: { value: "Kept description" } });
  fireEvent.submit(screen.getByRole("form", { name: "New purchase order" }));
  await waitFor(() => expect(onCreate).toHaveBeenCalled());
  expect(screen.getByLabelText("Description 1")).toHaveValue("Kept description");
  expect(screen.getByRole("combobox", { name: "Vendor" })).toHaveValue("v1");
});

test("LOA items show their names and picking one fills the description and unit", async () => {
  const { getCommitments } = await import("../src/api/procurement");
  vi.mocked(getCommitments).mockResolvedValueOnce([
    { contractual_item_id: "i1", origin: "ORIGINAL_LOA", item_number: "1", description: "Signal cable 6 core", unit_id: "u2", approved_quantity: "100", committed_quantity: "0", remaining_quantity: "100" },
  ] as never);
  const withUnits = { ...lookups, units: [rec("u1", { name: "Pairs" }), rec("u2", { name: "Metres" })], loas: [{ id: "l1", project_id: "p1", loa_number: "LOA/1" }] as never };
  render(<PurchaseOrderForm lookups={withUnits} onCreate={vi.fn()} />);
  fireEvent.change(screen.getByRole("combobox", { name: "PO project" }), { target: { value: "p1" } });
  fireEvent.change(screen.getByRole("combobox", { name: "PO LOA" }), { target: { value: "l1" } });
  const select = await screen.findByLabelText("LOA item 1");
  expect(await screen.findByRole("option", { name: /Signal cable 6 core \(remaining 100 of 100\)/ })).toBeInTheDocument();
  fireEvent.change(select, { target: { value: "ORIGINAL_LOA:i1" } });
  expect(screen.getByLabelText("Description 1")).toHaveValue("Signal cable 6 core");
  expect(screen.getByLabelText("UOM 1")).toHaveValue("u2");
});
