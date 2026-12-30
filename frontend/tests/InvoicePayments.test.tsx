import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { InvoicePayments } from "../src/components/InvoicePayments";

afterEach(cleanup);

const record = vi.fn().mockResolvedValue({ receipt_number: "RCT-000009", status: "CONFIRMED" });
vi.mock("../src/api/payments", () => ({
  getInvoicePosition: vi.fn().mockResolvedValue({ tax_invoice_id: "i", invoice_total: "1000.00", received_amount: "400.00", deducted_amount: "0.00", outstanding_amount: "600.00", payment_status: "PARTIALLY_PAID" }),
  getInvoicePayments: vi.fn().mockResolvedValue([{ payment_id: "p1", receipt_number: "RCT-000001", receipt_date: "2026-08-01", payment_status: "CONFIRMED", allocated_amount: "400.00", deducted_amount: "0.00", deduction_note: null }]),
  recordInvoicePayment: (...args: unknown[]) => record(...args),
  paymentAction: vi.fn(),
}));

test("shows the balance and records a payment in one step", async () => {
  render(<InvoicePayments token="t" invoiceId="i" superAdmin />);
  expect(await screen.findByText("RCT-000001")).toBeInTheDocument();
  expect(screen.getByText("₹600.00")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Reference/), { target: { value: "UTR-1" } });
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  await waitFor(() => expect(record).toHaveBeenCalled());
  expect(record.mock.calls[0][2]).toMatchObject({ payment_mode: "NEFT", transaction_reference: "UTR-1", amount_received: undefined });
  expect(await screen.findByText(/recorded and confirmed/)).toBeInTheDocument();
});

test("tells an ADMIN the payment waits for confirmation", async () => {
  record.mockResolvedValueOnce({ receipt_number: "RCT-000010", status: "DRAFT" });
  render(<InvoicePayments token="t" invoiceId="i" superAdmin={false} />);
  fireEvent.change(await screen.findByLabelText(/Reference/), { target: { value: "UTR-2" } });
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  expect(await screen.findByText(/saved as a draft/)).toBeInTheDocument();
  expect(screen.getByText(/a SUPER-ADMIN confirms it/)).toBeInTheDocument();
});

test("closing the invoice shows what Railways deducted and sends the flag", async () => {
  render(<InvoicePayments token="t" invoiceId="i" superAdmin />);
  fireEvent.change(await screen.findByLabelText(/Amount received in bank/), { target: { value: "450.00" } });
  fireEvent.click(screen.getByLabelText(/Customer deducted the rest/));
  expect(screen.getByText(/Deducted by the customer: ₹150.00/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/What was deducted/), { target: { value: "TDS and GST TDS" } });
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  await waitFor(() => expect(record.mock.calls.at(-1)?.[2]).toMatchObject({ close_invoice: true }));
  expect(record.mock.calls.at(-1)?.[2]).toMatchObject({ amount_received: "450.00", close_invoice: true, deduction_note: "TDS and GST TDS" });
});
