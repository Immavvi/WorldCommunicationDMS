import { expect, test } from "vitest";

import { describeWrite } from "../src/api/notify";

const id = "cf224fec-2778-4458-950a-39032b1122bb";

test("creating a draft document says it was saved as a draft, with its number", () => {
  expect(describeWrite("POST", "/tax-invoices/railway", { status: "DRAFT", invoice_number: "INV-000001" })).toBe("Tax invoice INV-000001 saved as draft");
  expect(describeWrite("POST", "/quotations", { status: "DRAFT" })).toBe("Quotation saved as draft");
});

test("other writes say saved, updated or deleted", () => {
  expect(describeWrite("POST", "/master-data/railway-authorities", {})).toBe("Railway authority saved");
  expect(describeWrite("POST", `/loas/${id}/items`, {})).toBe("Item saved");
  expect(describeWrite("PATCH", `/loas/${id}`, {})).toBe("LOA updated");
  expect(describeWrite("DELETE", `/master-data/railway-authority-addresses/${id}`, undefined)).toBe("Railway authority address deleted");
  expect(describeWrite("POST", `/purchase-orders/${id}/actions`, { status: "SUBMITTED", po_number: "PO-7" })).toBe("Purchase order PO-7 updated — Submitted");
});

test("reads and sign-in calls show no pop-up", () => {
  expect(describeWrite("GET", "/tax-invoices", [])).toBeNull();
  expect(describeWrite("POST", "/auth/login", {})).toBeNull();
});
