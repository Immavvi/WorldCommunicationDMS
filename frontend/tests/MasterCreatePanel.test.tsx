import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { createMasterData, createTermsVersion, type MasterRecord } from "../src/api/masterData";
import { MasterCreatePanel } from "../src/components/MasterCreatePanel";

vi.mock("../src/api/masterData", () => ({
  createMasterData: vi.fn().mockResolvedValue({ id: "new-1" }),
  createTermsVersion: vi.fn().mockResolvedValue({}),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const record = (id: string, data: Record<string, unknown>): MasterRecord => ({ id, resource: "x", data, is_active: true, created_at: "", updated_at: "" });
const submit = () => fireEvent.submit(screen.getByRole("button", { name: "Create" }).closest("form")!);
const base = { token: "t", categories: [] as MasterRecord[], units: [] as MasterRecord[], hsnCodes: [] as MasterRecord[], onCreated: vi.fn() };

test("a standard GST unit fills the unit form and is saved with its decimals", async () => {
  render(<MasterCreatePanel {...base} resource="units" />);
  fireEvent.change(screen.getByLabelText("Standard unit"), { target: { value: "MTR" } });
  expect(screen.getByLabelText("Name")).toHaveValue("Meters");
  submit();
  await waitFor(() => expect(createMasterData).toHaveBeenCalledWith("t", "units", { code: "MTR", name: "Meters", symbol: "MTR", decimal_places: 2 }));
});

test("HSN must be 4, 6 or 8 digits", async () => {
  render(<MasterCreatePanel {...base} resource="hsn-codes" />);
  fireEvent.change(screen.getByLabelText("HSN code"), { target: { value: "851" } });
  fireEvent.change(screen.getByLabelText("Description of goods"), { target: { value: "Telephone sets" } });
  submit();
  expect(await screen.findByRole("alert")).toHaveTextContent("4, 6 or 8 digits");
  fireEvent.change(screen.getByLabelText("HSN code"), { target: { value: "8517" } });
  submit();
  await waitFor(() => expect(createMasterData).toHaveBeenCalledWith("t", "hsn-codes", { code: "8517", description: "Telephone sets" }));
});

test("a common payment term pre-fills due days", async () => {
  render(<MasterCreatePanel {...base} resource="payment-terms" />);
  fireEvent.change(screen.getByLabelText("Common terms"), { target: { value: "NET30" } });
  expect(screen.getByLabelText("Due days after invoice date")).toHaveValue(30);
  submit();
  await waitFor(() => expect(createMasterData).toHaveBeenCalledWith("t", "payment-terms", expect.objectContaining({ code: "NET30", due_days: 30 })));
});

test("terms and conditions are saved as a set plus its first version", async () => {
  render(<MasterCreatePanel {...base} resource="terms-condition-sets" />);
  fireEvent.change(screen.getByLabelText("Code"), { target: { value: "std-sales" } });
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Standard sales terms" } });
  fireEvent.change(screen.getByLabelText("Terms & conditions"), { target: { value: "1. Prices exclude GST." } });
  submit();
  await waitFor(() => expect(createTermsVersion).toHaveBeenCalledWith("t", "new-1", "1. Prices exclude GST.", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)));
  expect(createMasterData).toHaveBeenCalledWith("t", "terms-condition-sets", { code: "STD-SALES", name: "Standard sales terms", context: "GENERAL" });
});

test("a product needs an existing category and unit", () => {
  render(<MasterCreatePanel {...base} resource="products" />);
  expect(screen.getByText(/Add a Product Category and a Unit first/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  cleanup();
  render(<MasterCreatePanel {...base} resource="products" categories={[record("c1", { name: "Cables" })]} units={[record("u1", { name: "Meters", code: "MTR" })]} />);
  expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
});

test("a suggested product category fills the form and hides categories that already exist", async () => {
  render(<MasterCreatePanel {...base} resource="product-categories" categories={[record("c1", { code: "NET-ROUTER", name: "Routers" })]} />);
  expect(screen.queryByRole("option", { name: "Routers" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Suggested category"), { target: { value: "NET-SWITCH" } });
  expect(screen.getByLabelText("Name")).toHaveValue("Network Switches");
  submit();
  await waitFor(() => expect(createMasterData).toHaveBeenCalledWith("t", "product-categories", expect.objectContaining({ code: "NET-SWITCH", name: "Network Switches" })));
});

test("the HDPE duct and GPON categories are suggested separately", () => {
  render(<MasterCreatePanel {...base} resource="product-categories" />);
  expect(screen.getByRole("option", { name: "HDPE Telecom Duct" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "GPON Equipment" })).toBeInTheDocument();
});

test("choosing the duct category offers duct types, and GPON offers OLT, ONT and PON", async () => {
  const categories = [record("c-duct", { code: "TEL-DUCT", name: "HDPE Telecom Duct" }), record("c-gpon", { code: "NET-GPON", name: "GPON Equipment" })];
  render(<MasterCreatePanel {...base} resource="products" categories={categories} units={[record("u1", { name: "Metre", code: "MTR" })]} />);
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "c-duct" } });
  expect(screen.getByRole("option", { name: "PLB HDPE Telecom Duct 40/33 mm" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "DWC HDPE Duct (Double Wall Corrugated)" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "GPON ONT (Optical Network Terminal)" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Product type in this category"), { target: { value: "DUCT-PLB-40" } });
  expect(screen.getByLabelText("Code")).toHaveValue("DUCT-PLB-40");
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "c-gpon" } });
  expect(screen.getByRole("option", { name: "GPON OLT (Optical Line Terminal)" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "GPON ONT (Optical Network Terminal)" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "PON Splitter 1:32" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Product type in this category"), { target: { value: "GPON-ONT" } });
  expect(screen.getByLabelText("Stock tracking")).toHaveValue("SERIALIZED");
});

test("splitters include 1:4 and FDMS offers 6 to 48 port types", () => {
  const categories = [record("c-gpon", { code: "NET-GPON", name: "GPON Equipment" }), record("c-fdms", { code: "PAS-FDMS", name: "FDMS / LIU / Fibre Termination" })];
  render(<MasterCreatePanel {...base} resource="products" categories={categories} units={[record("u1", { name: "Numbers", code: "NOS" })]} />);
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "c-gpon" } });
  expect(screen.getByRole("option", { name: "PON Splitter 1:4" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "PON Splitter 1:8" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Category"), { target: { value: "c-fdms" } });
  for (const ports of [6, 8, 12, 24, 48]) expect(screen.getByRole("option", { name: `FDMS ${ports} Port` })).toBeInTheDocument();
});
