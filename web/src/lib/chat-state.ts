import type { ChatMessage, MessagePart, StreamEvent } from "./api";

/** Applies events by message ID; each tool round remains a separate message. */
export function applyChatEvent(messages: ChatMessage[], event: StreamEvent): ChatMessage[] {
  if (event.type === "message_start") {
    if (messages.some(message => message.id === event.data.message_id)) return messages;
    return [...messages, {
      id: event.data.message_id, role: "assistant", content: "", parts: [],
      provider_id: event.data.provider_id, model: event.data.model,
    }];
  }
  if (event.type === "message_complete") {
    return messages.map(message => message.id === event.data.message.id ? event.data.message : message);
  }
  if (event.type !== "text_delta" && event.type !== "reasoning_delta" && event.type !== "tool_start" && event.type !== "tool_end") return messages;
  return messages.map(message => {
    if (message.id !== event.data.message_id) return message;
    const parts = [...message.parts];
    if (event.type === "text_delta" || event.type === "reasoning_delta") {
      const type = event.type === "text_delta" ? "text" : "reasoning";
      const last = parts.at(-1);
      if (last?.type === type) parts[parts.length - 1] = { type, text: last.text + event.data.text };
      else parts.push({ type, text: event.data.text });
      return { ...message, parts, content: message.content + (type === "text" ? event.data.text : "") };
    }
    if (event.type === "tool_start") {
      parts.push({ type: "tool", id: event.data.id, name: event.data.name, args: event.data.args, output: null, status: "running" });
    } else if (event.type === "tool_end") {
      const data = event.data;
      return { ...message, parts: parts.map((part): MessagePart => part.type === "tool" && part.id === data.id
        ? { ...part, output: data.output, status: data.is_error ? "error" : "done" } : part) };
    }
    return { ...message, parts };
  });
}
