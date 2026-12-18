import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { getCurrentUser, login as loginRequest } from "../api/auth";
import { ApiError, type User } from "../api/client";
import { onSessionExpired } from "../api/notify";

const tokenStorageKey = "wcdms.access-token";
export const sessionNoticeKey = "wcdms.session-notice";

type AuthContextValue = {
  isLoading: boolean;
  token: string | null;
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  connectionLost: boolean;
  retry: () => void;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(tokenStorageKey));
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [connectionLost, setConnectionLost] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setConnectionLost(false); setIsLoading(true); setAttempt((n) => n + 1); }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem(tokenStorageKey);
    setToken(null);
    setUser(null);
  }, []);

  // Any 401 from the API means the token ended: go back to sign-in and say why.
  useEffect(() => onSessionExpired(() => {
    if (!sessionStorage.getItem(tokenStorageKey)) return;
    sessionStorage.setItem(sessionNoticeKey, "Your session ended. Please sign in again to continue.");
    logout();
  }), [logout]);

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }
    void getCurrentUser(token)
      .then(setUser)
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) {
          logout();
        } else {
          // a server that cannot be reached is not the same as "signed out": keep the session
          setConnectionLost(true);
        }
      })
      .finally(() => setIsLoading(false));
  }, [logout, token, attempt]);

  const login = useCallback(async (email: string, password: string) => {
    const response = await loginRequest(email, password);
    sessionStorage.setItem(tokenStorageKey, response.access_token);
    setToken(response.access_token);
    setUser(response.user);
  }, []);

  const value = useMemo(
    () => ({ isLoading, token, user, login, logout, connectionLost, retry }),
    [isLoading, token, user, login, logout, connectionLost, retry],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return context;
}
