import type { VercelRequest, VercelResponse } from '@vercel/node';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';

export const config = {
  api: {
    bodyParser: false, // Required so Stripe can verify the raw request signature
  },
};

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

// Server-only Supabase client (bypasses RLS)
const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function readRawBody(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

function getPeriodEndIso(sub: Stripe.Subscription): string | null {
  const firstItem = sub.items?.data?.[0] as
    | (Stripe.SubscriptionItem & { current_period_end?: number | null })
    | undefined;
  const subAny = sub as Stripe.Subscription & { current_period_end?: number | null };
  const unixSeconds = firstItem?.current_period_end ?? subAny.current_period_end ?? null;
  return typeof unixSeconds === 'number'
    ? new Date(unixSeconds * 1000).toISOString()
    : null;
}

async function upsertSubscription(
  sub: Stripe.Subscription,
  userIdOverride?: string
) {
  let userId = userIdOverride || sub.metadata?.user_id;

  // Fallback: look up user_id by stripe_customer_id if metadata wasn't attached
  const customerId =
    typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;

  if (!userId && customerId) {
    const { data: existing } = await supabase
      .from('subscriptions')
      .select('user_id')
      .eq('stripe_customer_id', customerId)
      .limit(1)
      .maybeSingle();
    userId = existing?.user_id;
  }

  if (!userId) {
    throw new Error(`No user_id found for subscription ${sub.id}`);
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

  let event: Stripe.Event;
  try {
    const rawBody = await readRawBody(req);
    event = stripe.webhooks.constructEvent(
      rawBody,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET!
    );
  } catch (err: any) {
    return res.status(400).json({ error: `Webhook Error: ${err.message}` });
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
          await upsertSubscription(sub, userId || undefined);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription;
        await upsertSubscription(sub);
        break;
      }
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice & {
          subscription?: string | { id: string } | null;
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
          await upsertSubscription(sub);
        }
        break;
      }
      default:
        break;
    }

    return res.status(200).json({ received: true });
  } catch (err: any) {
    console.error('Stripe webhook handler error:', err);
    return res.status(500).json({ error: err.message });
  }
}
