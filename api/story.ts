import { GoogleGenAI } from '@google/genai';

type ChatTurn = {
  role: 'user' | 'assistant' | 'system' | 'story';
  content: string;
};

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(500).json({ error: 'Missing GEMINI_API_KEY on server' });
  }

  try {
    const { messages, prompt } = (req.body ?? {}) as {
      messages?: ChatTurn[];
      prompt?: string;
    };

    const history: ChatTurn[] = Array.isArray(messages)
      ? messages.slice(-16)
      : prompt
        ? [{ role: 'user', content: String(prompt) }]
        : [];

    if (history.length === 0) {
      return res.status(400).json({ error: 'No messages provided' });
    }

    const contents = history.map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }],
    }));

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents,
      config: {
  systemInstruction:
    'You are the narrator for "50 Shades Your Way", an interactive choose-your-own-direction story. Keep replies vivid, engaging, and concise (2-4 short paragraphs). Never end with "To be continued..." or wrap up the scene. Always end every reply with a direct question presenting 2 clear choices for the user\'s next move.',
  maxOutputTokens: 500,
},

    });

    const reply = response.text?.trim();
    if (!reply) {
      return res.status(502).json({ error: 'Empty response from AI' });
    }

    return res.status(200).json({ reply });
  } catch (err) {
    console.error('Story generation error:', err);
    return res.status(500).json({ error: 'Failed to generate story reply' });
  }
}
