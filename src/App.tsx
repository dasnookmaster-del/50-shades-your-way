import { useState, useEffect, type FormEvent } from 'react';
import StoryChat from '../components/StoryChat';
import { UpgradeButton } from './components/UpgradeButton.tsx';
import { supabase } from './supabaseClient';

export function App() {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Check if a user is already signed in and listen for sign-in / sign-out changes
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUserEmail(session?.user?.email ?? null);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user?.email ?? null);
    });

    return () => subscription.unsubscribe();
  }, []);

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthMessage(null);
    setIsLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      setAuthError(error.message);
    } else {
      setEmail('');
      setPassword('');
    }
    setIsLoading(false);
  };

  const handleSignUp = async () => {
    setAuthError(null);
    setAuthMessage(null);
    setIsLoading(true);

    const { error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
    });

    if (error) {
      setAuthError(error.message);
    } else {
      setAuthMessage('Account created! Check your email to confirm (or try signing in).');
    }
    setIsLoading(false);
  };

  const handleSignOut = async () => {
    setAuthError(null);
    setAuthMessage(null);
    await supabase.auth.signOut();
  };

  return (
    <div>
      {/* Top bar: Auth on the left, Upgrade on the right */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '12px',
          borderBottom: '1px solid #27272a',
        }}
      >
        <div>
          {userEmail ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px' }}>
              <span style={{ color: '#e4e4e7' }}>Signed in as {userEmail}</span>
              <button
                type="button"
                onClick={handleSignOut}
                style={{
                  background: '#27272a',
                  color: '#fff',
                  border: '1px solid #3f3f46',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  cursor: 'pointer',
                }}
              >
                Sign Out
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSignIn}
              style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}
            >
              <input
                type="email"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                style={{
                  background: '#18181b',
                  color: '#fff',
                  border: '1px solid #3f3f46',
                  borderRadius: '6px',
                  padding: '6px 10px',
                }}
              />
              <input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                style={{
                  background: '#18181b',
                  color: '#fff',
                  border: '1px solid #3f3f46',
                  borderRadius: '6px',
                  padding: '6px 10px',
                }}
              />
              <button
                type="submit"
                disabled={isLoading}
                style={{
                  background: '#7c3aed',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  cursor: 'pointer',
                }}
              >
                {isLoading ? '...' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={handleSignUp}
                disabled={isLoading || !email || !password}
                style={{
                  background: '#27272a',
                  color: '#fff',
                  border: '1px solid #3f3f46',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  cursor: 'pointer',
                }}
              >
                Sign Up
              </button>
            </form>
          )}
          {authError && (
            <div style={{ color: '#f87171', fontSize: '12px', marginTop: '6px' }}>{authError}</div>
          )}
          {authMessage && (
            <div style={{ color: '#4ade80', fontSize: '12px', marginTop: '6px' }}>
              {authMessage}
            </div>
          )}
        </div>

        <UpgradeButton />
      </div>

      <StoryChat />
    </div>
  );
}

export default App;
