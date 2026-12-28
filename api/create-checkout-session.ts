import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';

// Initialize Stripe with your secret key from Vercel environment variables
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

// Server-only Supabase client (bypasses RLS to verify tokens and read subscription records)
const supabaseAdmin = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Serverless API route to create a Stripe Checkout Session for a subscription.
 * Requires a valid Supabase JWT in the Authorization: Bearer <token> header.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // 1. Authenticate the user via Supabase JWT
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : null;

    if (!token) {
      return res.status(401).json({ error: 'Missing or invalid Authorization token' });
    }

    const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    // 2. Resolve the Stripe Price ID (accepts optional body.priceId or falls back to env var)
    const { priceId } = (req.body ?? {}) as { priceId?: string };
    const selectedPriceId = priceId || process.env.STRIPE_PRICE_ID;

    if (!selectedPriceId) {
      return res.status(400).json({ error: 'Missing Stripe priceId configuration' });
    }

    // 3. Check if this user already has a Stripe customer ID in Supabase
    const { data: existingSub } = await supabaseAdmin
      .from('subscriptions')
      .select('stripe_customer_id')
      .eq('user_id', user.id)
      .not('stripe_customer_id', 'is', null)
      .limit(1)
      .maybeSingle();

    let customerId = existingSub?.stripe_customer_id || undefined;

    // 4. Determine the app's base URL for success/cancel redirects
    const origin =
      req.headers.origin ||
      (req.headers.host ? `https://${req.headers.host}` : process.env.NEXT_PUBLIC_APP_URL) ||
      'https://50-shades-your-way.vercel.app';

    // 5. Create the Stripe Checkout Session
    // Passes user.id in client_reference_id AND metadata so api/stripe-webhook.ts can link it
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      customer: customerId,
      customer_email: customerId ? undefined : user.email,
      line_items: [
        {
          price: selectedPriceId,
          quantity: 1,
        },
      ],
      client_reference_id: user.id,
      metadata: {
        user_id: user.id,
      },
      subscription_data: {
        metadata: {
          user_id: user.id,
        },
      },
      success_url: `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/?checkout=cancelled`,
    });

    return res.status(200).json({ url: session.url, id: session.id });
  } catch (err: any) {
    console.error('Stripe checkout session error:', err);
    return res.status(500).json({
      error: err?.message || 'Failed to create checkout session',
    });
  }
}
