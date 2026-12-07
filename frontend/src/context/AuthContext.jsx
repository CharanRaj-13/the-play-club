import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';
const AuthContext = createContext(null);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); const [loading, setLoading] = useState(true);
  useEffect(() => { api.get('/auth/me').then(r => setUser(r.data.user)).catch(async () => { try { const r = await api.post('/auth/refresh'); setUser(r.data.user); } catch {} }).finally(() => setLoading(false)); const expired = () => setUser(null); window.addEventListener('playclub:session-expired', expired); return () => window.removeEventListener('playclub:session-expired', expired); }, []);
  const login = async credentials => { const { data } = await api.post('/auth/login', credentials); setUser(data.user); return data.user; };
  const logout = async () => { try { await api.post('/auth/logout'); } finally { setUser(null); } };
  return <AuthContext.Provider value={{ user, loading, login, logout, setUser }}>{children}</AuthContext.Provider>;
}
export const useAuth = () => useContext(AuthContext);
