import { useState } from 'react';
import { startCheckout } from '../lib/checkout';

export function UpgradeButton() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUpgrade = async () => {
    setError(null);
    setLoading(true);
    try {
      await startCheckout();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Could not start checkout.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
      <button
        type="button"
        onClick={handleUpgrade}
        disabled={loading}
        style={{
          backgroundColor: '#7c3aed',
          color: '#ffffff',
          padding: '8px 16px',
          borderRadius: '8px',
          border: 'none',
          fontWeight: 600,
          cursor: loading ? 'not-allowed' : 'pointer',
          opacity: loading ? 0.7 : 1,
        }}
      >
        {loading ? 'Redirecting to Stripe...' : 'Upgrade'}
      </button>
      {error && (
        <span role="alert" style={{ color: '#f87171', fontSize: '12px' }}>
          {error}
        </span>
      )}
    </div>
  );
}
