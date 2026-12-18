import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";

import { ProtectedRoute } from "../src/auth/ProtectedRoute";

afterEach(cleanup);
const state = { isLoading: false, user: null as unknown, token: "t", connectionLost: true, retry: vi.fn() };
vi.mock("../src/auth/AuthContext", () => ({ useAuth: () => state }));

function show() {
  render(<MemoryRouter initialEntries={["/x"]}><Routes><Route element={<ProtectedRoute />}><Route path="/x" element={<p>page</p>} /></Route><Route path="/login" element={<p>sign in</p>} /></Routes></MemoryRouter>);
}

test("a server outage keeps the session and offers a retry instead of the sign-in page", () => {
  state.connectionLost = true;
  show();
  expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach the server");
  expect(screen.queryByText("sign in")).toBeNull();
});

test("a missing session still goes to sign-in", () => {
  state.connectionLost = false; state.token = null as never;
  show();
  expect(screen.getByText("sign in")).toBeInTheDocument();
});
