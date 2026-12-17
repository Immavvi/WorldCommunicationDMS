import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { createMasterData } from "../src/api/masterData";
import { PartyCreateForm } from "../src/components/PartyCreateForm";

const states = [["10", "Bihar"], ["19", "West Bengal"], ["27", "Maharashtra"]].map(([code, name]) => ({ id: code, resource: "gst-states", data: { code, name }, is_active: true, created_at: "", updated_at: "" }));
vi.mock("../src/api/masterData", () => ({ createMasterData: vi.fn().mockResolvedValue({ id: "party-1" }), listMasterData: vi.fn().mockImplementation(async () => ({ items: states, total: states.length, offset: 0, limit: 100 })) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const submit = () => fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

test("creates the party, its registered address and GSTIN registration, filling state and PAN from the GSTIN", async () => {
  const onCreated = vi.fn();
  render(<PartyCreateForm token="t" canRecordGstin onCreated={onCreated} />);
  await screen.findByRole("option", { name: "West Bengal" });
  fireEvent.click(screen.getByLabelText("Vendor"));
  fill("Legal name", "Acme Telecom Pvt Ltd");
  fill("GSTIN", "19ABCDE1234F1Z5");
  expect(screen.getByLabelText("PAN")).toHaveValue("ABCDE1234F");
  expect(screen.getByLabelText("State")).toHaveValue("19");
  fill("Address line 1", "12 Park Street");
  fill("City", "Kolkata");
  fill("PIN code", "700016");
  fill("Phone", "9000000000");
  submit();
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith("Acme Telecom Pvt Ltd was added."));
  const calls = vi.mocked(createMasterData).mock.calls;
  expect(calls.map((call) => call[1])).toEqual(["parties", "party-addresses", "gst-registrations"]);
  expect(calls[0][2]).toMatchObject({ code: "ATPL", legal_name: "Acme Telecom Pvt Ltd", roles: ["VENDOR"], pan: "ABCDE1234F" });
  expect(calls[1][2]).toMatchObject({ party_id: "party-1", state: "West Bengal", state_code: "19", city: "Kolkata" });
  expect(calls[2][2]).toMatchObject({ gstin: "19ABCDE1234F1Z5" });
});

test("rejects a malformed GSTIN and a missing party type before saving", async () => {
  render(<PartyCreateForm token="t" canRecordGstin onCreated={vi.fn()} />);
  fill("Legal name", "Acme");
  submit();
  expect(await screen.findByRole("alert")).toHaveTextContent("Select at least one type");
  fireEvent.click(screen.getByLabelText("Customer"));
  fill("GSTIN", "BADGSTIN");
  fill("State", "19");
  fill("Address line 1", "x"); fill("City", "x"); fill("PIN code", "1");
  submit();
  expect(await screen.findByRole("alert")).toHaveTextContent("GSTIN must be 15 characters");
  expect(createMasterData).not.toHaveBeenCalled();
});
