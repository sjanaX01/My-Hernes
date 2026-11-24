const escapeSequence = new RegExp(
  String.raw`\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[ -/]*[@-Z\\-_])`,
  "g",
);

export function terminalResult(value: string) {
  const text = value.replace(escapeSequence, "").replace(/\r\n?/g, "\n");
  const match = /^exit_code: (-?\d+)\ncwd: ([^\n]*)\n--- output ---\n([\s\S]*)$/.exec(text);
  if (!match) return { exitCode: null, cwd: null, output: text };

  const [, code, cwd, output] = match;
  return { exitCode: Number(code), cwd, output: output === "(no output)" ? "" : output };
}
