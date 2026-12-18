import { apiRequest, type User } from "./client";

type UserListResponse = { items: User[]; offset: number; limit: number };

/** Every user: pages of 100 are read until a short page comes back (the API default is 50). */
export async function listUsers(token: string): Promise<UserListResponse> {
  const size = 100;
  const items: User[] = [];
  for (;;) {
    const page = await apiRequest<UserListResponse>(`/users?limit=${size}&offset=${items.length}`, { token });
    items.push(...page.items);
    if (page.items.length < size) break;
  }
  return { items, offset: 0, limit: items.length };
}

export function createUser(
  token: string,
  input: { display_name: string; email: string; password: string; role_name: "SUPER-ADMIN" | "ADMIN"; is_active: boolean },
): Promise<User> {
  return apiRequest<User>("/users", { method: "POST", token, body: JSON.stringify(input) });
}

export function setUserActive(token: string, userId: string, isActive: boolean): Promise<User> {
  return apiRequest<User>(`/users/${userId}/active`, {
    method: "PATCH",
    token,
    body: JSON.stringify({ is_active: isActive }),
  });
}

export function assignUserRole(
  token: string,
  userId: string,
  roleName: "SUPER-ADMIN" | "ADMIN",
): Promise<User> {
  return apiRequest<User>(`/users/${userId}/role`, {
    method: "PUT",
    token,
    body: JSON.stringify({ role_name: roleName }),
  });
}

export function resetUserPassword(token: string,userId: string,newPassword: string,reason: string): Promise<void> {
  return apiRequest<void>(`/users/${userId}/password`, {
    method: "PUT",
    token,
    body: JSON.stringify({ new_password: newPassword, reason }),
  });
}
