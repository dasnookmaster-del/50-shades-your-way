import { supabase } from '../supabaseClient';


/**
 * Calls /api/create-checkout-session with the current user's Supabase JWT
 * and redirects the browser to the Stripe Checkout URL.
 */
export async function startCheckout(priceId?: string): Promise<void> {
  // 1. Get the currently signed-in user's session token
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();

  if (sessionError || !session?.access_token) {
    throw new Error('Please sign in before upgrading.');
  }

  // 2. Request a Stripe Checkout Session from our serverless route
  const response = await fetch('/api/create-checkout-session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(priceId ? { priceId } : {}),
  });

  const data = await response.json();

  if (!response.ok || !data?.url) {
    throw new Error(data?.error || 'Unable to start checkout session.');
  }

  // 3. Redirect the user to Stripe Checkout
  window.location.href = data.url;
}
