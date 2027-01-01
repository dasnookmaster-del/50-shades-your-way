import { useState, useRef, useEffect, type FormEvent } from 'react';
import { supabase } from '../src/supabaseClient';

// Shape of each chat message in the story
interface Message {
  id: string;
  sender: 'user' | 'story';
  text: string;
  timestamp: string;
}

const formatTime = (isoOrDate?: string) => {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export default function StoryChat() {
  // Starter welcome message
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome-1',
      sender: 'story',
      text: 'Welcome to 50 Shades Your Way. Set the scene or type your first move below to begin the story...',
      timestamp: formatTime(),
    },
  ]);

  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [storyId, setStoryId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll to newest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Load (or create) a story and load its messages from Supabase
  useEffect(() => {
    let isMounted = true;

    const loadStoryAndMessages = async () => {
      try {
        setStatusError(null);

        // 1. Reuse an existing story or create a starter row
        let activeStoryId: string | null = null;

        const { data: existingStories, error: storyFetchErr } = await supabase
          .from('stories')
          .select('id')
          .limit(1);

        if (storyFetchErr) {
          console.error('Error loading stories:', storyFetchErr.message);
          if (isMounted) setStatusError(`Story load error: ${storyFetchErr.message}`);
          return;
        }

        if (existingStories && existingStories.length > 0) {
          activeStoryId = existingStories[0].id;
        } else {
          const { data: createdStory, error: storyCreateErr } = await supabase
            .from('stories')
            .insert([{ title: 'Default Story' }])
            .select('id')
            .single();

          if (storyCreateErr) {
            console.error('Error creating story:', storyCreateErr.message);
            if (isMounted) setStatusError(`Story create error: ${storyCreateErr.message}`);
            return;
          }
          activeStoryId = createdStory.id;
        }

        if (!isMounted || !activeStoryId) return;
        setStoryId(activeStoryId);

        // 2. Load messages for this story
        const { data, error } = await supabase
          .from('messages')
          .select('id, story_id, role, content, created_at')
          .eq('story_id', activeStoryId)
          .order('created_at', { ascending: true });

        if (error) {
          console.error('Error loading messages:', error.message);
          if (isMounted) setStatusError(`Messages load error: ${error.message}`);
          return;
        }

        if (isMounted && data && data.length > 0) {
          setMessages(
            data.map((row) => ({
              id: row.id,
              sender: row.role === 'user' ? 'user' : 'story',
              text: row.content ?? '',
              timestamp: formatTime(row.created_at),
            }))
          );
        }
      } catch (err) {
        console.error('Unexpected error loading story/messages:', err);
        if (isMounted) setStatusError('Unexpected error loading chat history.');
      }
    };

    loadStoryAndMessages();

    return () => {
      isMounted = false;
    };
  }, []);

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || isSending) return;

    if (!storyId) {
      setStatusError('No story ready yet. Try refreshing the page.');
      return;
    }

    setIsSending(true);
    setStatusError(null);
    setInputText('');

    // 1. Get the signed-in user's session token
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      setStatusError('Please sign in to continue your story.');
      setInputText(trimmed);
      setIsSending(false);
      return;
    }

    // 2. Save user message to Supabase
    const { data: savedUser, error: userErr } = await supabase
      .from('messages')
      .insert([{ story_id: storyId, role: 'user', content: trimmed }])
      .select('id, role, content, created_at')
      .single();

    if (userErr || !savedUser) {
      console.error('Error saving user message:', userErr?.message);
      setStatusError(`Could not save message: ${userErr?.message ?? 'Unknown error'}`);
      setInputText(trimmed);
      setIsSending(false);
      return;
    }

    setMessages((prev) => [
      ...prev,
      {
        id: savedUser.id,
        sender: 'user',
        text: savedUser.content,
        timestamp: formatTime(savedUser.created_at),
      },
    ]);

    // 3. Generate AI story reply from /api/story
    const historyForApi = [
      ...messages.map((m) => ({
        role: m.sender === 'user' ? 'user' : 'model',
        content: m.text,
      })),
      { role: 'user', content: trimmed },
    ].slice(-16);

    const storyRes = await fetch('/api/story', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        storyId,
        messages: historyForApi,
      }),
    });

    if (!storyRes.ok) {
      const errBody = await storyRes.json().catch(() => ({}));
      console.error('Error generating story reply:', errBody);
      setStatusError(errBody.error || errBody.message || 'Could not generate story reply.');
      setIsSending(false);
      return;
    }

    const { reply } = await storyRes.json();

    // Save story reply to Supabase
    const { data: savedStory, error: storyErr } = await supabase
      .from('messages')
      .insert([{ story_id: storyId, role: 'story', content: reply }])
      .select('id, role, content, created_at')
      .single();

    if (storyErr || !savedStory) {
      console.error('Error saving story reply:', storyErr?.message);
      setStatusError(`Could not save reply: ${storyErr?.message ?? 'Unknown error'}`);
      setIsSending(false);
      return;
    }

    setMessages((prev) => [
      ...prev,
      {
        id: savedStory.id,
        sender: 'story',
        text: savedStory.content,
        timestamp: formatTime(savedStory.created_at),
      },
    ]);

    setIsSending(false);
  };

  return (
    <div className="flex flex-col h-full max-w-3xl mx-auto p-4 gap-4">
      {statusError && (
        <div className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {statusError}
        </div>
      )}

      <div className="flex-1 overflow-y-auto space-y-3 pr-1">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col max-w-[80%] rounded-lg px-4 py-2.5 ${
              msg.sender === 'user'
                ? 'self-end bg-purple-600 text-white'
                : 'self-start bg-zinc-800 text-zinc-100'
            }`}
          >
            <div className="text-sm whitespace-pre-wrap">{msg.text}</div>
            <div className="text-[11px] opacity-70 mt-1 self-end">{msg.timestamp}</div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSendMessage} className="flex gap-2">
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder={storyId ? 'Type your next move...' : 'Connecting to story...'}
          disabled={isSending || !storyId}
          className="flex-1 rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-white focus:outline-none focus:border-purple-500"
        />
        <button
          type="submit"
          disabled={isSending || !storyId || !inputText.trim()}
          className="rounded-lg bg-purple-600 px-4 py-2 font-medium text-white disabled:opacity-50"
        >
          {isSending ? 'Saving...' : 'Send'}
        </button>
      </form>
    </div>
  );
}
