import { expect, test } from "bun:test";
import { applyChatEvent, applyLiveChatEvent, groupChatMessages, mergeSavedTurn, replyActivity, savedFinalReply } from "../src/lib/chat-state";

test("tool failures stay visible alongside reasoning and the streamed reply", () => {
  const message_id = "assistant";
  const events = [
    { type: "message_start", data: { message_id, model: "test", provider_id: "fixture" } },
    { type: "reasoning_delta", data: { message_id, text: "Checking" } },
    { type: "tool_start", data: { message_id, id: "a", name: "files", args: {} } },
    { type: "tool_end", data: { message_id, id: "a", name: "files", output: "Permission denied.", is_error: true } },
    { type: "text_delta", data: { message_id, text: "Unable to read the file." } },
  ];
  const [message] = events.reduce(applyChatEvent, []);
  expect(message.parts.map(part => part.type)).toEqual(["reasoning", "tool", "text"]);
  expect(message.parts[1].status).toBe("error");
  expect(message.content).toBe("Unable to read the file.");
});

test("a tool round and the answer share one reply with actions only on the saved final message", () => {
  const user = { id: "user", role: "user", content: "Look it up", parts: [{ type: "text", text: "Look it up" }] };
  const toolRound = {
    id: "checking", role: "assistant", content: "I’ll check.", parts: [
      { type: "text", text: "I’ll check." },
      { type: "tool", id: "lookup", name: "lookup", args: {}, status: "done", output: "found" },
    ],
  };
  const final = { id: "answer", role: "assistant", content: "Found it.", parts: [{ type: "text", text: "Found it." }] };
  const start = message_id => ({ type: "message_start", data: { message_id, model: "test", provider_id: "fixture" } });
  const complete = message => ({ type: "message_complete", data: { message } });
  const checking = [start(toolRound.id), complete(toolRound)].reduce(applyLiveChatEvent, {
    messages: [user], activeMessageId: null,
  });
  expect(checking.activeMessageId).toBeNull();
  expect(savedFinalReply(groupChatMessages(checking.messages)[1].rounds, false)).toBeNull();

  const writing = applyLiveChatEvent(checking, start(final.id));
  expect(writing.activeMessageId).toBe(final.id);
  const ready = applyLiveChatEvent(writing, complete(final));
  const liveRows = groupChatMessages(ready.messages);
  expect(liveRows.map(row => row.id)).toEqual([user.id, toolRound.id]);
  expect(savedFinalReply(liveRows[1].rounds, true)).toBeNull();

  const savedRows = groupChatMessages(mergeSavedTurn([user], ready.messages));
  expect(savedRows).toEqual(liveRows);
  expect(savedRows[1].rounds.map(round => round.id)).toEqual([toolRound.id, final.id]);
  expect(savedFinalReply(savedRows[1].rounds, false)).toBe(final);
});

test("activity keeps tool rounds and removes only the saved final answer text", () => {
  const toolRound = { id: "search", parts: [
    { type: "text", text: "I’ll look it up." },
    { type: "tool", id: "search-1", name: "web_search_tool", status: "done" },
  ] };
  const finalReasoning = { type: "reasoning", text: "The relevant source confirms the answer." };
  const final = { id: "reply", parts: [finalReasoning, { type: "text", text: "Here is the answer." }] };
  const rounds = [toolRound, final];

  expect(replyActivity(rounds, null)).toEqual(rounds);
  expect(replyActivity(rounds, final)).toEqual([toolRound, { ...final, parts: [finalReasoning] }]);
  expect(replyActivity([final], final)[0].parts).toEqual([finalReasoning]);

  const plainReply = { id: "plain", parts: [{ type: "text", text: "Hello!" }] };
  expect(replyActivity([plainReply], plainReply)).toEqual([]);
});
