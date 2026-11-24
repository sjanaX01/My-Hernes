import type { ChatMessage, MessagePart, StreamEvent } from "./api";

export type LiveChatTurn = { messages: ChatMessage[]; activeMessageId: string | null };

export type ChatRow =
  | { kind: "user"; id: string; message: ChatMessage }
  | { kind: "reply"; id: string; rounds: ChatMessage[] };

export function groupChatMessages(messages: ChatMessage[]): ChatRow[] {
  const rows: ChatRow[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      rows.push({ kind: "user", id: message.id, message });
      continue;
    }
    const previous = rows.at(-1);
    if (previous?.kind === "reply") previous.rounds.push(message);
    else rows.push({ kind: "reply", id: message.id, rounds: [message] });
  }
  return rows;
}

export function savedFinalReply(rounds: ChatMessage[], pending: boolean): ChatMessage | null {
  const last = rounds.at(-1);
  if (pending || !last?.content.trim() || last.parts.some(part => part.type === "tool")) return null;
  return last;
}

export function replyActivity(rounds: ChatMessage[], final: ChatMessage | null): ChatMessage[] {
  return rounds.flatMap(round => {
    const parts = round === final ? round.parts.filter(part => part.type !== "text") : round.parts;
    if (!parts.length) return [];
    return [parts === round.parts ? round : { ...round, parts }];
  });
}

export function applyLiveChatEvent(turn: LiveChatTurn, event: StreamEvent): LiveChatTurn {
  const messages = applyChatEvent(turn.messages, event);
  let { activeMessageId } = turn;
  if (event.type === "message_start") activeMessageId = event.data.message_id;
  if (event.type === "message_complete" && activeMessageId === event.data.message.id) activeMessageId = null;
  return messages !== turn.messages || activeMessageId !== turn.activeMessageId ? { messages, activeMessageId } : turn;
}

/** A replay can include message IDs already recovered from saved history. */
export function mergeSavedTurn(history: ChatMessage[], turn: ChatMessage[]): ChatMessage[] {
  const messages = new Map(history.map(message => [message.id, message]));
  for (const message of turn) messages.set(message.id, message);
  return Array.from(messages.values());
}

/** Apply provider-round events to the current turn. */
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
