import React, { useState, useRef, useEffect } from 'react';
import { supabase } from '../src/supabaseClient';

// Shape of each chat message in the story
interface Message {
  id: string;
  sender: 'user' | 'story';
  text: string;
  timestamp: string;
}

export default function StoryChat() {
  // Starter welcome message
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome-1',
      sender: 'story',
      text: 'Welcome to 50 Shades Your Way. Set the scene or type your first move below to begin the story...',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Load saved messages from Supabase when the app opens
  useEffect(() => {
    const loadMessages = async () => {
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .order('created_at', { ascending: true });

        if (error) {
          console.error('Error loading messages:', error.message);
          return;
        }

        if (data && data.length > 0) {
          setMessages(
            data.map((row: any) => ({
              id: String(row.id),
              sender: row.sender,
              text: row.text,
              timestamp: new Date(row.created_at).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              }),
            }))
          );
        }
      } catch (err) {
        console.error('Unexpected error loading messages:', err);
      }
    };

    loadMessages();
  }, []);

  // Automatically scroll to the newest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Handles sending a new message
  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || isSending) return;

    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // 1. Add the user's message to the chat
    const userMessage: Message = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: trimmed,
      timestamp: now,
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputText('');
    setIsSending(true);

    // Save the user's message to Supabase
    supabase
      .from('messages')
      .insert([{ sender: 'user', text: trimmed }])
      .then(({ error }) => {
        if (error) console.error('Error saving user message:', error.message);
      });

    // 2. Temporary story reply (ready to connect to AI next)
    setTimeout(() => {
      try {
        const replyText = `You wrote: "${trimmed}" — Saved to Supabase!`;
        const storyReply: Message = {
          id: `story-${Date.now()}`,
          sender: 'story',
          text: replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        setMessages((prev) => [...prev, storyReply]);

        // Save the story reply to Supabase
        supabase
          .from('messages')
          .insert([{ sender: 'story', text: replyText }])
          .then(({ error }) => {
            if (error) console.error('Error saving story reply:', error.message);
          });
      } catch (err) {
        console.error('Error generating story reply:', err);
      } finally {
        setIsSending(false);
      }
    }, 600);
  };

  return (
    <div className="flex flex-col h-screen bg-neutral-950 text-neutral-100">
      {/* Header */}
      <header className="px-6 py-4 border-b border-neutral-800 bg-neutral-900/80 backdrop-blur flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-wide text-white">
            50 Shades Your Way
          </h1>
          <p className="text-xs text-neutral-400">Interactive Story Chat</p>
        </div>
        <span className="text-xs px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
          Live
        </span>
      </header>

      {/* Messages Area */}
      <main className="flex-1 overflow-y-auto px-4 py-6 space-y-4">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${
              msg.sender === 'user' ? 'items-end' : 'items-start'
            }`}
          >
            <div
              className={`max-w-[80%] sm:max-w-[65%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-md ${
                msg.sender === 'user'
                  ? 'bg-rose-600 text-white rounded-br-sm'
                  : 'bg-neutral-800 text-neutral-100 border border-neutral-700 rounded-bl-sm'
              }`}
            >
              {msg.text}
            </div>
            <span className="text-[10px] text-neutral-500 mt-1 px-1">
              {msg.timestamp}
            </span>
          </div>
        ))}
        <div ref={bottomRef} />
      </main>

      {/* Message Input Bar */}
      <form
        onSubmit={handleSendMessage}
        className="p-4 border-t border-neutral-800 bg-neutral-900 flex items-center gap-3"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Type your next line in the story..."
          className="flex-1 rounded-xl bg-neutral-800 border border-neutral-700 px-4 py-3 text-sm text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
        />
        <button
          type="submit"
          disabled={isSending || !inputText.trim()}
          className="px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium text-white transition"
        >
          Send
        </button>
      </form>
    </div>
  );
}
