import React, { useState } from 'react';
import { User } from './types.ts';
import { SovereignAuthScreen } from './components/SovereignAuthScreen.tsx';
import { DespachoWorkspace } from './components/DespachoWorkspace.tsx';

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      const saved = localStorage.getItem('sgd_aragua_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const handleLoginSuccess = (user: User) => {
    try {
      localStorage.setItem('sgd_aragua_user', JSON.stringify(user));
    } catch {}
    setCurrentUser(user);
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem('sgd_aragua_user');
    } catch {}
    setCurrentUser(null);
  };

  return (
    <div className="min-h-screen">
      {!currentUser ? (
        <SovereignAuthScreen onLoginSuccess={handleLoginSuccess} />
      ) : (
        <DespachoWorkspace
          currentUser={currentUser}
          onLogout={handleLogout}
        />
      )}
    </div>
  );
}
