import { expect, test } from "bun:test";
import { terminalResult } from "../src/lib/terminal-output";

test("terminal output keeps tabs, blank lines, and Unicode without escape sequences", () => {
  const value = "exit_code: 2\r\ncwd: D:\\work\r\n--- output ---\r\n"
    + "\x1b[32m✓ built\x1b[0m\r\n\r\n\twarning: check this\r"
    + "\x1b]8;;https://example.org\x1b\\details\x1b]8;;\x1b\\";
  expect(terminalResult(value)).toEqual({
    exitCode: 2, cwd: "D:\\work", output: "✓ built\n\n\twarning: check this\ndetails",
  });
});

test("terminal output handles empty results and plain error messages", () => {
  expect(terminalResult("exit_code: 0\ncwd: /work\n--- output ---\n(no output)")).toEqual({
    exitCode: 0, cwd: "/work", output: "",
  });
  expect(terminalResult("Command timed out after 30 seconds.")).toEqual({
    exitCode: null, cwd: null, output: "Command timed out after 30 seconds.",
  });
});
