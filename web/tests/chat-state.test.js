import { expect, test } from "bun:test";
import { applyChatEvent } from "../src/lib/chat-state";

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
