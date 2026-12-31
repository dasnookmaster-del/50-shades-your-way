import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';

export const config = {
  api: {
    bodyParser: false, // Required so Stripe can verify the raw request signature
  },
};

function getStripeClient(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error('Missing STRIPE_SECRET_KEY environment variable');
  }
  return new Stripe(secretKey);
}

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  // Server-only Supabase client (bypasses RLS)
  return createClient(url, serviceRoleKey);
}

async function readRawBody(req: VercelRequest): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];

    req.on('data', (chunk: unknown) => {
      if (typeof chunk === 'string') {
        chunks.push(Buffer.from(chunk, 'utf8'));
      } else if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk);
      } else if (chunk instanceof Uint8Array) {
        chunks.push(Buffer.from(chunk));
      } else {
        chunks.push(Buffer.from(chunk as ArrayLike<number>));
      }
    });

    req.on('end', () => {
      resolve(Buffer.concat(chunks as unknown as Uint8Array[]));
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

function getPeriodEndIso(sub: Stripe.Subscription): string | null {
  const firstItem = sub.items?.data?.[0] as
    | (Stripe.SubscriptionItem & { current_period_end?: number | null })
    | undefined;
  const subAny = sub as Stripe.Subscription & {
    current_period_end?: number | null;
  };
  const unixSeconds =
    firstItem?.current_period_end ?? subAny.current_period_end ?? null;

  return typeof unixSeconds === 'number'
    ? new Date(unixSeconds * 1000).toISOString()
    : null;
}

async function upsertSubscription(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  sub: Stripe.Subscription,
  userIdOverride?: string
) {
  let userId = userIdOverride || sub.metadata?.user_id;

  const customerId =
    typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;

  // Fallback: look up user_id by stripe_customer_id if metadata wasn't attached
  if (!userId && customerId) {
    const { data: existing, error: lookupError } = await supabase
      .from('subscriptions')
      .select('user_id')
      .eq('stripe_customer_id', customerId)
      .limit(1)
      .maybeSingle();

    if (lookupError) throw lookupError;
    userId = existing?.user_id;
  }

  if (!userId) {
    console.warn(
      `Skipping subscription upsert for ${sub.id}: no user_id found (likely a synthetic test event).`
    );
    return;
  }

  const priceId = sub.items?.data?.[0]?.price?.id ?? null;

  const { error } = await supabase.from('subscriptions').upsert(
    {
      id: sub.id,
      user_id: userId,
      stripe_customer_id: customerId ?? null,
      status: sub.status,
      price_id: priceId,
      current_period_end: getPeriodEndIso(sub),
      cancel_at_period_end: sub.cancel_at_period_end,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  if (error) throw error;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const sig = req.headers['stripe-signature'];
  if (!sig || typeof sig !== 'string') {
    return res.status(400).json({ error: 'Missing stripe-signature header' });
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return res.status(500).json({ error: 'Missing STRIPE_WEBHOOK_SECRET' });
  }

  let stripe: Stripe;
  let supabase: ReturnType<typeof getSupabaseAdmin>;
  try {
    stripe = getStripeClient();
    supabase = getSupabaseAdmin();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Server config error';
    return res.status(500).json({ error: message });
  }

  let event: Stripe.Event;
  try {
    const rawBody = await readRawBody(req);
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid signature';
    return res.status(400).json({ error: `Webhook Error: ${message}` });
  }

  // Idempotency check using your existing billing_events table
  const { error: eventError } = await supabase.from('billing_events').insert({
    provider_event_id: event.id,
    event_type: event.type,
    processed_at: new Date().toISOString(),
  });

  if (eventError) {
    // 23505 = unique_violation (Stripe retried an event we already processed)
    if (eventError.code === '23505') {
      return res.status(200).json({ received: true, duplicate: true });
    }
    return res.status(500).json({ error: eventError.message });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const userId = session.client_reference_id || session.metadata?.user_id;

        if (session.mode === 'subscription' && session.subscription) {
          const subscriptionId =
            typeof session.subscription === 'string'
              ? session.subscription
              : session.subscription.id;
          const sub = await stripe.subscriptions.retrieve(subscriptionId);
          await upsertSubscription(supabase, sub, userId || undefined);
        }
        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        await upsertSubscription(supabase, sub);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice & {
          subscription?: string | { id: string } | null;
          parent?: {
            subscription_details?: {
              subscription?: string | { id: string } | null;
            };
          };
        };

        const parentSub = invoice.parent?.subscription_details?.subscription;
        const subId =
          typeof parentSub === 'string'
            ? parentSub
            : parentSub?.id ??
              (typeof invoice.subscription === 'string'
                ? invoice.subscription
                : invoice.subscription?.id);

        if (subId) {
          const sub = await stripe.subscriptions.retrieve(subId);
          await upsertSubscription(supabase, sub);
        }
        break;
      }

      default:
        break;
    }

    return res.status(200).json({ received: true });
  } catch (err: unknown) {
    console.error('Stripe webhook handler error:', err);
    const message = err instanceof Error ? err.message : 'Webhook handler failed';
    return res.status(500).json({ error: message });
  }
}
