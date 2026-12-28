import type { VercelRequest, VercelResponse } from '@vercel/node';
import { GoogleGenAI } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });

// Server-only Supabase client (bypasses RLS for entitlement checks & ledger updates)
const supabaseAdmin = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const SYSTEM_INSTRUCTION = [
  'You are the interactive narrator for "50 Shades Your Way".',
  'Continue the story naturally based on the scene metadata and recent turns.',
  'Never write "To be continued..." or any variation of it.',
  'Always end your response with exactly two clear, actionable choices for what happens next.',
].join(' ');

interface HistoryTurn {
  role: 'user' | 'model';
  content: string;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // 1. Verify Supabase JWT from Authorization header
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

  const {
    storyId,
    prompt,
    history = [],
  }: {
    storyId?: string;
    prompt?: string;
    history?: HistoryTurn[];
  } = req.body ?? {};

  const trimmedPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (!trimmedPrompt) {
    return res.status(400).json({ error: 'Prompt is required' });
  }
  if (trimmedPrompt.length > 2000) {
    return res.status(400).json({ error: 'Prompt is too long (max 2000 characters)' });
  }

  // 2. Verify story ownership if storyId is supplied
  let storyContext = '';
  if (storyId) {
    const { data: story, error: storyError } = await supabaseAdmin
      .from('stories')
      .select('id, user_id, title, tone, pov, intensity')
      .eq('id', storyId)
      .maybeSingle();

    if (storyError) {
      return res.status(500).json({ error: storyError.message });
    }
    if (!story || story.user_id !== user.id) {
      return res.status(403).json({ error: 'Forbidden: story does not belong to user' });
    }

    storyContext = `Story: "${story.title}" | Tone: ${story.tone} | POV: ${story.pov} | Intensity: ${story.intensity}`;
  }

  // 3. Check entitlements: active/trialing subscription first, then credit_balances
  const { data: activeSub } = await supabaseAdmin
    .from('subscriptions')
    .select('id, status, current_period_end')
    .eq('user_id', user.id)
    .in('status', ['active', 'trialing'])
    .order('current_period_end', { ascending: false })
    .limit(1)
    .maybeSingle();

  const hasActiveSubscription =
    Boolean(activeSub) &&
    (!activeSub!.current_period_end ||
      new Date(activeSub!.current_period_end).getTime() > Date.now());

  let usedCredit = false;
  const turnKey = `turn_${crypto.randomUUID()}`;

  if (!hasActiveSubscription) {
    const { data: balanceRow } = await supabaseAdmin
      .from('credit_balances')
      .select('balance')
      .eq('user_id', user.id)
      .maybeSingle();

    const currentBalance = balanceRow?.balance ?? 0;
    if (currentBalance <= 0) {
      return res.status(402).json({
        error: 'Payment required',
        code: 'PAYWALL_REQUIRED',
        message: 'An active subscription or available credits are required to continue.',
      });
    }

    // Deduct 1 credit atomically-ish via optimistic check on current balance
    const nextBalance = currentBalance - 1;
    const { data: updatedBalance, error: deductError } = await supabaseAdmin
      .from('credit_balances')
      .update({
        balance: nextBalance,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', user.id)
      .eq('balance', currentBalance)
      .select('balance')
      .maybeSingle();

    if (deductError || !updatedBalance) {
      return res.status(409).json({ error: 'Credit balance changed; please retry' });
    }

    usedCredit = true;
    await supabaseAdmin.from('credit_ledger').insert({
      user_id: user.id,
      delta: -1,
      reason: 'story_turn',
      idempotency_key: turnKey,
    });
  }

  // 4. Cap history & call Gemini
  const safeHistory = Array.isArray(history) ? history.slice(-12) : [];
  const contents = [
    ...safeHistory.map((turn) => ({
      role: turn.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(turn.content ?? '').slice(0, 4000) }],
    })),
    {
      role: 'user',
      parts: [
        {
          text: storyContext ? `${storyContext}\n\nUser action: ${trimmedPrompt}` : trimmedPrompt,
        },
      ],
    },
  ];

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
      },
    });

    const text = response.text ?? '';

    return res.status(200).json({
      reply: text,
      access: hasActiveSubscription ? 'subscription' : 'credits',
      usedCredit,
    });
  } catch (err: any) {
    // Refund the deducted credit if Gemini failed before returning a turn
    if (usedCredit) {
      const { data: latest } = await supabaseAdmin
        .from('credit_balances')
        .select('balance')
        .eq('user_id', user.id)
        .maybeSingle();

      if (latest) {
        await supabaseAdmin
          .from('credit_balances')
          .update({
            balance: latest.balance + 1,
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', user.id);
      }

      await supabaseAdmin.from('credit_ledger').insert({
        user_id: user.id,
        delta: 1,
        reason: 'story_turn_refund',
        idempotency_key: `${turnKey}_refund`,
      });
    }

    console.error('Gemini story error:', err);
    return res.status(500).json({ error: 'Failed to generate story turn' });
  }
}
