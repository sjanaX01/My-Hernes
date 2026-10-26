'use client';

import React, { useState, useRef } from 'react';
import { Paperclip, Mic, ArrowUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type ChatInputProps = {
  onSend?: (payload: { text: string; model: string; mode: string; attachment: string | null }) => void;
  disabled?: boolean;
};

export default function ChatInputSection({ onSend, disabled = false }: ChatInputProps) {
  const [message, setMessage] = useState('');
//   { To do update this section, that section should be dynamic}
  const [model, setModel] = useState('nemotron-3.5-30b');       // This model section should be dynamic 
  const [mode, setMode] = useState('default');         
           // All so this section
  const [attachment, setAttachment] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const fileInputRef = useRef(null);

  const handleSend = () => {
    const trimmed = message.trim();
    if (!trimmed && !attachment) return;

    if (onSend) {
      onSend({ text: trimmed, model, mode, attachment });
    }

    setMessage('');
    setAttachment(null);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      setAttachment(file.name);
    }
    e.target.value = '';
  };

  return (
    <div className="w-full max-w-4xl mx-auto p-4 bg-[#0d0d0d]">
      <div className="rounded-[24px] bg-[#282726] border border-neutral-800/80 p-4 shadow-lg transition-colors focus-within:border-neutral-700">
        {/* Optional Attachment Pill */}
        {attachment && (
          <div className="mb-2 inline-flex items-center gap-2 rounded-lg bg-neutral-700/60 px-3 py-1 text-xs text-neutral-200">
            <Paperclip className="h-3.5 w-3.5 text-neutral-400" />
            <span className="max-w-xs truncate">{attachment}</span>
            <button
              type="button"
              onClick={() => setAttachment(null)}
              className="text-neutral-400 hover:text-white"
              aria-label="Remove attachment"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Top Input Row */}
        <Textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Message Assistant (Enter to send)"
          rows={1}
          className="min-h-10 max-h-40 w-full resize-none border-0 bg-transparent p-0 text-base text-neutral-200 placeholder:text-neutral-400 focus-visible:ring-0 focus-visible:ring-offset-0 shadow-none"
        />

        {/* Bottom Action Toolbar */}
        <div className="mt-3 flex items-center justify-between gap-2">
          {/* Left: Attach File Button */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              onChange={handleFileChange}
              className="hidden"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => fileInputRef.current?.click()}
              className="h-9 w-9 rounded-full text-neutral-400 hover:bg-neutral-700/50 hover:text-neutral-200"
              aria-label="Attach file"
            >
              <Paperclip className="h-5 w-5 -rotate-45" />
            </Button>
          </div>

          {/* Right: Model Select, Mode Select, Mic & Send Button */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Model Selector */}
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger
                aria-label="Select model"
                className="h-8 w-auto gap-1.5 border-0 bg-transparent px-2.5 text-sm font-normal text-neutral-300 shadow-none hover:bg-neutral-700/50 hover:text-neutral-100 focus:ring-0"
              >
                <SelectValue placeholder="Select model" />
              </SelectTrigger>
              <SelectContent className="border-neutral-800 bg-[#282726] text-neutral-200">
                <SelectItem value="nemotron-3.5-30b">
                  Nemotron 3.5 Lightning 30B
                </SelectItem>
                <SelectItem value="gpt-4o">GPT-4o</SelectItem>
                <SelectItem value="claude-3.5-sonnet">
                  Claude 3.5 Sonnet
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Preset / Mode Selector */}
            <Select value={mode} onValueChange={setMode}>
              <SelectTrigger
                aria-label="Select mode"
                className="h-8 w-auto gap-1.5 border-0 bg-transparent px-2.5 text-sm font-normal text-neutral-300 shadow-none hover:bg-neutral-700/50 hover:text-neutral-100 focus:ring-0"
              >
                <SelectValue placeholder="Default" />
              </SelectTrigger>
              <SelectContent className="border-neutral-800 bg-[#282726] text-neutral-200">
                <SelectItem value="default">Default</SelectItem>
                <SelectItem value="reasoning">Reasoning</SelectItem>
                <SelectItem value="concise">Concise</SelectItem>
              </SelectContent>
            </Select>

            {/* Voice Input Button */}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setIsRecording(!isRecording)}
              className={`h-9 w-9 rounded-full transition-colors ${
                isRecording
                  ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                  : 'text-neutral-400 hover:bg-neutral-700/50 hover:text-neutral-200'
              }`}
              aria-label="Voice input"
            >
              <Mic className="h-5 w-5" />
            </Button>

            {/* Circular Send Button */}
            <Button
              type="button"
              size="icon"
              onClick={handleSend}
              disabled={disabled || (!message.trim() && !attachment)}
              className="h-10 w-10 rounded-full bg-[#444342] text-neutral-200 hover:bg-[#555453] disabled:opacity-50"
              aria-label="Send message"
            >
              <ArrowUp className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
