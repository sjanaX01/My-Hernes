'use client';

import React, { useState } from 'react';
import {
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  Volume2,
  Upload,
  MoreHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const INITIAL_MESSAGES = [
  {
    id: 'msg-1',
    role: 'user',
    content: 'hi',
  },
  {
    id: 'msg-2',
    role: 'assistant',
    content: 'Hi! What would you like to learn or work on today?',
  },
  {
    id: 'msg-3',
    role: 'user',
    content: 'how are you',
  },
  {
    id: 'msg-4',
    role: 'assistant',
    content: "I'm doing well, thanks for asking! How are you doing today?",
  },
];

interface ChatMessageProps {
    id: string,
    role: string,
    content: string
}

export default function ChatSection({ messages: propMessages }) {
  const [messages, setMessages] = useState(propMessages || INITIAL_MESSAGES);
  const [copiedId, setCopiedId] = useState(null);
  const [feedback, setFeedback] = useState({});
  const [speakingId, setSpeakingId] = useState(null);
  const [sharedId, setSharedId] = useState(null);

  const copyText = (id, text) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
    } catch (e) {
      // Fallback handled
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const toggleFeedback = (id) => {
    setFeedback((prev) => ({
      ...prev,
      [id]: prev[id] === 'liked' ? 'disliked' : prev[id] === 'disliked' ? null : 'liked',
    }));
  };

  const toggleSpeak = (id) => {
    setSpeakingId((prev) => (prev === id ? null : id));
  };

  const handleShare = (id, text) => {
    copyText(id, text);
    setSharedId(id);
    setTimeout(() => setSharedId(null), 1800);
  };

  const handleDeleteMessage = (id) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
  };

  const displayMessages = propMessages || messages;

  return (
    <div className="max-w-4xl mx-auto h-full p-4 bg-[#0d0d0d] text-neutral-100 overflow-y-auto scrollbar-none [&::-webkit-scrollbar]:hidden">
      <div className="mx-auto flex flex-col gap-8">
        {displayMessages.map((msg) => {
          const isUser = msg.role === 'user';

          if (isUser) {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[75%] rounded-2xl bg-[#212121] px-4 py-2.5 text-[15px] leading-relaxed text-neutral-100">
                  {msg.content}
                </div>
              </div>
            );
          }

          return (
            <div key={msg.id} className="flex flex-col items-start gap-2.5">
              {/* AI Message Text */}
              <div className="max-w-full text-[15px] leading-relaxed text-neutral-100">
                {msg.content}
              </div>

              {/* AI Message Action Icons */}
              <div className="flex items-center gap-0.5 text-neutral-400">
                {/* Copy Button */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => copyText(msg.id, msg.content)}
                  className="h-8 w-8 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
                  aria-label="Copy response"
                >
                  {copiedId === msg.id ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </Button>

                {/* Thumbs Up / Down Toggle Button */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => toggleFeedback(msg.id)}
                  className={`h-8 w-8 rounded-lg hover:bg-neutral-800 ${
                    feedback[msg.id] === 'liked'
                      ? 'text-emerald-400'
                      : feedback[msg.id] === 'disliked'
                      ? 'text-red-400'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                  aria-label="Rate response"
                >
                  {feedback[msg.id] === 'disliked' ? (
                    <ThumbsDown className="h-4 w-4" />
                  ) : (
                    <ThumbsUp className="h-4 w-4" />
                  )}
                </Button>

                {/* Read Aloud / Audio Button */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => toggleSpeak(msg.id)}
                  className={`h-8 w-8 rounded-lg hover:bg-neutral-800 ${
                    speakingId === msg.id
                      ? 'text-sky-400'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                  aria-label="Read aloud"
                >
                  <Volume2 className="h-4 w-4" />
                </Button>

                {/* Share Button */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => handleShare(msg.id, msg.content)}
                  className={`h-8 w-8 rounded-lg hover:bg-neutral-800 ${
                    sharedId === msg.id
                      ? 'text-emerald-400'
                      : 'text-neutral-400 hover:text-neutral-200'
                  }`}
                  aria-label="Share response"
                >
                  <Upload className="h-4 w-4" />
                </Button>

                {/* More Options Dropdown */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
                      aria-label="More options"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    className="border-neutral-800 bg-[#1f1f1f] text-neutral-200"
                  >
                    <DropdownMenuItem
                      onClick={() => copyText(msg.id, msg.content)}
                      className="cursor-pointer focus:bg-neutral-800 focus:text-white"
                    >
                      Copy text
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleDeleteMessage(msg.id)}
                      className="cursor-pointer text-red-400 focus:bg-neutral-800 focus:text-red-300"
                    >
                      Hide response
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}