import { Navigate, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "./AuthContext";

export function ProtectedRoute({ requiredRole }: { requiredRole?: "SUPER-ADMIN" | "ADMIN" }) {
  const { isLoading, user, token, connectionLost, retry } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <p className="p-8">Loading authentication state…</p>;
  }
  if (!user && token && connectionLost) {
    return <p className="p-8" role="alert">Cannot reach the server right now. Your session is still valid. <button type="button" className="button-primary" onClick={retry}>Try again</button></p>;
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  if (user.must_change_password && location.pathname !== "/profile") {
    return <Navigate to="/profile" replace />;
  }
  if (requiredRole && !user.roles.some((role) => role.name === requiredRole)) {
    return <Navigate to="/forbidden" replace />;
  }
  return <Outlet />;
}
